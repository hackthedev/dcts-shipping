import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import mysql from "mysql2/promise";
import {queryDatabase} from "./mysql/mysql.mjs";

const serverIdPattern = /^[a-zA-Z0-9_-]+$/;
export const defaultWelcomeMessage = `<h3>Welcome to the server!</h3>
<p>We hope you'll like it here!</p>
<p><a href="https://ko-fi.com/shydevil/tip" target="_blank">Donate &lt;3</a></p>`;

const defaultUploadFileTypes = {
    allowed: [
        "image/png",
        "image/jpeg",
        "application/pdf",
        "application/json",
        "text/plain",
        "text/markdown",
        "image/gif",
        "image/webp",
        "audio/mpeg",
        "video/mp4",
        "audio/vnd.wave",
    ],
    fallback: {
        ".json": "application/json",
        ".md": "text/markdown",
        ".txt": "text/plain",
    },
};

const settingsDefinition = {
    name: {type: "text", default: "DCTS Server", column: "name"},
    description: {type: "text", default: "", column: "description"},
    setup: {type: "number", default: 0, column: "setup"},
    bannerUrl: {type: "text", default: null, column: "banner_url"},
    icon: {type: "text", default: null, column: "icon"},
    about: {type: "text", default: null, column: "about"},
    homeTitle: {type: "text", default: null, column: "homeTitle"},
    homeSubtitle: {type: "text", default: null, column: "homeSubtitle"},
    port: {type: "number", default: 2052, column: "port"},
    url: {type: "text", default: "localhost", column: "url"},
    maxUploadStorageMb: {type: "number", default: 1024, column: "maxUploadStorageMb"},
    messengerDefaultFileUploadLimitMB: {type: "number", default: 10, column: "messengerDefaultFileUploadLimitMB"},
    maxDmParticipants: {type: "number", default: 10, column: "maxDmParticipants"},
    slots: {type: "number", default: 100, column: "slots"},
    reserved: {type: "number", default: 4, column: "reserved"},
    slotsIpWhitelist: {type: "json", default: [], column: "slotsIpWhitelist"},
    powDifficulty: {type: "number", default: 4, column: "pow_difficulty"},
    registrationEnabled: {type: "boolean", default: true, column: "registration_enabled"},
    maxLoginAttempts: {type: "number", default: 5, column: "maxLoginAttempts"},
    defaultChannel: {type: "text", default: "0", column: "defaultChannel"},
    countryCode: {type: "text", default: null, column: "countryCode"},
    messageLoadLimit: {type: "number", default: 50, column: "messageLoadLimit"},
    reportsEnabled: {type: "boolean", default: true, column: "reportsEnabled"},
    uploadFileTypes: {type: "json", default: {}, column: "uploadFileTypes"},
    rateLimit: {type: "number", default: 512, column: "rateLimit"},
    dropInterval: {type: "number", default: 5, column: "dropInterval"},
    defaultTheme: {type: "text", default: "default", column: "defaultTheme"},
    showMemberCountryCodes: {type: "boolean", default: true, column: "showMemberCountryCodes"},
    inactiveMemberIgnoreTimeout: {type: "text", default: "30 days", column: "inactiveMemberIgnoreTimeout"},
    welcomeMessageEnabled: {type: "boolean", default: true, column: "welcomeMessageEnabled"},
    welcomeMessageText: {type: "text", default: defaultWelcomeMessage, column: "welcomeMessageText"},

    urlWhitelist: {type: "json", default: []},
    companyDomainWhitelist: {type: "json", default: []},
    blacklist: {type: "json", default: []},
    whitelist: {type: "json", default: []},
    blockedCountryCodes: {type: "json", default: []},
    blockDataCenter: {type: "boolean", default: true},
    ipSecApiKey: {type: "text", default: null},
    blockSatelite: {type: "boolean", default: true},
    blockCrawler: {type: "boolean", default: true},
    blockBogon: {type: "boolean", default: true},
    blockProxy: {type: "boolean", default: true},
    blockVPN: {type: "boolean", default: true},
    blockTor: {type: "boolean", default: true},
    blockAbuser: {type: "boolean", default: true},

    userSlowmode: {type: "number", default: 0},
    userSlowmodeDuration: {type: "text", default: "2 minutes"},
    actionRateLimit: {type: "number", default: 0},
    recordHistory: {type: "text", default: "14 days"},

    allowXSSTesting: {type: "boolean", default: false},
    displayName: {type: "text", default: "BANNED"},
    displayMessageNotice: {type: "text", default: '<span class="content-hidden">[ Content hidden ]</span>'},
    ipBanDuration: {type: "text", default: "10 minutes"},
    memberListHideBanned: {type: "boolean", default: true},

    contactEmail: {type: "text", default: null},
    contactWebsite: {type: "text", default: null},
    contactReddit: {type: "text", default: null},
    contactDiscord: {type: "text", default: null},
    contactGithub: {type: "text", default: null},
    contactSignal: {type: "text", default: null},
    contactOwner: {type: "json", default: {name: ""}},

    discoveryEnabled: {type: "boolean", default: true},
    discoveryNetworkSyncing: {type: "boolean", default: true},
    discoveryDefaultStatus: {type: "text", default: "verified"},
    discoveryHosts: {type: "json", default: []},
};

