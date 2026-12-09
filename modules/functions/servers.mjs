import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import mysql from "mysql2/promise";
import {queryDatabase} from "./mysql/mysql.mjs";

const SERVER_ID_PATTERN = /^[a-zA-Z0-9_-]+$/;
const SETTING_ID_PATTERN = /^[a-zA-Z0-9_.-]+$/;

export const DEFAULT_WELCOME_MESSAGE = `<h3>Welcome to the server!</h3>
<p>We hope you'll like it here!</p>
<p><a href="https://ko-fi.com/shydevil/tip" target="_blank">Donate &lt;3</a></p>`;

const DEFAULT_UPLOAD_FILE_TYPES = {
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

const SETTING_TABLES = {
    ip: "server_settings_moderation_ip",
    ratelimit: "server_settings_moderation_ratelimit",
    bans: "server_settings_moderation_bans",
    contact: "server_settings_contact",
    discovery: "server_settings_discovery",
};

const BOOLEAN_SERVER_COLUMNS = new Set([
    "registration_enabled",
    "reportsEnabled",
    "useCloudflareImageCDN",
    "showMemberCountryCodes",
    "welcomeMessageEnabled",
]);

const JSON_SERVER_COLUMNS = new Set([
    "slotsIpWhitelist",
    "uploadFileTypes",
]);

const SERVER_COLUMNS = new Set([
    "name",
    "description",
    "setup",
    "banner_url",
    "icon",
    "about",
    "homeTitle",
    "homeSubtitle",
    "port",
    "webPort",
    "url",
    "maxUploadStorageMb",
    "messengerDefaultFileUploadLimitMB",
    "maxDmParticipants",
    "slots",
    "reserved",
    "slotsIpWhitelist",
    "pow_difficulty",
    "registration_enabled",
    "maxLoginAttempts",
    "defaultChannel",
    "countryCode",
    "messageLoadLimit",
    "reportsEnabled",
    "uploadFileTypes",
    "useCloudflareImageCDN",
    "cfAccountId",
    "cfAccountToken",
    "cfHash",
    "rateLimit",
    "dropInterval",
    "defaultTheme",
    "showMemberCountryCodes",
    "inactiveMemberIgnoreTimeout",
    "welcomeMessageEnabled",
    "welcomeMessageText",
]);

const SERVER_COLUMN_ALIASES = {
    banner: "banner_url",
    maxUploadStorage: "maxUploadStorageMb",
    powDifficulty: "pow_difficulty",
    registrationEnabled: "registration_enabled",
    "serverinfo.name": "name",
    "serverinfo.description": "description",
    "serverinfo.setup": "setup",
    "serverinfo.port": "port",
    "serverinfo.messenger.defaultFileUploadLimit": "messengerDefaultFileUploadLimitMB",
    "serverinfo.dms.maxParticipants": "maxDmParticipants",
    "serverinfo.maxUploadStorage": "maxUploadStorageMb",
    "serverinfo.maxUploadStorageMb": "maxUploadStorageMb",
    "serverinfo.slots.limit": "slots",
    "serverinfo.slots.reserved": "reserved",
    "serverinfo.slots.ipWhitelist": "slotsIpWhitelist",
    "serverinfo.pow.difficulty": "pow_difficulty",
    "serverinfo.registration.enabled": "registration_enabled",
    "serverinfo.login.maxLoginAttempts": "maxLoginAttempts",
    "serverinfo.defaultChannel": "defaultChannel",
    "serverinfo.countryCode": "countryCode",
    "serverinfo.messageLoadLimit": "messageLoadLimit",
    "serverinfo.uploadFileTypes": "uploadFileTypes",
    "serverinfo.rateLimit": "rateLimit",
    "serverinfo.dropInterval": "dropInterval",
    "serverinfo.defaultTheme": "defaultTheme",
    "serverinfo.reports.enabled": "reportsEnabled",
    "serverinfo.system.members.allowCountryCode": "showMemberCountryCodes",
    "serverinfo.system.members.ignoreTimeout": "inactiveMemberIgnoreTimeout",
    "serverinfo.system.welcome.enabled": "welcomeMessageEnabled",
    "serverinfo.system.welcome.message": "welcomeMessageText",
    "serverinfo.banner": "banner_url",
    "serverinfo.icon": "icon",
    "serverinfo.about": "about",
    "serverinfo.home.title": "homeTitle",
    "serverinfo.home.subtitle": "homeSubtitle",
    "app.url.dcts": "url",
    "url": "url",
};

const NESTED_SETTING_COLUMNS = {
    "moderation.ip.urlWhitelist": ["ip", "urlWhitelist", "json"],
    "moderation.ip.companyDomainWhitelist": ["ip", "companyDomainWhitelist", "json"],
    "moderation.ip.blacklist": ["ip", "blacklist", "json"],
    "moderation.ip.whitelist": ["ip", "whitelist", "json"],
    "moderation.ip.blockedCountryCodes": ["ip", "blockedCountryCodes", "json"],
    "moderation.ip.blockDataCenter": ["ip", "blockDataCenter", "boolean"],
    "moderation.ip.blockSatelite": ["ip", "blockSatelite", "boolean"],
    "moderation.ip.blockCrawler": ["ip", "blockCrawler", "boolean"],
    "moderation.ip.blockBogon": ["ip", "blockBogon", "boolean"],
    "moderation.ip.blockProxy": ["ip", "blockProxy", "boolean"],
    "moderation.ip.blockVPN": ["ip", "blockVPN", "boolean"],
    "moderation.ip.blockTor": ["ip", "blockTor", "boolean"],
    "moderation.ip.blockAbuser": ["ip", "blockAbuser", "boolean"],
    "moderation.ratelimit.actions.user_slowmode": ["ratelimit", "user_slowmode", "number"],
    "moderation.ratelimit.actions.user_slowmode_duration": ["ratelimit", "user_slowmode_duration", "text"],
    "moderation.ratelimit.actions.ratelimit": ["ratelimit", "ratelimit", "number"],
    "moderation.ratelimit.record_history": ["ratelimit", "record_history", "text"],
    "moderation.bans.allowXSSTesting": ["bans", "allowXSSTesting", "boolean"],
    "moderation.bans.displayName": ["bans", "displayName", "text"],
    "moderation.bans.displayMessageNotice": ["bans", "displayMessageNotice", "text"],
    "moderation.bans.ipBanDuration": ["bans", "ipBanDuration", "text"],
    "moderation.bans.memberListHideBanned": ["bans", "memberListHideBanned", "boolean"],
    "instance.contact.email": ["contact", "email", "text"],
    "instance.contact.website": ["contact", "website", "text"],
    "instance.contact.reddit": ["contact", "reddit", "text"],
    "instance.contact.discord": ["contact", "discord", "text"],
    "instance.contact.github": ["contact", "github", "text"],
    "instance.contact.signal": ["contact", "signal", "text"],
    "instance.contact.owner": ["contact", "owner", "json"],
    "discovery.enabled": ["discovery", "enabled", "boolean"],
    "discovery.networkSyncing": ["discovery", "networkSyncing", "boolean"],
    "discovery.defaultStatus": ["discovery", "defaultStatus", "text"],
    "discovery.hosts": ["discovery", "hosts", "json"],
};

let activeServer = null;

export function normalizeServerId(serverId) {
    const id = String(serverId ?? "").trim();
    if (!SERVER_ID_PATTERN.test(id)) throw new Error(`Invalid server id: ${serverId}`);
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

function serverSettingPath(setting) {
    return String(setting)
        .trim()
        .replace(/^serverinfo\./, "");
}

function resolveServerColumn(settingPath) {
    return SERVER_COLUMN_ALIASES[settingPath]
        ?? SERVER_COLUMN_ALIASES[`serverinfo.${settingPath}`]
        ?? settingPath;
}

function settingUpdateObject(settingPath, value) {
    const result = {};
    const keys = settingPath.split(".").filter(Boolean);
    let target = result;

    for (let index = 0; index < keys.length; index += 1) {
        const key = keys[index];
        if (index === keys.length - 1) target[key] = value;
        else target = target[key] ??= {};
    }

    return result;
}

async function syncActiveServerConfig(serverId, settings = null, server = null) {
    const id = normalizeServerId(serverId);
    if (!activeServer || activeServer.id !== id) return false;

    const serverRow = server ?? await getServer(id);
    if (!serverRow) return false;

    const {serverconfig} = await import("./init/config.mjs");
    applyServerToConfig(serverconfig, serverRow, settings);
    activeServer = {...activeServer, ...serverRow, id};
    return true;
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

async function createSettingRows(serverId) {
    for (const type of Object.keys(SETTING_TABLES)) {
        await queryDatabase(
            `INSERT INTO \`${SETTING_TABLES[type]}\` (id, serverId)
             VALUES (?, ?) ON DUPLICATE KEY
            UPDATE serverId =
            VALUES (serverId)`,
            [settingRowId(serverId, type), serverId],
        );
    }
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
        await createSettingRows(id);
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
        webPort: Number(data.webPort ?? data.port ?? defaultPort),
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
        uploadFileTypes: JSON.stringify(data.uploadFileTypes ?? DEFAULT_UPLOAD_FILE_TYPES),
        useCloudflareImageCDN: data.useCloudflareImageCDN ?? 0,
        cfAccountId: data.cfAccountId ?? null,
        cfAccountToken: data.cfAccountToken ?? null,
        cfHash: data.cfHash ?? null,
        rateLimit: Number(data.rateLimit ?? 512),
        dropInterval: Number(data.dropInterval ?? 5),
        defaultTheme: data.defaultTheme ?? "default",
        showMemberCountryCodes: data.showMemberCountryCodes ?? 1,
        inactiveMemberIgnoreTimeout: data.inactiveMemberIgnoreTimeout ?? "30 days",
        welcomeMessageEnabled: data.welcomeMessageEnabled ?? 1,
        welcomeMessageText: data.welcomeMessageText ?? DEFAULT_WELCOME_MESSAGE,
    };

    const columns = Object.keys(values);
    await queryDatabase(
        `INSERT INTO servers (id, ${columns.map(column => `\`${column}\``).join(", ")})
         VALUES (?, ${columns.map(() => "?").join(", ")})`,
        [id, ...columns.map(column => values[column])],
    );
    await createSettingRows(id);
    await createServerRolesAndGroups(id);

    return await getServer(id);
}

export async function getServerSettings(serverId = getActiveServerId()) {
    const id = normalizeServerId(serverId);
    const server = await getServer(id);
    if (!server) return null;

    const serverRow = cleanRow(server);
    serverRow.id = String(server.id);
    const result = {
        server: serverRow,
        moderation: {},
        instance: {contact: {}},
        discovery: {},
        registrationCodes: [],
    };

    for (const [type, table] of Object.entries(SETTING_TABLES)) {
        const rows = await queryDatabase(
            `SELECT *
             FROM \`${table}\`
             WHERE serverId = ? LIMIT 1`,
            [id],
        );
        const row = cleanRow(rows[0]);
        if (!row) continue;

        if (type === "contact") result.instance.contact = row;
        else if (type === "ratelimit") {
            result.moderation.ratelimit = {
                actions: {
                    user_slowmode: row.user_slowmode,
                    user_slowmode_duration: row.user_slowmode_duration,
                    ratelimit: row.ratelimit,
                },
                record_history: row.record_history,
            };
        } else if (type === "discovery") {
            result.discovery = row;
            result.moderation.discovery = row;
        } else {
            result.moderation[type] = row;
        }
    }

    result.registrationCodes = await queryDatabase(
        "SELECT * FROM server_registration_codes WHERE serverId = ?",
        [id],
    );

    return result;
}

