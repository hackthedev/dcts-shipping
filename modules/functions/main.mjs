import {getSetting, setSetting} from "./servers.mjs";
import {io} from "./init/sockets.mjs"
import {generateGid, getNewDate, hasPermission, resolveGroupByChannelId,} from "./chat/main.mjs";
import Logger from "@hackthedev/terminal-logger"
import path from "path";
import {powVerifiedUsers} from "../sockets/pow.mjs";
import {sendSystemMessage} from "../sockets/home/general.mjs";
import {checkMemberMigration} from "./migrations/memberJsonToDb.mjs";
import {clearBase64FromDatabase, clearMemberBase64FromDb} from "./migrations/base64_fixer.mjs";
import {getMemberHighestRole} from "./chat/helper.mjs";
import {migrateOldMessagesToNewMessageSystemWithoutEncoding} from "./migrations/messageMigration.mjs";
import {banIp, checkMemberBan, getBan, isIdentifierBanned, removeBan} from "./ban-system/helpers.mjs";
import {sanitizeHTML} from "./sanitizing/functions.mjs";

import dSyncAuth from "@hackthedev/dsync-auth";
import {reloadConfig, saveConfig, serverconfig, versionCode} from "./init/config.mjs";
import {auther, debugmode, flipDebug, ratelimit, setRatelimit} from "./init/general.mjs";
import bcrypt from "bcrypt";
import {getMemberAccountById} from "./member.mjs";
import DCTS from "../../sdk/v1/backend/dcts_sdk.mjs";
import crypto from "crypto";


/*
    conf = The Variable to check for
    value = Value to fill the variable if null
 */

export function removeFromArray(array, value) {
    const index = array.indexOf(value);
    if (index !== -1) {
        array.splice(index, 1);
    }
}

export function emitBasedOnMemberId(memberId, event, payload){
    if(serverconfig.servermembers[memberId] !== null){
        io.to(String(memberId)).emit(event, payload);
    }
}

export function emitBasedOnPermission(perms, event, payload) {
    const needed = Array.isArray(perms) ? perms : [perms];
    const roles = serverconfig.serverroles || {};
    const membersObj = serverconfig.servermembers || {};
    const target = new Set();

    for (const roleId in roles) {
        const role = roles[roleId];
        if (!role) continue;
        const rp = role.permissions || {};

        if (rp.administrator == 1) {
            for (const m of role.members || []) if (m) target.add(String(m));
            continue;
        }

        const ok = needed.every(p => rp[p] == 1);
        if (!ok) continue;
        for (const m of role.members || []) if (m) target.add(String(m));
    }

    const sent = [];
    for (const memberId of target) {
        if (!membersObj[memberId] || memberId === "system") continue;

        try {
            io.to(String(memberId)).emit(event, payload);
            sent.push(memberId);
        } catch (err) {
            console.error('emitBasedOnPermission emit error for', memberId, err);
        }
    }

    return sent;
}

export async function emitToChannelViewers(channelId, event, payload) {
    const allowed = new Map();

    for (const [, sock] of io.sockets.sockets) {
        const memberId = sock.data?.memberId;
        if (!memberId) continue;

        if (!allowed.has(memberId)) {
            allowed.set(memberId, await hasPermission(memberId, "viewChannel", channelId));
        }

        if (allowed.get(memberId) === true) sock.emit(event, payload);
    }
}

export function sanitizeInput(input) {
    return sanitizeHTML(input);
}

export function sanitizeFilename(filename) {
    return filename
        .normalize("NFD")                  // Normalize to decompose accented characters
        .replace(/[\u0300-\u036f]/g, '')   // Remove diacritical marks
        .replace(/[^a-zA-Z0-9._-]/g, '_')  // Replace non-alphanumeric chars with _
        .replace(/\s+/g, '_');             // Replace spaces with underscores
}

