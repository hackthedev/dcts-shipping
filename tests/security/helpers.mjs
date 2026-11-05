import { io as connect } from "socket.io-client";
import { starter } from "../../modules/functions/init/web.mjs";
import { io } from "../../modules/functions/init/sockets.mjs";
import { saveConfig, serverconfig } from "../../modules/functions/init/config.mjs";
import { powVerifiedUsers } from "../../modules/sockets/pow.mjs";
import { queryDatabase } from "../../modules/functions/mysql/mysql.mjs";

export const NO_RESPONSE = Symbol("no response");

export const ADMIN = { id: "200000000001", token: "1".repeat(47) + "1", name: "Sec Admin" };
export const MOD = { id: "200000000002", token: "1".repeat(47) + "2", name: "Sec Mod" };
export const USER = { id: "200000000003", token: "1".repeat(47) + "3", name: "Sec User" };
export const OTHER = { id: "200000000004", token: "1".repeat(47) + "4", name: "Sec Other" };
export const MEMBERS = [ADMIN, MOD, USER, OTHER];

export const ROLE_ADMIN = "9001";
export const ROLE_MOD = "9002";
export const ROLE_HELPER = "9003";
export const DEFAULT_ROLE = "0";

export const CHANNEL_OPEN = "9778";
export const CHANNEL_PRIVATE = "9777";
export const CHANNEL_VOICE = "9779";

const openSockets = [];
let savedSortIds = null;
let savedRateLimit = null;

function role(id, name, sortId, permissions, members, token = []) {
    return {
        info: { id, name, icon: null, color: "#ffffff", deletable: 1, sortId, displaySeperate: 0 },
        permissions,
        members,
        token
    };
}

export function seedFixtures() {
    for (const member of MEMBERS) {
        serverconfig.servermembers[member.id] = {
            id: member.id,
            token: member.token,
            name: member.name,
            onboarding: true,
            lastOnline: Date.now(),
            password: "stored-password-hash",
            loginName: member.name.toLowerCase().replace(" ", "_"),
            isVerifiedKey: false
        };
    }

    savedSortIds ??= Object.fromEntries(Object.entries(serverconfig.serverroles).map(([id, entry]) => [id, entry.info.sortId]));
    savedRateLimit ??= serverconfig.serverinfo.rateLimit;
    serverconfig.serverinfo.rateLimit = 100000;

    serverconfig.serverroles[ROLE_ADMIN] = role(ROLE_ADMIN, "Sec Admin", 9003, { administrator: 1 }, [ADMIN.id]);
    serverconfig.serverroles[ROLE_MOD] = role(ROLE_MOD, "Sec Mod", 9002, { manageMembers: 1, manageRoles: 1 }, [MOD.id]);
    serverconfig.serverroles[ROLE_HELPER] = role(ROLE_HELPER, "Sec Helper", 9001, {}, [USER.id], ["KEY-A", "KEY-B"]);

    const defaultRole = serverconfig.serverroles[DEFAULT_ROLE];
    for (const member of MEMBERS) {
        if (!defaultRole.members.includes(member.id)) defaultRole.members.push(member.id);
    }

    const channels = serverconfig.groups["0"].channels.categories["0"].channel;
    channels[CHANNEL_OPEN] = {
        id: CHANNEL_OPEN, name: "sec-open", type: "text", description: "", sortId: 0,
        permissions: { [DEFAULT_ROLE]: { viewChannel: 1, sendMessages: 1, viewChannelHistory: 1 } }
    };
    channels[CHANNEL_PRIVATE] = {
        id: CHANNEL_PRIVATE, name: "sec-private", type: "text", description: "", sortId: 0,
        permissions: { [DEFAULT_ROLE]: { viewChannel: 0, sendMessages: 0, viewChannelHistory: 0 } }
    };
    channels[CHANNEL_VOICE] = {
        id: CHANNEL_VOICE, name: "sec-voice", type: "voice", description: "", sortId: 0,
        permissions: { [DEFAULT_ROLE]: { viewChannel: 1, useVOIP: 1 } }
    };
}

export async function removeFixtures() {
    for (const socket of openSockets.splice(0)) socket.disconnect();

    for (const member of MEMBERS) delete serverconfig.servermembers[member.id];
    for (const id of [ROLE_ADMIN, ROLE_MOD, ROLE_HELPER]) delete serverconfig.serverroles[id];

    const ids = MEMBERS.map(member => member.id);
    for (const entry of Object.values(serverconfig.serverroles)) {
        entry.members = entry.members.filter(id => !ids.includes(id));
    }

    for (const [id, sortId] of Object.entries(savedSortIds ?? {})) {
        if (serverconfig.serverroles[id]) serverconfig.serverroles[id].info.sortId = sortId;
    }

    const channels = serverconfig.groups["0"].channels.categories["0"].channel;
    for (const id of [CHANNEL_OPEN, CHANNEL_PRIVATE, CHANNEL_VOICE]) delete channels[id];

    if (savedRateLimit !== null) serverconfig.serverinfo.rateLimit = savedRateLimit;
    await saveConfig(serverconfig);
    await new Promise(resolve => setTimeout(resolve, 250));

    await queryDatabase(`DELETE FROM members WHERE id IN (?, ?, ?, ?)`, ids);
    await queryDatabase(`DELETE FROM messages WHERE room IN (?, ?)`, [CHANNEL_OPEN, CHANNEL_PRIVATE]);
}

export function baseUrl() {
    return `http://localhost:${starter.getServerInfo().server.address().port}`;
}

export async function openSocket({ verified = true, member = null } = {}) {
    const socket = connect(baseUrl(), { transports: ["websocket"], reconnection: false });
    await new Promise((resolve, reject) => {
        socket.once("connect", resolve);
        socket.once("connect_error", reject);
    });

    if (verified) powVerifiedUsers.push(socket.id);
    if (member) io.sockets.sockets.get(socket.id).data.memberId = member.id;

    openSockets.push(socket);
    return socket;
}

export function emit(socket, event, payload, timeout = 1500) {
    return new Promise(resolve => {
        const timer = setTimeout(() => resolve(NO_RESPONSE), timeout);
        socket.emit(event, payload, response => {
            clearTimeout(timer);
            resolve(response);
        });
    });
}

export function waitForEvent(socket, event, predicate = () => true, timeout = 800) {
    return new Promise(resolve => {
        const handler = data => {
            if (!predicate(data)) return;
            clearTimeout(timer);
            socket.off(event, handler);
            resolve(data);
        };
        const timer = setTimeout(() => {
            socket.off(event, handler);
            resolve(NO_RESPONSE);
        }, timeout);
        socket.on(event, handler);
    });
}

export function auth(member, extra = {}) {
    return { id: member.id, token: member.token, ...extra };
}