export async function getServerSettingForServer(serverId, setting, fallback = undefined) {
    const id = normalizeServerId(serverId);
    const settingPath = serverSettingPath(setting);
    if (!settingPath) throw new Error(`Invalid server setting: ${setting}`);

    if (settingPath === "id") return id;

    const serverColumn = resolveServerColumn(settingPath);
    if (SERVER_COLUMNS.has(serverColumn)) {
        const server = await getServer(id);
        if (!server || server[serverColumn] === undefined) return fallback;

        await syncActiveServerConfig(id, null, server);
        const valueType = JSON_SERVER_COLUMNS.has(serverColumn)
            ? "json"
            : BOOLEAN_SERVER_COLUMNS.has(serverColumn)
                ? "boolean"
                : "text";
        return fromDatabaseValue(server[serverColumn], valueType);
    }

    if (settingPath === "registration.accessCodes") {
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
        await syncActiveServerConfig(id, {registrationCodes: rows});
        return accessCodes;
    }

    const nested = NESTED_SETTING_COLUMNS[settingPath];
    if (!nested) throw new Error(`Unknown server setting: ${setting}`);

    const [type, column, valueType] = nested;
    const table = SETTING_TABLES[type];
    const rows = await queryDatabase(
        `SELECT ${mysql.escapeId(column)}
         FROM ${mysql.escapeId(table)}
         WHERE serverId = ? LIMIT 1`,
        [id],
    );
    if (rows.length === 0 || rows[0][column] === undefined) return fallback;
    const value = fromDatabaseValue(rows[0][column], valueType);
    await syncActiveServerConfig(
        id,
        settingUpdateObject(settingPath, value),
    );
    return value;
}