export async function backupSystem() {
    const dirName = sanitizeFilename(`v${versionCode}_${new Date().toISOString()}`);
    const baseDir = `./backups/${dirName}`;
    const zipPath = `${baseDir}.zip`;

    if (!fs.existsSync(baseDir)) fs.mkdirSync(baseDir, { recursive: true });
    fs.cpSync("./configs/", `${baseDir}/configs`, { recursive: true });

    //await exportDatabaseFromPool(
    //    db.pool,
    //    `${baseDir}/${serverconfig.serverinfo.sql.database}.sql`
    //);

    /*
    await new Promise((resolve, reject) => {
        const output = fs.createWriteStream(zipPath);
        const archive = archiver("zip", { zlib: { level: 9 } });

        output.on("close", resolve);
        archive.on("error", reject);

        archive.pipe(output);
        archive.directory(baseDir, false);
        archive.finalize();
    });

    fs.rmSync(baseDir, { recursive: true, force: true });
    */
}



export const mimeTypesCache = new Map(); // Cache to store validated MIME types by file ID
export const fileSizeCache = new Map(); // Cache to track file sizes by file ID

// Helper function to get the total size of files in a directory
export const getFolderSize = (folderPath) => {
    const files = fs.readdirSync(folderPath);
    return files.reduce((total, file) => {
        const {size} = fs.statSync(path.join(folderPath, file));
        return total + size;
    }, 0);
};


export async function checkVersionUpdate() {
    return new Promise((resolve, reject) => {
        var versionUrl = 'https://raw.githubusercontent.com/hackthedev/dcts-shipping/main/version';


        (async function () {
            const res = await fetch(versionUrl)

            if (res.status == 404) {
                resolve(null);
            } else if (res.status == 200) {
                var onlineVersionCode = await res.text();
                onlineVersionCode = onlineVersionCode.replaceAll("\n\r", "").replaceAll("\n", "");

                if (Number(onlineVersionCode) > Number(versionCode.replaceAll(".", ""))) {
                    resolve(onlineVersionCode);
                } else {
                    resolve(null);
                }
            } else {
                resolve(null);
            }
        })()
    });
}

