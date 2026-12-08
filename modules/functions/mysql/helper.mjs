import {queryDatabase} from "./mysql.mjs";
import Logger from "@hackthedev/terminal-logger"
import fs from "fs";
import {spawn} from "child_process";
import JSONTools from "@hackthedev/json-tools";
import {getMessageObjectById} from "../../sockets/resolveMessage.mjs";
import {autoAnonymizeMessage} from "../main.mjs";
import {serverconfig} from "../init/config.mjs";
import {cleanMemberData} from "../member.mjs";
import {assertSafeUrl, safeAgent} from "../network.mjs";
import nodeFetch from "node-fetch";
import {getActiveServerId} from "../servers.mjs";


export async function exportDatabaseFromPool(pool, outFile) {
    return;
    let host = process.env.DB_HOST || serverconfig.serverinfo.sql.host;
    let user = process.env.DB_USER || serverconfig.serverinfo.sql.username;
    let password = process.env.DB_PASS || serverconfig.serverinfo.sql.password;
    let database = process.env.DB_NAME || serverconfig.serverinfo.sql.database;

    return await new Promise((resolve, reject) => {
        const dump = spawn("mariadb-dump", [
            "-h", host,
            "-u", user,
            `-p${password}`,
            database
        ]);

        const stream = fs.createWriteStream(outFile);

        dump.stdout.pipe(stream);
        dump.stderr.on("data", d => reject(d.toString()));
        dump.on("close", code => code === 0 ? resolve() : reject(code));
    });
}

export async function saveMemberToDB(id, data) {
    if (!data || typeof data !== "object" || !id) return console.log("[saveMemberToDB] invalid data", data);

    const cleaned = Object.fromEntries(
        Object.entries(data).map(([key, value]) => [key, value === undefined ? null : value])
    );

    await cleanMemberData(data)

    const cols = Object.keys(cleaned);
    const vals = Object.values(cleaned);
    const placeholders = cols.map(() => "?").join(",");

    const sql = `
        INSERT INTO members (${cols.join(",")})
        VALUES (${placeholders})
            ON DUPLICATE KEY UPDATE
                                 ${cols.map(c => `${c}=VALUES(${c})`).join(",")}
    `;

    try {
        await queryDatabase(sql, vals);
    } catch (err) {
        Logger.debug(err);
    }
}

export async function loadMembersFromDB() {
    if (!serverconfig || typeof serverconfig !== "object") return;

    if (!serverconfig.servermembers || typeof serverconfig.servermembers !== "object") {
        serverconfig.servermembers = {};
    }

    const rows = await queryDatabase("SELECT * FROM members");
    if (!Array.isArray(rows)) return;

    for (const row of rows) {
        serverconfig.servermembers[row.id] = row;

        // check if member is in default role
        if (!serverconfig.serverroles["0"].members.includes(row.id)) {
            serverconfig.serverroles["0"].members.push(row.id);
        }
    }

    const sys = {
        id: "system",
        name: "System",
        icon: "/img/default_icon.png",
        token: ""
    };

    await saveMemberToDB("system", sys);

    const [systemRow] = await queryDatabase(
        "SELECT * FROM members WHERE id = ?",
        ["system"]
    );
    if (systemRow) {
        serverconfig.servermembers.system = systemRow;
    }
}


export async function cacheMediaUrl(url, mediaType) {
    const query = `INSERT
    IGNORE INTO url_cache (url, media_type) VALUES (?, ?)`;
    return await queryDatabase(query, [url, mediaType]);
}

export async function getMediaUrlFromCache(url) {
    const query = `SELECT media_type
                   FROM url_cache
                   WHERE url = ?`;
    return await queryDatabase(query, [url]);
}

export async function saveReport(reportCreator, reportedUser, reportType, reportData = null, reportNotes = null) {
    const query = `INSERT INTO reports (serverId, reportCreator, reportedUser, reportType, reportData, reportNotes)
                   VALUES (?, ?, ?, ?, ?, ?)`;
    return await queryDatabase(query, [
        getActiveServerId(),
        reportCreator,
        reportedUser,
        reportType,
        reportData,
        reportNotes,
    ]);
}

export async function getReports(filter = "") {
    const query = `SELECT *
                   FROM reports
                   WHERE serverId = ? ${filter}`;
    return await queryDatabase(query, [getActiveServerId()]);
}