export async function getServerSetting(setting, fallback = undefined) {
    return await getServerSettingForServer(getActiveServerId(), setting, fallback);
}

export async function setServerSettingForServer(serverId, setting, value) {
    const id = normalizeServerId(serverId);
    const settingPath = serverSettingPath(setting);
    if (!settingPath || (!SERVER_COLUMNS.has(settingPath) && !SETTING_ID_PATTERN.test(settingPath))) {
        throw new Error(`Invalid server setting: ${setting}`);
    }

    const serverColumn = resolveServerColumn(settingPath);
    if (SERVER_COLUMNS.has(serverColumn)) {
        let databaseValue = value;
        if (BOOLEAN_SERVER_COLUMNS.has(serverColumn)) databaseValue = toDatabaseValue(value, "boolean");
        else if (JSON_SERVER_COLUMNS.has(serverColumn)) databaseValue = toDatabaseValue(value, "json");

        await queryDatabase(
            `UPDATE servers
             SET \`${serverColumn}\` = ?
             WHERE id = ?`,
            [databaseValue, id],
        );
        await syncActiveServerConfig(id);
        return await getServerSettings(id);
    }

    const nested = NESTED_SETTING_COLUMNS[settingPath];
    if (!nested) throw new Error(`Unknown server setting: ${setting}`);

    const [type, column, valueType] = nested;
    const table = SETTING_TABLES[type];
    const databaseValue = toDatabaseValue(value, valueType);
    await queryDatabase(
        `INSERT INTO \`${table}\` (id, serverId, \`${column}\`)
         VALUES (?, ?, ?) ON DUPLICATE KEY
        UPDATE \`${column}\` =
        VALUES (\`${column}\`)`,
        [settingRowId(id, type), id, databaseValue],
    );

    await syncActiveServerConfig(
        id,
        settingUpdateObject(
            settingPath,
            fromDatabaseValue(databaseValue, valueType),
        ),
    );
    return await getServerSettings(id);
}