export async function handleTerminalCommands(command, args) {

    try {
        if(command === "unban"){
            if (args.length === 2) {

                var identifier = args[1];

                try {
                    await removeBan(identifier);
                    Logger.info(`User/IP ${identifier} has been unbanned`)
                } catch (Err) {
                    Logger.error(`Couldnt unban User/IP ${identifier}`);
                    Logger.error(Err)
                }
            } else {
                Logger.warn(`Missing Argument: Member Id / IP address`);
            }
            return;
        }
        if(command === "clear64"){
            clearBase64FromDatabase();
            clearMemberBase64FromDb();
            return;
        }
        if(command === "rotateMemberTokens"){
            for (const memberId of Object.keys(serverconfig.servermembers)) {
                let member = serverconfig.servermembers[memberId];
                if(member.token){
                    member.token = generateId(48);
                    Logger.info(`Rotated token for member ${member.id}`)
                }
            }

            await saveConfig(serverconfig);
            Logger.success("Rotated all member tokens");
            return;
        }
        if(command === "load"){
            const mem = process.memoryUsage();
            Logger.info(`RAM usage: ${(mem.heapUsed / 1024 / 1024).toFixed(1)} MB`);
            return;
        }
        if (command === 'migrateMessages') {
            if(serverconfig.serverinfo.sql.enabled === true){
                await migrateOldMessagesToNewMessageSystemWithoutEncoding()
            }
            else{
                Logger.warn("SQL needs to be enabled and configurated inside the config.json. Its currently disabled!")
            }

            return;
        }
        if (command == 'migrateMembers') {
            await checkMemberMigration(true);
        }
        if (command == 'reload') {
            await reloadConfig();
            Logger.info("Reloaded config");
        }
        if (command == 'debug') {

            let allowedDebugEvents = [
                "messages",
                "all"
            ]

            if (args[1] == null) {
                Logger.info(`No Event Specified. Allowed Events:`);
                console.log(allowedDebugEvents);
                return;
            }

            flipDebug();
            Logger.info(`Debug Mode set to ${debugmode} with event ${args[1]}`);
        } else if (command == 'roles') {
            var serverroles = serverconfig.serverroles;
            var serverRolesSorted = []

            console.log("");
            console.log("Server Roles:");

            // Add them to array for sorting
            Object.keys(serverroles).forEach(function (role) {
                serverRolesSorted.push(serverconfig.serverroles[role]);
            });

            // Sort Server Roles by sortId
            serverRolesSorted = serverRolesSorted.sort((a, b) => {
                if (a.info.sortId > b.info.sortId) {
                    return -1;
                }
            });

            serverRolesSorted.forEach((role) => {
                Logger.info(`- ${role.info.name} - ${role.info.id}`)
            })
        } else if (command == "token") {

            if (args.length == 2) {

                var roleIdArg = args[1];

                if (isNaN(roleIdArg) == false) {
                    try {
                        var roleToken = generateId(64);
                        serverconfig.serverroles[roleIdArg].token.push(roleToken);
                        saveConfig(serverconfig);

                        Logger.info(`Redeem key generated for role ${serverconfig.serverroles[roleIdArg].info.name}`);
                        Logger.info(roleToken)
                    } catch (Err) {
                        Logger.info("Couldnt save or generate key");
                        Logger.info(Err);
                    }
                }
            } else {
                Logger.warn(`Missing Argument: Role ID`);
            }

        } else if (command == 'delete') {
            if (args.length == 3) {
                if (args[1] == "user") {
                    if (args[2].length == 12) {
                        if (serverconfig.servermembers[args[2]] != null) {
                            delete serverconfig.servermembers[args[2]];
                            coLogger.infonsolas(`Deleting user ${args[2]}`);
                            saveConfig(serverconfig);
                        } else {
                            Logger.info(`Couldnt find user ${args[2]}`);
                        }
                    } else {
                        Logger.info(`${args[2]} seems to be a invalid id`);
                    }
                }
            } else {
                Logger.info("Syntax error: delete <option> <value> " + command);
            }
        } else if (command == 'passwd') {
            if (args.length == 3) {
                if (args[1].length == 12) {
                    if (args[2]) {
                        serverconfig.servermembers[args[1]].password = await hashPassword(args[2])
                        saveConfig(serverconfig);
                        Logger.success(`Password for user ${serverconfig.servermembers[args[1]].name} (${args[1]}) was changed`);
                    } else {
                        Logger.warn("Missing User. passwd <user id> <new password>")
                    }
                }
            } else {
                Logger.warn("SyntaxError. passwd <user id> <new password>")
            }
        } else if (command == 'msg') {
            if (args.length >= 3) {
                if (args[1].length == 12 || args[1] == "*") {
                    if (args[2]) {

                        let message = "";
                        for (let i = 2; i < args.length; i++) {
                            message += `${args[i]} `;
                        }

                        // message all users
                        if (args[1] == "*") {
                            const ids = Object.keys(serverconfig.servermembers);
                            for (const uid of ids) {
                                if (uid == "system") continue;

                                try {
                                    await sendSystemMessage(uid, message);
                                    Logger.success(`System Message sent to ${serverconfig.servermembers[uid]?.name} (${uid})`);
                                } catch (err) {
                                    Logger.warn(`Failed to send to ${uid}:`, err);
                                }
                            }
                        } else {
                            await sendSystemMessage(args[1], message);
                            Logger.success(`System Message send to ${serverconfig.servermembers[args[1]].name} (${args[1]})`);
                        }
                    } else {
                        Logger.warn("Missing User. passwd <user id> <new password>")
                    }
                }
            } else {
                Logger.warn("SyntaxError. msg < userid | * > < your message >")
            }
        } else if (command == "rooms") {
            listRoomsMembers(io);
        }
        else if (command == 'gid') {
            if (args.length == 2) {
                if (args[1]?.length == 12) {
                    Logger.success(generateGid(args[1]))
                }
            } else {
                Logger.warn("SyntaxError. gid <user id>")
            }
        }
        else {
            Logger.info("Unkown command: " + command);
        }
    } catch (e) {
        Logger.error("Couldnt handle command input")
        Logger.error(e)
    }
}


async function listRoomsMembers(io, usersocket = {}) {
    console.log(io.sockets.adapter.rooms)
}