export async function deleteReport(reportId) {
    const query = `DELETE
                   FROM reports
                   WHERE serverId = ?
                     AND id = ?`;
    return await queryDatabase(query, [getActiveServerId(), reportId]);
}

export async function saveChatMessageInDb(message) {

    // i thought we would delete this as it would be somewhat redundant.
    let messageRoom = message.room;
    delete message.room;

    let messageEditedAt = message?.editedAt
    delete message.editedAt

    const query = `
        INSERT INTO messages (serverId, createdAt, authorId, messageId, message, room, editedAt)
        VALUES (?, ?, ?, ?, ?, ?, ?) ON DUPLICATE KEY
        UPDATE message = VALUES(message), room = VALUES(room), editedAt = VALUES(editedAt)
    `;

    // get rid of the entire author object
    // only store the fucking reference
    message.author = {
        id: message.author.id
    }

    const encodedMessage = JSON.stringify(message);
    return await queryDatabase(query, [
        getActiveServerId(),
        message?.createdAt ?? new Date().getTime(),
        message.author.id,
        message.messageId,
        encodedMessage,
        messageRoom,
        messageEditedAt ?? null,
    ]);
}

export async function logEditedChatMessageInDb(message) {
    const query = `
        INSERT INTO message_logs (serverId, authorId, messageId, message, room)
        VALUES (?, ?, ?, ?, ?)
    `;

    message.editedTimestamp = new Date().getTime();
    const encodedMessage = JSON.stringify(message);
    return await queryDatabase(query, [
        getActiveServerId(),
        message.author.id,
        message.messageId,
        encodedMessage,
        message.room,
    ]);
}

export function leaveAllRooms(socket, memberId = null) {
    const rooms = socket.rooms;
    rooms.forEach((room) => {
        if (room !== socket.id && room !== memberId && !room?.startsWith("vc_")) { // Exclude the socket's own room
            socket.leave(room);
        }
    });
}

export function encodeToBase64(jsonString) {
    return btoa(encodeURIComponent(jsonString));
}

export function decodeFromBase64(base64String) {
    return decodeURIComponent(atob(base64String));
}


export async function markInboxMessageAsRead(memberId, inboxId) {
    if (!memberId) throw new Error("No member id provided");
    if (!inboxId) throw new Error("No inbox id provided");

    if(!inboxId.includes("-")){
        await queryDatabase(
            `UPDATE inbox SET isRead = 1 WHERE memberId = ? AND inboxId = ?`,
            [memberId, inboxId]
        );
    }
    else{
        await queryDatabase(
            `UPDATE inbox SET isRead = 1 WHERE memberId = ? AND customId = ?`,
            [memberId, inboxId]
        );
    }
}


export async function addInboxMessage(memberId, data = {}, type = "general", customId = null) {
    return null
    /*
    return await inbox.setInboxEntry({
        targetId: memberId,
        type,
        customId,
        data,
    })

     */
}

export async function getInboxMessages({
                                           memberId,
                                           index = -1,
                                           inboxId = null,
                                           onlyUnread = false
                                       } = {}) {
    return null;
    index = Number(index ?? -1);

    if (inboxId !== null) {
        const query = `SELECT *
                       FROM inbox
                       WHERE inboxId = ? LIMIT 50`;
        return await queryDatabase(query, [inboxId]);
    }

    if (index === -1 && !onlyUnread) {
        const query = `SELECT *
                       FROM inbox
                       WHERE memberId = ?
                       ORDER BY createdAt DESC LIMIT 100`;
        return await queryDatabase(query, [memberId]);
    }

    let inboxEntries = await getUnreadInbox(memberId, index);

    if(inboxEntries?.length > 0){
        for(let i = 0; i < inboxEntries.length; i++){
            let inboxEntry = inboxEntries[i];

            if(inboxEntry?.data) inboxEntry.data = JSONTools.tryParse(inboxEntry.data);
            if(inboxEntry?.data?.messageId){
                inboxEntry.message = (await autoAnonymizeMessage(memberId, await getMessageObjectById(inboxEntry.data.messageId)))?.message ?? null
            }
        }
    }

    return inboxEntries;

    async function getUnreadInbox(memberId, index = -1){
        if(index !== -1){
            const query = `SELECT *
                       FROM inbox
                       WHERE memberId = ?
                         AND createdAt < ?
                         AND isRead = 0
                       ORDER BY createdAt DESC LIMIT 50`;
            return await queryDatabase(query, [memberId, index]);
        }

        const query = `SELECT *
                       FROM inbox
                       WHERE memberId = ?
                         AND isRead = 0
                       ORDER BY createdAt DESC LIMIT 50`;
        return await queryDatabase(query, [memberId]);
    }
}