export async function setServerSetting(setting, value) {
    return await setServerSettingForServer(getActiveServerId(), setting, value);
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
    const settings = await getServerSettings(id);
    if (!settings) throw new Error(`Server ${id} does not exist`);

    const server = await getServer(id);
    const globalInfo = globalConfig?.serverinfo ?? {};
    const config = {
        serverinfo: {
            sql: {...globalInfo.sql},
            livekit: globalInfo.livekit,
            ssl: globalInfo.ssl,
            app: {
                ...globalInfo.app,
                // DCTS URLs are server-scoped; only shared service URLs come from config.json.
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

    applyServerToConfig(config, server, settings);
    config.runtime = {
        serverId: id,
    };
    return config;
}

function databaseBoolean(value) {
    return value === true || value === 1 || value === "1" ? 1 : 0;
}

async function upsertConnectionRow(connection, table, row) {
    const columns = Object.keys(row);
    const updates = columns
        .filter(column => column !== "id")
        .map(column => `${mysql.escapeId(column)} = VALUES(${mysql.escapeId(column)})`)
        .join(", ");
    await connection.query(
        `INSERT INTO \`${table}\`
             (${columns.map(column => mysql.escapeId(column)).join(", ")})
         VALUES (${columns.map(() => "?").join(", ")}) ON DUPLICATE KEY
        UPDATE ${updates}`,
        columns.map(column => row[column]),
    );
}

async function saveRuntimeServerRow(connection, config, serverId) {
    const info = config.serverinfo ?? {};
    const values = {
        name: info.name ?? "DCTS Server",
        description: info.description ?? "",
        setup: Number(info.setup ?? 0),
        banner_url: info.banner ?? null,
        icon: info.icon ?? null,
        about: info.about ?? null,
        homeTitle: info.home?.title ?? info.name ?? null,
        homeSubtitle: info.home?.subtitle ?? null,
        port: Number(info.port) || 2052,
        webPort: Number(info.webPort) || Number(info.port) || 2052,
        url: info.app?.url?.dcts ?? "localhost",
        maxUploadStorageMb: Number(info.maxUploadStorageMb ?? info.maxUploadStorage) || 1024,
        messengerDefaultFileUploadLimitMB: Number(info.messenger?.defaultFileUploadLimit) || 10,
        maxDmParticipants: Number(info.dms?.maxParticipants) || 10,
        slots: Number(info.slots?.limit) || 100,
        reserved: Number(info.slots?.reserved) || 4,
        slotsIpWhitelist: JSON.stringify(info.slots?.ipWhitelist ?? []),
        pow_difficulty: Number(info.pow?.difficulty) || 4,
        registration_enabled: databaseBoolean(info.registration?.enabled),
        maxLoginAttempts: Number(info.login?.maxLoginAttempts) || 5,
        defaultChannel: String(info.defaultChannel ?? "0"),
        countryCode: info.countryCode ?? null,
        messageLoadLimit: Number(info.messageLoadLimit) || 50,
        reportsEnabled: databaseBoolean(info.reports?.enabled),
        uploadFileTypes: JSON.stringify(info.uploadFileTypes ?? {}),
        useCloudflareImageCDN: databaseBoolean(info.useCloudflareImageCDN),
        cfAccountId: info.cfAccountId ?? null,
        cfAccountToken: info.cfAccountToken ?? null,
        cfHash: info.cfHash ?? null,
        rateLimit: Number(info.rateLimit) || 512,
        dropInterval: Number(info.dropInterval) || 5,
        defaultTheme: info.defaultTheme ?? "default",
        showMemberCountryCodes: databaseBoolean(info.system?.members?.allowCountryCode),
        inactiveMemberIgnoreTimeout: info.system?.members?.ignoreTimeout ?? "30 days",
        welcomeMessageEnabled: databaseBoolean(info.system?.welcome?.enabled),
        welcomeMessageText: info.system?.welcome?.message ?? DEFAULT_WELCOME_MESSAGE,
    };
    const columns = Object.keys(values);
    await connection.query(
        `UPDATE servers
         SET ${columns.map(column => `${mysql.escapeId(column)} = ?`).join(", ")}
         WHERE id = ?`,
        [...columns.map(column => values[column]), serverId],
    );
}

async function saveRuntimeSettings(connection, config, serverId) {
    const info = config.serverinfo ?? {};
    const moderation = info.moderation ?? {};
    const ip = moderation.ip ?? {};
    const ratelimit = moderation.ratelimit ?? {};
    const actions = ratelimit.actions ?? {};
    const bans = moderation.bans ?? {};
    const contact = info.instance?.contact ?? {};
    const discovery = info.discovery ?? {};

    await upsertConnectionRow(connection, "server_settings_moderation_ip", {
        id: settingRowId(serverId, "ip"),
        serverId,
        urlWhitelist: JSON.stringify(ip.urlWhitelist ?? []),
        companyDomainWhitelist: JSON.stringify(ip.companyDomainWhitelist ?? []),
        blacklist: JSON.stringify(ip.blacklist ?? []),
        whitelist: JSON.stringify(ip.whitelist ?? []),
        blockedCountryCodes: JSON.stringify(ip.blockedCountryCodes ?? []),
        blockDataCenter: databaseBoolean(ip.blockDataCenter),
        blockSatelite: databaseBoolean(ip.blockSatelite),
        blockCrawler: databaseBoolean(ip.blockCrawler),
        blockBogon: databaseBoolean(ip.blockBogon),
        blockProxy: databaseBoolean(ip.blockProxy),
        blockVPN: databaseBoolean(ip.blockVPN),
        blockTor: databaseBoolean(ip.blockTor),
        blockAbuser: databaseBoolean(ip.blockAbuser),
    });
    await upsertConnectionRow(connection, "server_settings_moderation_ratelimit", {
        id: settingRowId(serverId, "ratelimit"),
        serverId,
        user_slowmode: Number(actions.user_slowmode) || 0,
        user_slowmode_duration: actions.user_slowmode_duration ?? "2 minutes",
        record_history: ratelimit.record_history ?? "14 days",
        ratelimit: Number(actions.ratelimit) || 0,
    });
    await upsertConnectionRow(connection, "server_settings_moderation_bans", {
        id: settingRowId(serverId, "bans"),
        serverId,
        allowXSSTesting: databaseBoolean(bans.allowXSSTesting),
        displayName: bans.displayName ?? "Banned",
        displayMessageNotice: bans.displayMessageNotice
            ?? '<span class="content-hidden">[ Content hidden ]</span>',
        ipBanDuration: bans.ipBanDuration ?? "10 minutes",
        memberListHideBanned: databaseBoolean(bans.memberListHideBanned),
    });
    await upsertConnectionRow(connection, "server_settings_contact", {
        id: settingRowId(serverId, "contact"),
        serverId,
        email: contact.email ?? null,
        website: contact.website ?? null,
        reddit: contact.reddit ?? null,
        discord: contact.discord ?? null,
        github: contact.github ?? null,
        signal: contact.signal ?? null,
        owner: JSON.stringify(contact.owner ?? {name: ""}),
    });
    await upsertConnectionRow(connection, "server_settings_discovery", {
        id: settingRowId(serverId, "discovery"),
        serverId,
        enabled: databaseBoolean(discovery.enabled),
        networkSyncing: databaseBoolean(discovery.networkSyncing),
        defaultStatus: discovery.defaultStatus ?? "verified",
        hosts: JSON.stringify(discovery.hosts ?? []),
    });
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
        await saveRuntimeServerRow(connection, config, serverId);
        await saveRuntimeSettings(connection, config, serverId);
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

function setIfPresent(target, key, value) {
    if (value !== undefined && value !== null) target[key] = value;
}

function mergeDefined(target, source) {
    if (!source || typeof source !== "object" || Array.isArray(source)) return target;
    target ??= {};
    for (const [key, value] of Object.entries(source)) {
        if (value && typeof value === "object" && !Array.isArray(value)) {
            target[key] = mergeDefined(target[key], value);
        } else if (value !== undefined) {
            target[key] = value;
        }
    }
    return target;
}

export function applyServerToConfig(config, server, settings = null) {
    if (!config?.serverinfo || !server) return config;

    const info = config.serverinfo;
    info.name = server.name ?? info.name;
    setIfPresent(info, "description", server.description);
    setIfPresent(info, "setup", server.setup);
    setIfPresent(info, "port", server.port);
    setIfPresent(info, "webPort", server.webPort);
    setIfPresent(info, "defaultChannel", server.defaultChannel);
    setIfPresent(info, "countryCode", server.countryCode);
    setIfPresent(info, "messageLoadLimit", server.messageLoadLimit);
    setIfPresent(info, "maxUploadStorageMb", server.maxUploadStorageMb);
    setIfPresent(info, "rateLimit", server.rateLimit);
    setIfPresent(info, "dropInterval", server.dropInterval);
    setIfPresent(info, "defaultTheme", server.defaultTheme);
    setIfPresent(info, "banner", server.banner_url);
    setIfPresent(info, "icon", server.icon);
    setIfPresent(info, "about", server.about);

    info.messenger ??= {};
    setIfPresent(info.messenger, "defaultFileUploadLimit", server.messengerDefaultFileUploadLimitMB);
    setIfPresent(info, "messengerDefaultFileUploadLimitMb", server.messengerDefaultFileUploadLimitMB);
    info.dms ??= {};
    setIfPresent(info.dms, "maxParticipants", server.maxDmParticipants);
    info.slots ??= {};
    setIfPresent(info.slots, "limit", server.slots);
    setIfPresent(info.slots, "reserved", server.reserved);
    info.slots.ipWhitelist = parseJson(server.slotsIpWhitelist, info.slots.ipWhitelist ?? []);
    info.pow ??= {};
    setIfPresent(info.pow, "difficulty", server.pow_difficulty);
    info.login ??= {};
    setIfPresent(info.login, "maxLoginAttempts", server.maxLoginAttempts);
    info.registration ??= {};
    if (server.registration_enabled !== undefined) {
        info.registration.enabled = server.registration_enabled === true
            || server.registration_enabled === 1
            || server.registration_enabled === "1";
    }
    info.uploadFileTypes = parseJson(server.uploadFileTypes, info.uploadFileTypes);
    info.useCloudflareImageCDN = server.useCloudflareImageCDN === true
        || server.useCloudflareImageCDN === 1
        || server.useCloudflareImageCDN === "1";
    setIfPresent(info, "cfAccountId", server.cfAccountId);
    setIfPresent(info, "cfAccountToken", server.cfAccountToken);
    setIfPresent(info, "cfHash", server.cfHash);

    info.system ??= {};
    info.system.members ??= {};
    if (server.showMemberCountryCodes !== undefined) {
        info.system.members.allowCountryCode = server.showMemberCountryCodes === true
            || server.showMemberCountryCodes === 1
            || server.showMemberCountryCodes === "1";
    }
    setIfPresent(info.system.members, "ignoreTimeout", server.inactiveMemberIgnoreTimeout);
    info.system.welcome ??= {};
    if (server.welcomeMessageEnabled !== undefined) {
        info.system.welcome.enabled = server.welcomeMessageEnabled === true
            || server.welcomeMessageEnabled === 1
            || server.welcomeMessageEnabled === "1";
    }
    info.system.welcome.message = server.welcomeMessageText ?? DEFAULT_WELCOME_MESSAGE;
    info.reports ??= {};
    if (server.reportsEnabled !== undefined) {
        info.reports.enabled = server.reportsEnabled === true
            || server.reportsEnabled === 1
            || server.reportsEnabled === "1";
    }

    info.home ??= {};
    setIfPresent(info.home, "title", server.homeTitle ?? server.name);
    setIfPresent(info.home, "subtitle", server.homeSubtitle);
    setIfPresent(info.home, "about", server.about);
    setIfPresent(info.home, "banner_url", server.banner_url);

    info.app ??= {};
    info.app.url ??= {};
    setIfPresent(info.app.url, "dcts", server.url);

    if (settings) {
        if (settings.moderation) info.moderation = mergeDefined(info.moderation, settings.moderation);
        if (settings.instance?.contact) {
            info.instance ??= {};
            info.instance.contact = mergeDefined(info.instance.contact, settings.instance.contact);
        }
        if (settings.discovery) info.discovery = mergeDefined(info.discovery, settings.discovery);
        if (Array.isArray(settings.registrationCodes)) {
            info.registration.accessCodes = Object.fromEntries(
                settings.registrationCodes.map(row => [
                    row.code,
                    {
                        expires: Number(row.expires),
                        maxUses: Number(row.max_uses),
                        createdBy: row.createdBy ?? null,
                    },
                ]),
            );
        }
    }

    return config;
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