export async function checkConnectionLimit(socket, token = null, id = null) {

    // get the connected clients
    const connectedClients = io.engine.clientsCount;

    // remote client ip
    let ip = socket.handshake.address;

    // if a token and id is provided
    let canBypassWithRoles = false;

    if (token !== null && id !== null) {

        // lets make sure the account data is correct
        if (await validateMemberId(id, socket, token, true) === true) {

            // check if user is allowed to bypass based on roles
            if (await hasPermission(id, ["bypassSlots"])) canBypassWithRoles = true;
        }
    }

    // get the actual slot limits for the user / admin case
    let userSlotLimit = parseInt(getSetting("slots"))
    let reservedSlotLimit = parseInt(getSetting("slots")) + parseInt(getSetting("reserved"))

    // logic to check for normal members
    if (connectedClients > userSlotLimit &&
        (!getSetting("slotsIpWhitelist").includes(ip) &&
            canBypassWithRoles == false)
    ) {
        // if we did let them know
        sendMessageToUser(socket.id, JSON.parse(
            `{
                    "title": "Slot Limit reached!",
                    "message": "The slot limit of ${getSetting("slots")} members was reached!",
                    "buttons": {
                        "0": {
                            "text": "Ok",
                            "events": "onclick='closeModal()'"
                        }
                    },
                    "type": "error",
                    "displayTime": 60000
                }`));

        Logger.debug(`Denied connection for ${ip} due to slot limit`)

        // disconnect them and stop execution
        socket.disconnect();
        return;
    }

    // logic to check for admins that could bypass the normal slot limit
    // and are allowed to use up the reserved ones
    if (connectedClients > reservedSlotLimit &&
        (getSetting("slotsIpWhitelist").includes(ip) ||
            canBypassWithRoles == true)
    ) {
        // if we did let them know
        sendMessageToUser(socket.id, JSON.parse(
            `{
                            "title": "Reserved Slot Limit reached!",
                            "message": "The reserved slot limit of ${getSetting("reserved")} members was reached!",
                            "buttons": {
                                "0": {
                                    "text": "Ok",
                                    "events": "onclick='closeModal()'"
                                }
                            },
                            "type": "error",
                            "displayTime": 60000
                        }`));

        Logger.debug(`Denied connection for ${ip} due to reserved slot limit`)

        // disconnect them and stop execution
        socket.disconnect();
        return;
    }
}


export function copyObject(obj) {
    if (!obj) {
        Logger.debug("copyObject obj was null or undefined")
        return;
    }

    try {
        return JSON.parse(JSON.stringify(obj));
    } catch (parseerror) {
        Logger.error("Unable to copy json object;")
        Logger.error(parseerror)
        console.log(obj)
    }
}

export function moveJson(obj, fromPath, toPath) {
    const getNestedObject = (obj, path) => path.split('.').reduce((o, key) => (o && o[key] !== undefined) ? o[key] : undefined, obj);
    const setNestedObject = (obj, path, value) => {
        const keys = path.split('.');
        let current = obj;
        for (let i = 0; i < keys.length - 1; i++) {
            if (!current[keys[i]]) current[keys[i]] = {}; // Ensure path exists
            current = current[keys[i]];
        }
        current[keys[keys.length - 1]] = value;
    };
    const deleteNestedObject = (obj, path) => {
        const keys = path.split('.');
        let current = obj;
        for (let i = 0; i < keys.length - 1; i++) {
            if (!current[keys[i]]) return; // Path does not exist
            current = current[keys[i]];
        }
        delete current[keys[keys.length - 1]];
    };

    const value = getNestedObject(obj, fromPath);
    if (value === undefined) {
        console.error(`Path not found: ${fromPath}`);
        return;
    }

    setNestedObject(obj, toPath, value);
    deleteNestedObject(obj, fromPath);
    console.log(`Moved data from ${fromPath} to ${toPath}`);

    return obj;
}

export function checkBool(value, type) {
    if (type === "bool") {
        if (typeof value !== "boolean") {
            throw new Error(`Expected a boolean, but received type '${typeof value}'.`);
        }
        return value; // Return true or false for boolean
    } else if (type === "number") {
        if (typeof value !== "number") {
            throw new Error(`Expected a number, but received type '${typeof value}'.`);
        }

        if (value === 1) {
            return true;
        } else if (value === 0) {
            return false;
        } else {
            throw new Error(`Invalid value '${value}'. Expected 1 or 0.`);
        }
    } else {
        throw new Error(`Invalid type '${type}'. Only 'bool' and 'number' are supported.`);
    }
}