function encodeSettingValue(value) {
    return JSON.stringify(value);
}

function decodeSettingValue(value) {
    if (value === null || value === undefined) return value;
    if (typeof value !== "string") return value;
    try {
        return JSON.parse(value);
    } catch {
        return value;
    }
}

async function readSettingValue(serverId, settingKey) {
    const rows = await queryDatabase(
        `SELECT value
         FROM serversettings
         WHERE serverId = ? AND settingKey = ? LIMIT 1`,
        [serverId, settingKey],
    );
    if (rows.length === 0) return undefined;
    return decodeSettingValue(rows[0].value);
}

async function writeSettingValue(serverId, settingKey, value) {
    await queryDatabase(
        `INSERT INTO serversettings (serverId, settingKey, value)
         VALUES (?, ?, ?) ON DUPLICATE KEY
        UPDATE value = VALUES(value)`,
        [serverId, settingKey, encodeSettingValue(value)],
    );
}

let activeServer = null;

export function normalizeServerId(serverId) {
    const id = String(serverId ?? "").trim();
    if (!serverIdPattern.test(id)) throw new Error(`Invalid server id: ${serverId}`);
    return id;
}

export function setActiveServer(server) {
    if (server === null) {
        activeServer = null;
        return null;
    }
    if (!server?.id) throw new Error("Active server is missing an id");
    activeServer = {...server, id: normalizeServerId(server.id)};
    return activeServer;
}

export function getActiveServer() {
    return activeServer;
}

export function getActiveServerId() {
    return activeServer?.id ?? "0";
}

function settingRowId(serverId, type) {
    return `server-setting-${crypto.createHash("sha1")
        .update(`${serverId}:${type}`)
        .digest("hex")}`;
}

function cleanRow(row) {
    if (!row) return null;
    const copy = {...row};
    delete copy.rowId;
    delete copy.id;
    delete copy.serverId;
    return copy;
}

function toDatabaseValue(value, type) {
    if (value === null || value === undefined) return value;
    if (type === "json") return JSON.stringify(value);
    if (type === "boolean") return value === true || value === 1 || value === "1" ? 1 : 0;
    if (type === "number") return Number(value);
    return value;
}

function fromDatabaseValue(value, type) {
    if (value === null || value === undefined) return value;
    if (type === "json") return parseJson(value, null);
    if (type === "boolean") return value === true || value === 1 || value === "1";
    if (type === "number") return Number(value);
    return value;
}

function roleDatabaseId(serverId, roleId) {
    return `${serverId}:${roleId}`;
}

