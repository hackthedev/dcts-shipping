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

const TEST_GROUP_IDS = new Set(["7701", "7702", "7703", "7731", "7741", "7742"]);
const TEST_CHANNEL_IDS = new Set([CHANNEL_OPEN, CHANNEL_PRIVATE, CHANNEL_VOICE]);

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

    const ids = MEMBERS.map(member => member.id);
    for (const id of ids) delete serverconfig.servermembers[id];
    for (const id of [ROLE_ADMIN, ROLE_MOD, ROLE_HELPER]) delete serverconfig.serverroles[id];

    for (const entry of Object.values(serverconfig.serverroles)) {
        entry.members = entry.members.filter(id => !ids.includes(id));
    }

    for (const [id, sortId] of Object.entries(savedSortIds ?? {})) {
        if (serverconfig.serverroles[id]) serverconfig.serverroles[id].info.sortId = sortId;
    }

    for (const [groupId, group] of Object.entries(serverconfig.groups ?? {})) {
        const categories = group?.channels?.categories ?? {};
        const containsTestData = TEST_GROUP_IDS.has(String(groupId))
            || String(group?.info?.name ?? "").startsWith("struct-")
            || Object.values(categories).some(category =>
                String(category?.info?.name ?? "").startsWith("struct-")
                || Object.values(category?.channel ?? {}).some(channel =>
                    String(channel?.name ?? "").startsWith("struct-"))
            );

        if (containsTestData) {
            delete serverconfig.groups[groupId];
            continue;
        }

        for (const category of Object.values(categories)) {
            for (const channelId of TEST_CHANNEL_IDS) {
                delete category?.channel?.[channelId];
            }
        }
    }

    if (savedRateLimit !== null) serverconfig.serverinfo.rateLimit = savedRateLimit;
    await saveConfig(serverconfig);
    await new Promise(resolve => setTimeout(resolve, 250));

    const memberPlaceholders = ids.map(() => "?").join(", ");
    const channelPlaceholders = [...TEST_CHANNEL_IDS].map(() => "?").join(", ");

    await queryDatabase(`DELETE FROM messages WHERE authorId IN (${memberPlaceholders})`, ids);
    await queryDatabase(`DELETE FROM inbox WHERE type = 'mention' AND targetId IN (${memberPlaceholders})`, ids);
    await queryDatabase(`DELETE FROM message_logs WHERE authorId IN (${memberPlaceholders})`, ids);
    await queryDatabase(`DELETE FROM messages WHERE room IN (${channelPlaceholders})`, [...TEST_CHANNEL_IDS]);
    await queryDatabase(`DELETE FROM bans WHERE memberId IN (${memberPlaceholders}) OR issuerId IN (${memberPlaceholders})`, [...ids, ...ids]);
    await queryDatabase(`DELETE FROM mutes WHERE identifier IN (${memberPlaceholders}) OR issuerId IN (${memberPlaceholders})`, [...ids, ...ids]);
    await queryDatabase("DELETE FROM auditlog WHERE text LIKE ? OR text LIKE ?", ["%members-test%", "%STRUCT-%"]);
    await queryDatabase(`DELETE FROM members WHERE id IN (${memberPlaceholders})`, ids);

    const channelIds = [...TEST_CHANNEL_IDS];
    const groupIds = [...TEST_GROUP_IDS];
    const dbChannelPlaceholders = channelIds.map(() => "?").join(", ");
    const dbGroupPlaceholders = groupIds.map(() => "?").join(", ");

    await queryDatabase(
        `DELETE cp FROM channel_permissions cp
         INNER JOIN channels c ON c.serverId = cp.serverId AND c.id = cp.channelId
         WHERE c.name LIKE 'sec-%'
            OR c.name LIKE 'struct-%'
            OR cp.channelId IN (${dbChannelPlaceholders})`,
        channelIds,
    );
    await queryDatabase(
        `DELETE FROM channels
         WHERE id IN (${dbChannelPlaceholders})
            OR name LIKE 'sec-%'
            OR name LIKE 'struct-%'`,
        channelIds,
    );
    await queryDatabase(
        `DELETE gp FROM group_permissions gp
         INNER JOIN groups g ON g.serverId = gp.serverId AND g.id = gp.groupId
         WHERE g.id IN (${dbGroupPlaceholders})
            OR g.name LIKE 'sec-%'
            OR g.name LIKE 'struct-%'`,
        groupIds,
    );
    await queryDatabase(
        `DELETE FROM categories
         WHERE id IN (${dbGroupPlaceholders})
            OR name LIKE 'struct-%'`,
        groupIds,
    );
    await queryDatabase(
        `DELETE FROM groups
         WHERE id IN (${dbGroupPlaceholders})
            OR name LIKE 'sec-%'
            OR name LIKE 'struct-%'`,
        groupIds,
    );

    await queryDatabase(
        `DELETE rp FROM role_permissions rp
         INNER JOIN roles r ON r.id = rp.roleId
         WHERE r.name LIKE 'Sec %'`,
    );
    await queryDatabase(
        `DELETE rm FROM role_members rm
         INNER JOIN roles r ON r.serverId = rm.serverId AND r.id = CONCAT(r.serverId, ':', rm.roleId)
         WHERE r.name LIKE 'Sec %'`,
    );
    await queryDatabase(
        `DELETE rt FROM role_tokens rt
         INNER JOIN roles r ON r.serverId = rt.serverId AND r.id = CONCAT(r.serverId, ':', rt.roleId)
         WHERE r.name LIKE 'Sec %'`,
    );
    await queryDatabase("DELETE FROM roles WHERE name LIKE 'Sec %'", []);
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