export function setLongInterval(fn, ms) {
    const MAX = 2147483647; // ~24.8 days

    function run() {
        if (ms > MAX) {
            setTimeout(run, MAX);
            ms -= MAX;
        } else {
            setTimeout(() => {
                fn();
                run(); // redo
            }, ms);
        }
    }

    run();
}


export function toSeconds(input) {
    if (typeof input === "number") return input; // bereits Sekunden
    const str = String(input).toLowerCase().trim().replace(/,/g, " ");

    const UNITS = {
        s: 1, sec: 1, secs: 1, second: 1, seconds: 1,
        m: 60, min: 60, mins: 60, minute: 60, minutes: 60,
        h: 3600, hr: 3600, hrs: 3600, hour: 3600, hours: 3600,
        d: 86400, day: 86400, days: 86400,
        w: 604800, week: 604800, weeks: 604800,
        mo: 2592000, month: 2592000, months: 2592000,          // 30 days
        y: 31536000, yr: 31536000, year: 31536000, years: 31536000 // 365 days
    };

    const re = /(\d+(?:\.\d+)?)\s*(years?|yrs?|y|months?|mos?|mo|weeks?|w|days?|d|hours?|hrs?|h|minutes?|mins?|m|seconds?|secs?|s)\b/g;
    let total = 0, m;

    while ((m = re.exec(str))) {
        const val = parseFloat(m[1]);
        const unit = m[2];

        const key =
            unit.startsWith("sec") || unit === "s" ? "s" :
                unit.startsWith("min") || unit === "m" ? "m" :
                    unit.startsWith("hour") || unit.startsWith("hr") || unit === "h" ? "h" :
                        unit.startsWith("day") || unit === "d" ? "d" :
                            unit.startsWith("week") || unit === "w" ? "w" :
                                unit.startsWith("month") || unit === "mo" || unit === "mos" ? "mo" :
                                    unit.startsWith("year") || unit.startsWith("yr") || unit === "y" ? "y" :
                                        unit;

        if (!UNITS[key]) continue;
        total += val * UNITS[key];
    }

    if (!total) throw new Error(`Invalid interval: ${input}`);
    return Math.round(total);
}


export function checkObjectKeys(obj, path, defaultValue) {
    const keys = path.split('.');

    function recursiveCheck(currentObj, keyIndex) {
        const key = keys[keyIndex];

        if (key === '*') {
            for (const k in currentObj) {
                if (currentObj.hasOwnProperty(k)) {
                    recursiveCheck(currentObj[k], keyIndex + 1);
                }
            }
        } else {
            if (!(key in currentObj)) {
                currentObj[key] = (keyIndex === keys.length - 1) ? defaultValue : {};
            }
            if (keyIndex < keys.length - 1) {
                recursiveCheck(currentObj[key], keyIndex + 1);
            }
        }
    }

    recursiveCheck(obj, 0);
}


export function checkRateLimit(socket) {
    var ip = socket.handshake.address;

    //console.log("IP RATE LIMIT")
    //console.log(ip)

    if (ip === "::1" || ip.includes("127.0.0.1")) {
        return;
    }

    if (ratelimit[ip] == null) {
        setRatelimit(ip, 1);
    } else {
        setRatelimit(ip, ratelimit[ip] + 1)
    }

    if (ratelimit[ip] > getSetting("rateLimit")) {
        Logger.error("Limit exceeded");

        sendMessageToUser(socket.id, JSON.parse(
            `{
                        "title": "Rate Limited!",
                        "message": "Your connection was terminated.",
                        "buttons": {
                            "0": {
                                "text": "Ok",
                                "events": ""
                            }
                        },
                        "type": "error",
                        "popup_type": "confirm"
                    }`));

        socket.disconnect();

        banIp(socket, getNewDate(getSetting("ipBanDuration")))
        Logger.info(`IP ${ip} was added to the blacklist for rate limit spam`);

        return;
    }

    setTimeout(() => {

        try {
            setRatelimit(ip, ratelimit[ip] - 1);
        } catch {
        }

    }, getSetting("dropInterval") * 1000);
}