async function createServerRolesAndGroups(serverId) {
    const roles = {
        "0": {
            name: "Member",
            color: "#FFFFFF",
            deletable: 0,
            sortId: 1,
            displaySeperate: 1,
            hasRole: 1,
            permissions: {
                readMessages: 1,
                sendMessages: 1,
                uploadFiles: 1,
                redeemKey: 1,
                maxUpload: "10",
                manageChannels: 0,
                viewChannelHistory: 1,
                createReports: 1,
            },
        },
        "1": {
            name: "Offline",
            color: "#7C808A",
            deletable: 0,
            sortId: 0,
            displaySeperate: 1,
            hasRole: 0,
            permissions: {},
        },
        "1111": {
            name: "Administrator",
            color: "#ff0000",
            deletable: 0,
            sortId: 3,
            displaySeperate: 1,
            hasRole: 1,
            permissions: {readMessages: 1, administrator: 1, manageChannels: 0},
        },
    };

    for (const [roleId, role] of Object.entries(roles)) {
        const databaseRoleId = roleDatabaseId(serverId, roleId);
        await queryDatabase(
            `INSERT
            IGNORE INTO roles
                (id, serverId, name, color, deletable, sortId, displaySeperate, hasRole)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
            [databaseRoleId, serverId, role.name, role.color, role.deletable,
                role.sortId, role.displaySeperate, role.hasRole],
        );

        for (const [permission, value] of Object.entries(role.permissions)) {
            await queryDatabase(
                `INSERT
                IGNORE INTO role_permissions (serverId, roleId, permission_name, permission_value)
             VALUES (?, ?, ?, ?)`,
                [serverId, databaseRoleId, permission, JSON.stringify(value)],
            );
        }
    }

    const existingGroups = await queryDatabase(
        "SELECT id FROM groups WHERE serverId = ? LIMIT 1",
        [serverId],
    );

    if (existingGroups.length === 0) {
        await queryDatabase(
            `INSERT
            IGNORE INTO groups (id, serverId, name, icon, banner, isDeletable, sortId, access)
             VALUES ('0', ?, 'Home', '/img/default_icon.png', '/img/default_banner.png', 1, 2, '[]')`,
            [serverId],
        );

        await queryDatabase(
            `INSERT
            IGNORE INTO categories (id, serverId, groupId, name, sortId)
             VALUES ('0', ?, '0', 'General', 2)`,
            [serverId],
        );

        await queryDatabase(
            `INSERT
            IGNORE INTO channels
                (id, serverId, groupId, categoryId, name, type, description, sortId, msgCount)
             VALUES ('0', ?, '0', '0', 'chat', 'text', '', 0, 0)`,
            [serverId],
        );

        for (const [permission, value] of Object.entries({
            viewGroup: 1,
            sendMessages: 1,
            readMessages: 1,
        })) {
            await queryDatabase(
                `INSERT
                IGNORE INTO group_permissions
                    (serverId, groupId, roleId, permission_name, permission_value)
                 VALUES (?, '0', '0', ?, ?)`,
                [serverId, permission, JSON.stringify(value)],
            );
        }
        for (const [permission, value] of Object.entries({
            readMessages: 1,
            sendMessages: 1,
            viewChannel: 1,
            viewChannelHistory: 1,
        })) {
            await queryDatabase(
                `INSERT
                IGNORE INTO channel_permissions
                    (serverId, channelId, roleId, permission_name, permission_value)
                 VALUES (?, '0', '0', ?, ?)`,
                [serverId, permission, JSON.stringify(value)],
            );
        }
    }

    const existingAdminTokens = await queryDatabase(
        "SELECT token FROM role_tokens WHERE serverId = ? AND roleId = '1111' LIMIT 1",
        [serverId],
    );

    if (existingAdminTokens.length === 0) {
        const adminToken = Array.from(
            crypto.randomBytes(64),
            byte => String(byte % 10),
        ).join("");
        await queryDatabase(
            `INSERT
            IGNORE INTO role_tokens (serverId, roleId, token) VALUES (?, '1111', ?)`,
            [serverId, adminToken],
        );
    }
}

export async function getServers() {
    return await queryDatabase("SELECT * FROM servers ORDER BY port, id", []);
}

export async function serverExists(serverId) {
    const id = normalizeServerId(serverId);
    const rows = await queryDatabase("SELECT id FROM servers WHERE id = ? LIMIT 1", [id]);
    return rows.length > 0;
}

export async function getServer(serverId) {
    const id = normalizeServerId(serverId);
    const rows = await queryDatabase("SELECT * FROM servers WHERE id = ? LIMIT 1", [id]);
    return rows[0] ?? null;
}

export async function createServer(serverId = "0", data = {}) {
    const id = normalizeServerId(serverId);
    const existing = await getServer(id);
    if (existing) {
        await createServerRolesAndGroups(id);
        return existing;
    }

    const numericId = Number(id);
    const defaultPort = Number.isFinite(numericId) ? 2052 + numericId : 2052;
    const values = {
        name: data.name ?? "DCTS Server",
        description: data.description ?? "",
        setup: Number(data.setup ?? 0),
        banner_url: data.banner_url ?? null,
        icon: data.icon ?? null,
        about: data.about ?? null,
        homeTitle: data.homeTitle ?? data.name ?? null,
        homeSubtitle: data.homeSubtitle ?? null,
        port: Number(data.port ?? defaultPort),
        url: data.url ?? "localhost",
        maxUploadStorageMb: Number(data.maxUploadStorageMb ?? data.maxUploadStorage ?? 1024),
        messengerDefaultFileUploadLimitMB: Number(data.messengerDefaultFileUploadLimitMB ?? 10),
        maxDmParticipants: Number(data.maxDmParticipants ?? 10),
        slots: Number(data.slots ?? 100),
        reserved: Number(data.reserved ?? 4),
        slotsIpWhitelist: JSON.stringify(data.slotsIpWhitelist ?? ["::1", "::ffff:127.0.0.1"]),
        pow_difficulty: Number(data.pow_difficulty ?? data.powDifficulty ?? 4),
        registration_enabled: data.registration_enabled ?? data.registrationEnabled ?? 1,
        maxLoginAttempts: Number(data.maxLoginAttempts ?? 5),
        defaultChannel: String(data.defaultChannel ?? "0"),
        countryCode: data.countryCode ?? null,
        messageLoadLimit: Number(data.messageLoadLimit ?? 50),
        reportsEnabled: data.reportsEnabled ?? 1,
        uploadFileTypes: JSON.stringify(data.uploadFileTypes ?? defaultUploadFileTypes),
        rateLimit: Number(data.rateLimit ?? 512),
        dropInterval: Number(data.dropInterval ?? 5),
        defaultTheme: data.defaultTheme ?? "default",
        showMemberCountryCodes: data.showMemberCountryCodes ?? 1,
        inactiveMemberIgnoreTimeout: data.inactiveMemberIgnoreTimeout ?? "30 days",
        welcomeMessageEnabled: data.welcomeMessageEnabled ?? 1,
        welcomeMessageText: data.welcomeMessageText ?? defaultWelcomeMessage,
    };

    const columns = Object.keys(values);
    await queryDatabase(
        `INSERT INTO servers (id, ${columns.map(column => column).join(", ")})
         VALUES (?, ${columns.map(() => "?").join(", ")})`,
        [id, ...columns.map(column => values[column])],
    );
    await createServerRolesAndGroups(id);

    return await getServer(id);
}

export async function getServerSettings(serverId = getActiveServerId()) {
    const id = normalizeServerId(serverId);
    const server = await getServer(id);
    if (!server) return null;

    const result = {};
    for (const [settingKey, definition] of Object.entries(settingsDefinition)) {
        if (definition.column) {
            result[settingKey] = fromDatabaseValue(server[definition.column], definition.type);
        } else {
            let value = await readSettingValue(id, settingKey);
            if (value === undefined) value = definition.default;
            result[settingKey] = value;
        }
    }
    result.id = String(server.id);

    result.registrationCodes = await queryDatabase(
        "SELECT * FROM server_registration_codes WHERE serverId = ?",
        [id],
    );

    return result;
}

export async function getServerSettingForServer(serverId, setting, fallback = undefined) {
    const id = normalizeServerId(serverId);
    if (setting === "id") return id;

    const definition = settingsDefinition[setting];
    if (!definition) throw new Error(`Unknown server setting: ${setting}`);

    if (definition.column) {
        const server = await getServer(id);
        if (!server || server[definition.column] === undefined) return fallback;
        return fromDatabaseValue(server[definition.column], definition.type);
    }

    if (setting === "registrationCodes") {
        const rows = await queryDatabase(
            `SELECT code, expires, max_uses, createdBy
             FROM server_registration_codes
             WHERE serverId = ?`,
            [id],
        );
        const accessCodes = Object.fromEntries(rows.map(row => [
            row.code,
            {
                expires: Number(row.expires),
                maxUses: Number(row.max_uses),
                createdBy: row.createdBy ?? null,
            },
        ]));
        return accessCodes;
    }

    const value = await readSettingValue(id, setting);
    const resolved = value === undefined ? definition.default : value;
    return resolved;
}

export async function getServerSetting(setting, fallback = undefined) {
    return await getServerSettingForServer(getActiveServerId(), setting, fallback);
}

export async function setServerSettingForServer(serverId, setting, value) {
    const id = normalizeServerId(serverId);
    const definition = settingsDefinition[setting];
    if (!definition) throw new Error(`Unknown server setting: ${setting}`);

    if (definition.column) {
        const databaseValue = toDatabaseValue(value, definition.type);
        await queryDatabase(
            `UPDATE servers
             SET ${definition.column} = ?
             WHERE id = ?`,
            [databaseValue, id],
        );
        return await getServerSettings(id);
    }

    await writeSettingValue(id, setting, value);
    return await getServerSettings(id);
}

export async function setServerSetting(setting, value) {
    return await setServerSettingForServer(getActiveServerId(), setting, value);
}

let activeSettings = {};

export async function loadServerSettings(serverId = getActiveServerId()) {
    const id = normalizeServerId(serverId);
    const flat = {};

    const server = await getServer(id);
    if (server) {
        for (const [key, definition] of Object.entries(settingsDefinition)) {
            if (definition.column) {
                flat[key] = fromDatabaseValue(server[definition.column], definition.type);
            }
        }
    }

    const rows = await queryDatabase(
        "SELECT settingKey, value FROM serversettings WHERE serverId = ?",
        [id],
    );
    for (const row of rows) {
        flat[row.settingKey] = decodeSettingValue(row.value);
    }

    for (const [key, definition] of Object.entries(settingsDefinition)) {
        if (flat[key] === undefined) flat[key] = definition.default;
    }

    activeSettings = flat;
}

export function getSetting(setting, fallback = undefined) {
    const definition = settingsDefinition[setting];
    if (definition) {
        if (setting in activeSettings) return activeSettings[setting];
        if (definition.default !== undefined) return definition.default;
    }

    return fallback;
}

export async function setSetting(setting, value) {
    const serverId = getActiveServerId();
    const definition = settingsDefinition[setting];
    if (!definition) throw new Error(`Unknown server setting: ${setting}`);

    if (definition.column) {
        const databaseValue = toDatabaseValue(value, definition.type);
        await queryDatabase(
            `UPDATE servers
             SET ${definition.column} = ?
             WHERE id = ?`,
            [databaseValue, serverId],
        );
        activeSettings[setting] = value;
        return value;
    }

    await writeSettingValue(serverId, setting, value);
    activeSettings[setting] = value;
    return value;
}

export async function setServerSettings(serverId, settings = {}) {
    let result = await getServerSettings(serverId);
    for (const [setting, value] of Object.entries(settings)) {
        result = await setServerSettingForServer(serverId, setting, value);
    }
    return result;
}

function decodePermissionValue(value) {
    if (typeof value !== "string") return value;
    try {
        return JSON.parse(value);
    } catch {
        return value;
    }
}

function localRoleId(serverId, databaseRoleId) {
    const prefix = `${serverId}:`;
    return String(databaseRoleId).startsWith(prefix)
        ? String(databaseRoleId).slice(prefix.length)
        : String(databaseRoleId);
}

export async function getServerRoles(serverId) {
    const id = normalizeServerId(serverId);
    const rows = await queryDatabase(
        "SELECT * FROM roles WHERE serverId = ? ORDER BY sortId DESC",
        [id],
    );
    if (rows.length === 0) return {};

    const permissions = await queryDatabase(
        `SELECT roleId, permission_name, permission_value
         FROM role_permissions
         WHERE serverId = ?
           AND roleId IN (${rows.map(() => "?").join(", ")})`,
        [id, ...rows.map(row => row.id)],
    );
    const roleMembers = await queryDatabase(
        "SELECT roleId, memberId FROM role_members WHERE serverId = ?",
        [id],
    );
    const roleTokens = await queryDatabase(
        "SELECT roleId, token FROM role_tokens WHERE serverId = ?",
        [id],
    );

    return Object.fromEntries(rows.map(row => {
        const roleId = localRoleId(id, row.id);
        return [roleId, {
            info: {
                id: roleId,
                name: row.name,
                icon: row.icon ?? null,
                color: row.color ?? "#FFFFFF",
                background: row.background ?? null,
                backgroundClip: row.backgroundClip ?? null,
                deletable: Number(row.deletable ?? 1),
                sortId: Number(row.sortId ?? 9999),
                displaySeperate: Number(row.displaySeperate ?? 0),
                hasRole: Number(row.hasRole ?? 0),
                type: row.type ?? undefined,
                guildId: row.guildId ?? undefined,
                discordManaged: Number(row.discordManaged ?? 0),
            },
            permissions: Object.fromEntries(
                permissions
                    .filter(permission => permission.roleId === row.id)
                    .map(permission => [
                        permission.permission_name,
                        decodePermissionValue(permission.permission_value),
                    ]),
            ),
            members: roleMembers
                .filter(member => String(member.roleId) === roleId)
                .map(member => String(member.memberId)),
            token: roleTokens
                .filter(token => String(token.roleId) === roleId)
                .map(token => token.token),
        }];
    }));
}

export async function getServerGroups(serverId) {
    const id = normalizeServerId(serverId);
    const groupRows = await queryDatabase(
        "SELECT * FROM groups WHERE serverId = ? ORDER BY sortId",
        [id],
    );
    if (groupRows.length === 0) return {};

    const categoryRows = await queryDatabase(
        "SELECT * FROM categories WHERE serverId = ? ORDER BY sortId",
        [id],
    );
    const channelRows = await queryDatabase(
        "SELECT * FROM channels WHERE serverId = ? ORDER BY sortId",
        [id],
    );
    const groupPermissions = await queryDatabase(
        "SELECT groupId, roleId, permission_name, permission_value FROM group_permissions WHERE serverId = ?",
        [id],
    );
    const channelPermissions = await queryDatabase(
        "SELECT channelId, roleId, permission_name, permission_value FROM channel_permissions WHERE serverId = ?",
        [id],
    );

    const groups = Object.fromEntries(groupRows.map(row => {
        const groupId = String(row.id);
        return [groupId, {
            info: {
                id: groupId,
                name: row.name,
                icon: row.icon ?? null,
                banner: row.banner ?? null,
                description: row.description ?? null,
                isDeletable: Number(row.isDeletable ?? 1),
                sortId: Number(row.sortId ?? 0),
                access: parseJson(row.access, []),
            },
            channels: {categories: {}},
            permissions: {},
        }];
    }));

    for (const row of categoryRows) {
        const group = groups[String(row.groupId)];
        if (!group) continue;
        group.channels.categories[String(row.id)] = {
            info: {
                id: String(row.id),
                name: row.name,
                sortId: Number(row.sortId ?? 0),
                ...(row.type ? {type: row.type} : {}),
                ...(row.guildId ? {guildId: row.guildId} : {}),
            },
            channel: {},
        };
    }

    for (const row of channelRows) {
        const category = groups[String(row.groupId)]
            ?.channels.categories[String(row.categoryId)];
        if (!category) continue;
        category.channel[String(row.id)] = {
            id: String(row.id),
            name: row.name,
            type: row.type,
            ...(row.type === "voice" ? {bitrate: Number(row.bitrate ?? 128)} : {}),
            description: row.description ?? "",
            sortId: Number(row.sortId ?? 0),
            permissions: {},
            ...(row.discord ? {discord: parseJson(row.discord, {})} : {}),
            msgCount: Number(row.msgCount ?? 0),
        };
    }

    for (const row of groupPermissions) {
        const group = groups[String(row.groupId)];
        if (!group) continue;
        group.permissions[String(row.roleId)] ??= {};
        group.permissions[String(row.roleId)][row.permission_name] =
            decodePermissionValue(row.permission_value);
    }
    for (const row of channelPermissions) {
        for (const group of Object.values(groups)) {
            const channel = Object.values(group.channels.categories)
                .map(category => category.channel[String(row.channelId)])
                .find(Boolean);
            if (!channel) continue;
            channel.permissions[String(row.roleId)] ??= {};
            channel.permissions[String(row.roleId)][row.permission_name] =
                decodePermissionValue(row.permission_value);
            break;
        }
    }

    return groups;
}

export async function getServerRuntimeConfig(serverId, globalConfig) {
    const id = normalizeServerId(serverId);
    await createServer(id);

    const server = await getServer(id);
    if (!server) throw new Error(`Server ${id} does not exist`);
    const globalInfo = globalConfig?.serverinfo ?? {};
    const registrationCodes = await queryDatabase(
        "SELECT code, expires, max_uses, createdBy FROM server_registration_codes WHERE serverId = ?",
        [id],
    );
    const config = {
        serverinfo: {
            sql: {...globalInfo.sql},
            livekit: globalInfo.livekit,
            ssl: globalInfo.ssl,
            registration: {
                accessCodes: Object.fromEntries(registrationCodes.map(row => [
                    row.code,
                    {
                        expires: Number(row.expires),
                        maxUses: Number(row.max_uses),
                        createdBy: row.createdBy ?? null,
                    },
                ])),
            },
            app: {
                ...globalInfo.app,
                url: {
                    livekit: globalInfo.app?.url?.livekit,
                    dcts: server.url,
                },
            },
        },
        serverroles: await getServerRoles(id),
        groups: await getServerGroups(id),
        servermembers: {},
        ipblacklist: [],
        banlist: {},
        mutelist: {},
    };

    config.runtime = {
        serverId: id,
    };
    return config;
}

async function upsertConnectionRow(connection, table, row) {
    const columns = Object.keys(row);
    const updates = columns
        .filter(column => column !== "id")
        .map(column => `${column} = VALUES(${column})`)
        .join(", ");
    await connection.query(
        `INSERT INTO ${table}
             (${columns.map(column => column).join(", ")})
         VALUES (${columns.map(() => "?").join(", ")}) ON DUPLICATE KEY
        UPDATE ${updates}`,
        columns.map(column => row[column]),
    );
}

async function saveRuntimeRoles(connection, config, serverId) {
    await connection.query(
        `DELETE
        rp FROM role_permissions rp
         WHERE rp.serverId = ?`,
        [serverId],
    );
    await connection.query("DELETE FROM role_members WHERE serverId = ?", [serverId]);
    await connection.query("DELETE FROM role_tokens WHERE serverId = ?", [serverId]);
    await connection.query("DELETE FROM roles WHERE serverId = ?", [serverId]);

    for (const [roleId, role] of Object.entries(config.serverroles ?? {})) {
        const info = role?.info ?? {};
        const databaseRoleId = roleDatabaseId(serverId, roleId);
        await upsertConnectionRow(connection, "roles", {
            id: databaseRoleId,
            serverId,
            name: info.name ?? "Role",
            color: info.color ?? "white",
            background: info.background ?? null,
            backgroundClip: info.backgroundClip ?? null,
            icon: info.icon ?? null,
            deletable: Number(info.deletable ?? 1),
            sortId: Number(info.sortId ?? 9999),
            displaySeperate: Number(info.displaySeperate ?? 0),
            hasRole: Number(info.hasRole ?? 0),
            type: info.type ?? null,
            guildId: info.guildId ?? null,
            discordManaged: Number(info.discordManaged ?? 0),
        });

        for (const [permission, value] of Object.entries(role?.permissions ?? {})) {
            await upsertConnectionRow(connection, "role_permissions", {
                serverId,
                roleId: databaseRoleId,
                permission_name: permission,
                permission_value: JSON.stringify(value),
            });
        }
        for (const memberId of new Set(role?.members ?? [])) {
            await upsertConnectionRow(connection, "role_members", {
                serverId,
                roleId: String(roleId),
                memberId: String(memberId),
            });
        }
        for (const token of new Set(role?.token ?? [])) {
            if (!token) continue;
            await upsertConnectionRow(connection, "role_tokens", {
                serverId,
                roleId: String(roleId),
                token,
            });
        }
    }
}

async function saveRuntimeGroups(connection, config, serverId) {
    await connection.query("DELETE FROM channel_permissions WHERE serverId = ?", [serverId]);
    await connection.query("DELETE FROM group_permissions WHERE serverId = ?", [serverId]);
    await connection.query("DELETE FROM channels WHERE serverId = ?", [serverId]);
    await connection.query("DELETE FROM categories WHERE serverId = ?", [serverId]);
    await connection.query("DELETE FROM groups WHERE serverId = ?", [serverId]);

    for (const [groupId, group] of Object.entries(config.groups ?? {})) {
        const info = group?.info ?? {};
        await upsertConnectionRow(connection, "groups", {
            id: String(groupId),
            serverId,
            name: info.name ?? "Group",
            icon: info.icon ?? null,
            banner: info.banner ?? null,
            description: info.description ?? null,
            isDeletable: Number(info.isDeletable ?? 1),
            sortId: Number(info.sortId ?? 0),
            access: JSON.stringify(info.access ?? []),
        });

        for (const [roleId, permissions] of Object.entries(group?.permissions ?? {})) {
            for (const [permission, value] of Object.entries(permissions ?? {})) {
                await upsertConnectionRow(connection, "group_permissions", {
                    serverId,
                    groupId: String(groupId),
                    roleId: String(roleId),
                    permission_name: permission,
                    permission_value: JSON.stringify(value),
                });
            }
        }

        for (const [categoryId, category] of Object.entries(group?.channels?.categories ?? {})) {
            const categoryInfo = category?.info ?? {};
            await upsertConnectionRow(connection, "categories", {
                id: String(categoryId),
                serverId,
                groupId: String(groupId),
                name: categoryInfo.name ?? "Category",
                sortId: Number(categoryInfo.sortId ?? 0),
                type: categoryInfo.type ?? null,
                guildId: categoryInfo.guildId ?? null,
            });

            for (const [channelId, channel] of Object.entries(category?.channel ?? {})) {
                await upsertConnectionRow(connection, "channels", {
                    id: String(channelId),
                    serverId,
                    groupId: String(groupId),
                    categoryId: String(categoryId),
                    name: channel.name ?? "channel",
                    type: channel.type ?? "text",
                    bitrate: channel.type === "voice" ? channel.bitrate ?? 128 : null,
                    description: channel.description ?? null,
                    sortId: Number(channel.sortId ?? 0),
                    msgCount: Number(channel.msgCount ?? 0),
                    discord: channel.discord ? JSON.stringify(channel.discord) : null,
                });
                for (const [roleId, permissions] of Object.entries(channel.permissions ?? {})) {
                    for (const [permission, value] of Object.entries(permissions ?? {})) {
                        await upsertConnectionRow(connection, "channel_permissions", {
                            serverId,
                            channelId: String(channelId),
                            roleId: String(roleId),
                            permission_name: permission,
                            permission_value: JSON.stringify(value),
                        });
                    }
                }
            }
        }
    }
}

async function saveRuntimeRegistrationCodes(connection, config, serverId) {
    await connection.query("DELETE FROM server_registration_codes WHERE serverId = ?", [serverId]);
    for (const [code, data] of Object.entries(config.serverinfo?.registration?.accessCodes ?? {})) {
        await upsertConnectionRow(connection, "server_registration_codes", {
            id: settingRowId(serverId, `registration:${code}`),
            serverId,
            code,
            expires: Number(data?.expires ?? -1),
            max_uses: Number(data?.maxUses ?? -1),
            createdBy: data?.createdBy ?? null,
        });
    }
}

export async function saveServerRuntimeConfig(config, targetServerId = config.runtime?.serverId) {
    const serverId = normalizeServerId(targetServerId);
    const sql = config.serverinfo?.sql;
    if (!sql?.database) {
        throw new Error("Server runtime config is missing SQL settings");
    }

    const connection = await mysql.createConnection({
        host: sql.host,
        port: Number(sql.port) || 3306,
        user: sql.username,
        password: sql.password,
        database: sql.database,
    });
    try {
        await connection.beginTransaction();
        await saveRuntimeRoles(connection, config, serverId);
        await saveRuntimeGroups(connection, config, serverId);
        await saveRuntimeRegistrationCodes(connection, config, serverId);
        await connection.commit();
    } catch (error) {
        await connection.rollback();
        throw error;
    } finally {
        await connection.end();
    }
}

export async function importLegacyServerConfig(config, serverId = "0") {
    const id = normalizeServerId(serverId);
    if (Number(config?.serverinfo?.setup ?? 0) !== 1) {
        throw new Error("Legacy config is not marked as set up");
    }

    await createServer(id);
    await saveServerRuntimeConfig(config, id);
    return await getServer(id);
}

function parseJson(value, fallback) {
    if (value === null || value === undefined || value === "") return fallback;
    if (typeof value !== "string") return value;
    try {
        return JSON.parse(value);
    } catch {
        return fallback;
    }
}

export function getServerUploadDirectory(serverId = getActiveServerId()) {
    const directory = path.join(process.cwd(), "public", "uploads", normalizeServerId(serverId));
    fs.mkdirSync(directory, {recursive: true});
    return directory;
}

export function getServerEmojiDirectory(serverId = getActiveServerId()) {
    const directory = path.join(process.cwd(), "public", "emojis", normalizeServerId(serverId));
    fs.mkdirSync(directory, {recursive: true});
    return directory;
}

export function getServerEmojiConfigPath(serverId = getActiveServerId()) {
    const directory = path.join(process.cwd(), "configs", "emojis");
    fs.mkdirSync(directory, {recursive: true});
    return path.join(directory, `${normalizeServerId(serverId)}.json`);
}