export async function getChatMessagesFromDb(roomId, index, msgId = null) {
    const serverId = getActiveServerId();

    if (msgId != null) {
        return await queryDatabase(
            `SELECT *
             FROM messages
             WHERE serverId = ?
               AND messageId = ?`,
            [serverId, msgId]
        );
    }

    if (index === -1) {
        return await queryDatabase(
            `SELECT *
             FROM messages
             WHERE serverId = ?
               AND room = ?
             ORDER BY createdAt DESC
             LIMIT 50`,
            [serverId, roomId]
        );
    } else {
        return await queryDatabase(
            `SELECT *
             FROM messages
             WHERE serverId = ?
               AND room = ?
               AND createdAt < ?
             ORDER BY createdAt DESC
             LIMIT 50`,
            [serverId, roomId, Number(index)]
        );
    }
}

export async function getChatMessageById(msgId) {
    if(typeof msgId !== "string" && typeof msgId !== "number") throw new Error("Invalid message id. Excepted string or number");

    // nothing was supplied
    if (!msgId) {
        Logger.warn("Cannot get message without message id")
        return;
    }

    const query = `SELECT *
                   FROM messages
                   WHERE serverId = ?
                     AND messageId = ?`;
    return await queryDatabase(query, [getActiveServerId(), msgId]);
}

export async function getMessageLogsFromDb(msgId) {

    // nothing was supplied
    if (!msgId) {
        Logger.warn("Cannot get message logs without message id")
        return;
    }

    const query = `SELECT *
                   FROM message_logs
                   WHERE serverId = ?
                     AND messageId = ?`;
    return await queryDatabase(query, [getActiveServerId(), msgId]);
}

export async function deleteChatMessagesFromDb(messageId, type = null) {
    if (!messageId) {
        Logger.warn("Tried to delete a message from the db but the message id was null");
        Logger.warn(messageId)
        return;
    }

    // dm message
    if (type === "dm") {
        const query = `DELETE
                       FROM dms
                       WHERE serverId = ?
                         AND messageId = ?`;
        return await queryDatabase(query, [getActiveServerId(), messageId]);
    }

    const query = `DELETE
                   FROM messages
                   WHERE serverId = ?
                     AND messageId = ?`;
    return await queryDatabase(query, [getActiveServerId(), messageId]);
}

export async function getStringSizeInBytes(str) {
    const encoder = new TextEncoder();
    const encodedStr = encoder.encode(str);
    return encodedStr.length;
}

export async function getStringSizeInMegabytes(str) {
    const bytes = await getStringSizeInBytes(str);
    return bytes / (1024 * 1024); // Convert bytes to MB
}

// Same as in chat.js
export async function checkMediaTypeAsync(url) {
    try {
        let response = null;
        let currentUrl = url;

        for (let hop = 0; hop < 4; hop++) {
            const parsed = await assertSafeUrl(currentUrl);
            response = await nodeFetch(parsed.toString(), {
                method: 'HEAD',
                redirect: 'manual',
                agent: safeAgent(parsed),
                signal: AbortSignal.timeout(7000)
            });

            const location = response.headers.get('location');
            if (response.status >= 300 && response.status < 400 && location) {
                currentUrl = new URL(location, parsed).toString();
                response = null;
                continue;
            }
            break;
        }

        if (!response) throw new Error('Too many redirects');

        if (!response.ok) {
            throw new Error(`HTTP error! status: ${response.status}`);
        }

        const contentType = response.headers.get('Content-Type');

        if (!contentType) {
            throw new Error('Content-Type header is missing');
        }

        if (contentType.startsWith('audio/')) {
            return 'audio';
        } else if (contentType.startsWith('video/')) {
            return 'video';
        } else if (contentType.startsWith('image/')) {
            return 'image';
        } else {
            return 'unknown';
        }
    } catch (error) {
        if (error.message.includes("404")) return;
        return 'error';
    }
}

export function isURL(text) {
    try {
        const url = new URL(text);
        return url.protocol === 'http:' || url.protocol === 'https:' || url.protocol === 'data:';
    } catch (err) {
        return false;
    }
}