export function limitString(text, limit) {
    if (text.length <= limit) return text.substring(0, limit);
    else return text.substring(0, limit) + "...";
}

export function generateId(length) {
    let result = '1';
    let counter = 0;
    while (counter < length - 1) {
        result += String(crypto.randomInt(0, 10));
        counter += 1;
    }
    return result;
}

export async function checkHttpAuth(req){
    let memberId = req.headers["x-member-id"] ?? null;
    let memberToken = req.headers["x-member-token"] ?? null;
    let sessionId = req.headers["x-session-id"] ?? null;
    let publicKey = req.headers["x-public-key"] ?? null;

    let isDCTSUser = memberId && memberToken;
    let isRemote = sessionId && publicKey && !isDCTSUser;

    if(isDCTSUser && await validateMemberId(memberId, null, memberToken)){
        return {
            valid: true,
            member: await getCastingMemberObject(serverconfig.servermembers[memberId])
        };
    }
    else if(isRemote){
        // validate session etc
        let sessionResult = dSyncAuth.verifySession(auther.authSessions, sessionId, publicKey);

        // if session is true we can try and see if the person connected to the server while using a client/app.
        // this way the account becomes automatically linked, allowing for possibly bigger, individual limits.
        let isValid =  !! sessionResult?.valid === true

        let sessionMember = null;
        if(isValid && sessionResult?.publicKey){
            let account = await getMemberAccountById(sessionResult.publicKey);
            if(account?.id && serverconfig.servermembers[account.id]){
                sessionMember = await getCastingMemberObject(serverconfig.servermembers[account.id]);
            }
        }

        return {
            valid: !!isValid,
            member: sessionMember
        };
    }

    return {
        valid: false,
        member: null
    };
}

export function safeTokenCompare(a, b) {
    if (typeof a !== "string" || typeof b !== "string") return false;
    if (a.length === 0 || b.length === 0) return false;

    const bufA = Buffer.from(a);
    const bufB = Buffer.from(b);
    if (bufA.length !== bufB.length) return false;
    return crypto.timingSafeEqual(bufA, bufB);
}

export async function validateMemberId(id, socket, token, bypass = false) {
    if (bypass === false && socket) {
        checkRateLimit(socket);
    }

    if(id === undefined || id === null || id === ""){
        return false;
    }

    id = String(id)

    if (socket && !powVerifiedUsers.includes(socket?.id)) {
        Logger.debug("Member is not part of powVerifiedUsers")
        return false;
    }

    if (!Object.hasOwn(serverconfig.servermembers, id)) {
        Logger.debug("Account doesnt exist")
        return false;
    }

    if (!safeTokenCompare(token, serverconfig.servermembers[id]?.token)) {
        Logger.debug("Token missing or doesnt match with account")
        return false;
    }

    // check member token if present
    if(id && token){
        let memberObject = serverconfig.servermembers[id];

        // checks for member ban too
        if(memberObject){
            let banResult =  await checkMemberBan(socket, memberObject);
            if(banResult?.result === true){
                Logger.debug("Member is banned")
                return false;
            }
        }

        if(serverconfig.servermembers[id]?.token !== token){
            Logger.debug("Token doesnt match with account")
            return false;
        }

        // if is banned deny all connections
        if(serverconfig.servermembers[id]?.onboarding === false){
            Logger.debug("Account onboarding not done")
            return false;
        }
    }

    if(id){
        if(!serverconfig.servermembers[id]) {
            Logger.debug("Account doesnt exist")
            return false;
        }
        // update last online
        serverconfig.servermembers[id].lastOnline = new Date().getTime();
        if(serverconfig.servermembers[id]?.onboarding === false){
            Logger.debug("Onboarding not done")
            return false;
        }
    }

    return id.length === 12;
}

export function escapeHtml(text) {
    // Not sure if this is even helpful but so far worked ig sooo

    if (text == null || text.length <= 0) {
        return text;
    }

    var map = {
        '&': '&amp;',
        '<': '&lt;',
        '>': '&gt;',
        '"': '&quot;',
        "'": '&#039;'
    };

    return text.replace(/[&<>"']/g, function (m) {
        return map[m];
    });
}

const gifSearchCache = new Map();

export async function searchGif(search) {
    let cached = gifSearchCache.get(search);
    if (cached?.expires > Date.now()) return cached.result;

    // using default locale of en_US
    var search_url = `https://gifs.dcts.community/gifs/search/${encodeURIComponent(search)}/0/200`;
    if(!search) search_url = `https://gifs.dcts.community/gifs/trending`;

    let response = await fetch(search_url, {
        signal: AbortSignal.timeout(5_000)
    })

    if(response.status !== 200){
        return response;
    }

    let result = await response.json();
    if (!Array.isArray(result?.gifs)) return result;

    gifSearchCache.delete(search);
    gifSearchCache.set(search, {result, expires: Date.now() + 2 * 60_000});

    if (gifSearchCache.size > 25) {
        gifSearchCache.delete(gifSearchCache.keys().next().value);
    }

    return result;
}

export function addMinutesToDate(date, minutes) {
    return new Date(date.getTime() + minutes * 60000);
}

export function sendMessageToUser(socketId, data) {
    io.to(socketId).emit("modalMessage", data);
}

export function sleep(ms) {
    return new Promise(resolve => setTimeout(resolve, ms));
}

export function findSocketByMemberId(io, memberId) {
    for (const [id, sock] of io.sockets.sockets) {
        if (sock.data?.memberId === memberId) {
            return sock;
        }
    }
    return null;
}

export function isLocalhostIp(ip){
    return [
        "::1",
        "127.0.0.1"
    ].includes(ip);
}



export async function hashPassword(password) {
    const saltRounds = 10; // potential config setting, 20 is painful!!!!
    const hash = await bcrypt.hash(password, saltRounds);
    return hash;
}

export async function validatePassword(password, hash) {
    const isMatch = await bcrypt.compare(password, hash);
    return isMatch;
}

export function getChannelCastingObject(channelObject) {
    channelObject = copyObject(channelObject);

    if (!channelObject || typeof channelObject !== "object") {
        return null;
    }

    const keysToDelete = [
        "permissions"
    ]; // Keys to always delete

    keysToDelete.forEach(key => {
        if (key in channelObject) {
            delete channelObject[key];
        }
    });

    // add some extras
    let channelId = channelObject.id;
    let groupId = resolveGroupByChannelId(channelId);
    let groupObj = serverconfig.groups[groupId];

    channelObject.group ??= {
        ...groupObj
    }

    return channelObject;
}


export function getRoleCastingObject(role) {
    role = copyObject(role);

    if (!role || typeof role !== "object") {
        return null;
    }

    const keysToDelete = [
        "token",
        "members",
        "permissions"
    ]; // Keys to always delete

    keysToDelete.forEach(key => {
        if (key in role) {
            delete role[key];
        }
    });

    return role;
}

export async function anonymizeMember(member, shouldHide, isAdmin) {
    if(!member) throw new Error("anonymizeMember: Invalid input: Expected a member object");

    // avoid re-checking anon members
    if(member?.id === 0) return member;

    member = await getCastingMemberObject(member)

    if (!member || typeof member !== "object") {
        console.error("getCastingMemberObject Member: Invalid input: Expected an object");
        return;
    }

    let isBanned = await isIdentifierBanned(member?.id)
    if(shouldHide && !isAdmin){

        member.id = 0;
        member.icon = "";
        member.status = "";
        member.banner = "";
        member.aboutme = "";
        member.name = isBanned ? `${getSetting("displayName")}` : "Anon";
        member.joined = 0;
        member.isOnline = false;
        member.lastOnline = 0;
        member.publicKey = "";
        member.color = "white";
    }

    return member;
}

export async function autoAnonymizeMember(issuerMemberId = null, member){
    if(!member?.id) member = getUnkownMember()
    let shouldAnonymize = await isIdentifierBanned(member?.id);

    if(shouldAnonymize){
        return await anonymizeMember(member, shouldAnonymize, issuerMemberId === "system" || await hasPermission(issuerMemberId, "viewAnonymousMessages"));
    }

    return member;
}

export async function autoAnonymizeMessage(issuerMemberId, message){
    const authorAlreadyMarkedBanned = message?.author?.isBanned === true;

    if(!message?.author?.id) message.author = getUnkownMember()

    let author = serverconfig.servermembers[message.author.id] || getUnkownMember()
    if(!author) throw new Error("Message author member object not found");

    let isBanned = authorAlreadyMarkedBanned || (message?.author?.id ? await isIdentifierBanned(message.author?.id) : false);
    message.author.isBanned = isBanned;

    let shouldAnonymize = (isBanned || message?.anon === true) || false
    if(shouldAnonymize){
        return await anonymizeMessage(message, isBanned, await hasPermission(issuerMemberId, "viewAnonymousMessages"), issuerMemberId);
    }
    else{
        return message;
    }
}

export async function anonymizeMessage(message, hideContentForMembers = false, isAdmin = false, issuerMemberId) {
    message = copyObject(message);

    if (!message || typeof message !== "object") {
        console.error("getCastingMemberObject Message: Invalid input: Expected an object");
        return;
    }


    let originalAuthor = serverconfig.servermembers[message.author.id] || getUnkownMember();
    let isBanned = message.author.isBanned;

    // anonymize message author
    if(message?.author?.name){
        message.author = await autoAnonymizeMember(issuerMemberId, originalAuthor);
    }

    // anonymize message reply author
    if(message?.reply?.author?.name){
        message.reply.author = await autoAnonymizeMember(issuerMemberId, serverconfig.servermembers[message.reply.author.id]);
    }

    if(message?.id) delete message?.id;
    if(message?.author) {
        message.author.id = isAdmin ? originalAuthor?.id : 0
    }

    if(hideContentForMembers){
        if(isAdmin){
            message.isAdmin = isAdmin;
        }
        else{
            message.message = `${getSetting("displayMessageNotice")}`
            message.author.name = `${getSetting("displayName")}`
            message.author = await anonymizeMember(message.author, true, isAdmin);
            message.author.isBanned = true;
        }
    }

    return message;
}

export function setMemberObjColor(member){
    let highestRole = getMemberHighestRole(member?.author?.id || member?.id);
    if(highestRole){
        member.color = highestRole?.info?.color;
        member.background = highestRole?.info?.background;
        member.backgroundClip = highestRole?.info?.backgroundClip;
    }

    return member;
}

export function getUnkownMember(){
    return {
        id: 0,
        name: "Unkown Member"
    }
}

export async function getCastingMemberObject(member) {
    if(!member) member = getUnkownMember();
    member = copyObject(member);

    if (!member || typeof member !== "object") {
        console.error("getCastingMemberObject: Invalid input: Expected an object");
        return;
    }

    let keysToDelete = [
        "password",
        "token",
        "loginName",
        "homeServer",
        "pow",
        "rowId"
    ]; // Keys to always delete

    if(!getSetting("showMemberCountryCodes")) keysToDelete.push("country_code");

    keysToDelete.forEach(key => {
        if (key in member) {
            delete member[key];
        }
    });

    let memberId = member?.id || member?.author?.id;
    if(memberId != null && memberId?.length === 12){
        if(await getBan(member?.id || member?.author?.id)){
            member.isBanned = true;
        }
    }

    member = setMemberObjColor(member)
    return member;
}

export async function findAndVerifyUser(loginName, password) {

    let memberObj = await getMemberAccountById(loginName);
    if(!memberObj) return {result: null, member: null};

    if (memberObj.loginName === loginName) {
        // Verify the password hash
        const isPasswordValid = await DCTS.Tools.Cryptography.verifyPassword(password, memberObj.password);
        if (isPasswordValid) {
            return {result: true, member: copyObject(memberObj)}; // Return the matched user
        } else {
            return {result: false, member: null};
        }
    }

    return {result: null, member: null}; // Return null if no user matches
}

export function updateFunction_Main(name, sourceString) {
    const newFn = eval('(' + sourceString + ')');
    eval(`${name} = newFn`);
    return newFn;
}
