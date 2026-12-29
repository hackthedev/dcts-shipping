import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import Logger from "@hackthedev/terminal-logger";
import {safeTokenCompare} from "../main.mjs";
import DCTS from "../../../sdk/v1/backend/dcts_sdk.mjs";
import {queryDatabase} from "../mysql/mysql.mjs";
import {sanitizeHTML, stripHTML} from "../sanitizing/functions.mjs";
import {
    createServer,
    getServer,
    getServers,
    getServerRoles,
    getServerSettings,
    normalizeServerId,
    setServerSettingForServer,
    setServerSettings,
} from "../servers.mjs";
import {validateCaddyDomain} from "./caddyManager.mjs";
import {saveConfig, serverconfig} from "./config.mjs";
import {
    getManagementClientIp,
    isManagementIpAllowed,
    normalizeManagementIpWhitelist,
} from "./managementAccess.mjs";
import {permList} from "../permissions.mjs";

const DEFAULT_HOST = "127.0.0.1";
const DEFAULT_BODY_LIMIT = 1024 * 1024;
const MEMBER_ID_PATTERN = /^\d{12}$/;
const ROLE_ID_PATTERN = /^[a-zA-Z0-9_-]{1,100}$/;
const PERMISSION_NAME_PATTERN = /^[a-zA-Z0-9_.-]{1,100}$/;

const SERVER_SETTING_ALIASES = {
    banner: "banner_url",
    registrationEnabled: "registration_enabled",
    powDifficulty: "pow_difficulty",
    maxUploadStorage: "maxUploadStorageMb",
    "serverinfo.name": "name",
    "serverinfo.description": "description",
    "serverinfo.setup": "setup",
    "serverinfo.port": "port",
    "serverinfo.webPort": "webPort",
    "serverinfo.url": "url",
    "serverinfo.app.url.dcts": "url",
    "serverinfo.banner": "banner_url",
    "serverinfo.icon": "icon",
    "serverinfo.about": "about",
    "serverinfo.home.title": "homeTitle",
    "serverinfo.home.subtitle": "homeSubtitle",
    "serverinfo.maxUploadStorage": "maxUploadStorageMb",
    "serverinfo.maxUploadStorageMb": "maxUploadStorageMb",
    "serverinfo.messenger.defaultFileUploadLimit": "messengerDefaultFileUploadLimitMB",
    "serverinfo.dms.maxParticipants": "maxDmParticipants",
    "serverinfo.slots.limit": "slots",
    "serverinfo.slots.reserved": "reserved",
    "serverinfo.slots.ipWhitelist": "slotsIpWhitelist",
    "serverinfo.pow.difficulty": "pow_difficulty",
    "serverinfo.registration.enabled": "registration_enabled",
    "serverinfo.login.maxLoginAttempts": "maxLoginAttempts",
    "serverinfo.defaultChannel": "defaultChannel",
    "serverinfo.countryCode": "countryCode",
    "serverinfo.messageLoadLimit": "messageLoadLimit",
    "serverinfo.reports.enabled": "reportsEnabled",
    "serverinfo.uploadFileTypes": "uploadFileTypes",
    "serverinfo.rateLimit": "rateLimit",
    "serverinfo.dropInterval": "dropInterval",
    "serverinfo.defaultTheme": "defaultTheme",
    "serverinfo.system.members.allowCountryCode": "showMemberCountryCodes",
    "serverinfo.system.members.ignoreTimeout": "inactiveMemberIgnoreTimeout",
    "serverinfo.system.welcome.enabled": "welcomeMessageEnabled",
    "serverinfo.system.welcome.message": "welcomeMessageText",
};

const PATCHABLE_SERVER_SETTINGS = new Set([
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
    "rateLimit",
    "dropInterval",
    "defaultTheme",
    "showMemberCountryCodes",
    "inactiveMemberIgnoreTimeout",
    "welcomeMessageEnabled",
    "welcomeMessageText",
    "moderation.ip.urlWhitelist",
    "moderation.ip.companyDomainWhitelist",
    "moderation.ip.blacklist",
    "moderation.ip.whitelist",
    "moderation.ip.blockedCountryCodes",
    "moderation.ip.blockDataCenter",
    "moderation.ip.blockSatelite",
    "moderation.ip.blockCrawler",
    "moderation.ip.blockBogon",
    "moderation.ip.blockProxy",
    "moderation.ip.blockVPN",
    "moderation.ip.blockTor",
    "moderation.ip.blockAbuser",
    "moderation.ratelimit.actions.user_slowmode",
    "moderation.ratelimit.actions.user_slowmode_duration",
    "moderation.ratelimit.actions.ratelimit",
    "moderation.ratelimit.record_history",
    "moderation.bans.allowXSSTesting",
    "moderation.bans.displayName",
    "moderation.bans.displayMessageNotice",
    "moderation.bans.ipBanDuration",
    "moderation.bans.memberListHideBanned",
    "instance.contact.email",
    "instance.contact.website",
    "instance.contact.reddit",
    "instance.contact.discord",
    "instance.contact.github",
    "instance.contact.signal",
    "instance.contact.owner",
    "discovery.enabled",
    "discovery.networkSyncing",
    "discovery.defaultStatus",
    "discovery.hosts",
]);

const NESTED_BOOLEAN_SETTINGS = new Set([
    "moderation.ip.blockDataCenter",
    "moderation.ip.blockSatelite",
    "moderation.ip.blockCrawler",
    "moderation.ip.blockBogon",
    "moderation.ip.blockProxy",
    "moderation.ip.blockVPN",
    "moderation.ip.blockTor",
    "moderation.ip.blockAbuser",
    "moderation.bans.allowXSSTesting",
    "moderation.bans.memberListHideBanned",
    "discovery.enabled",
    "discovery.networkSyncing",
]);

const NESTED_NUMBER_SETTINGS = new Set([
    "moderation.ratelimit.actions.user_slowmode",
    "moderation.ratelimit.actions.ratelimit",
]);

const NESTED_JSON_SETTINGS = new Set([
    "moderation.ip.urlWhitelist",
    "moderation.ip.companyDomainWhitelist",
    "moderation.ip.blacklist",
    "moderation.ip.whitelist",
    "moderation.ip.blockedCountryCodes",
    "instance.contact.owner",
    "discovery.hosts",
]);

const MEMBER_UPDATE_FIELDS = new Set([
    "onboarding",
]);

const MEMBER_PROTECTED_FIELDS = new Set([
    "id",
    "rowId",
    "token",
    "password",
    "pow",
    "publicKey",
    "loginName",
    "joined",
    "lastOnline",
    "isOnline",
    "isBanned",
    "isMuted",
]);

const ROLE_UPDATE_FIELDS = new Set([
    "name",
    "color",
    "background",
    "backgroundClip",
    "icon",
    "sortId",
    "displaySeperate",
    "hasRole",
]);

const SERVER_DELETE_TABLES = [
    "role_permissions",
    "role_members",
    "role_tokens",
    "roles",
    "channel_permissions",
    "group_permissions",
    "channels",
    "categories",
    "groups",
    "server_registration_codes",
    "serversettings",
    "message_reactions",
    "message_logs",
    "messages",
    "dm_room_participants",
    "dms",
    "dm_rooms",
    "reports",
    "auditlog",
    "bans",
    "mutes",
];

class ManagementHttpError extends Error {
    constructor(status, code, message, details = undefined) {
        super(message);
        this.status = status;
        this.code = code;
        this.details = details;
    }
}

function httpError(status, code, message, details = undefined) {
    return new ManagementHttpError(status, code, message, details);
}

function sendJson(res, status, payload, headers = {}) {
    if (res.writableEnded) return;
    const body = JSON.stringify(payload);
    res.writeHead(status, {
        "Content-Type": "application/json; charset=utf-8",
        "Content-Length": Buffer.byteLength(body),
        "Cache-Control": "no-store",
        ...headers,
    });
    res.end(body);
}

function sendEmpty(res, status = 204) {
    if (res.writableEnded) return;
    res.writeHead(status);
    res.end();
}

async function readJsonBody(req, limit = DEFAULT_BODY_LIMIT) {
    if (req.method === "GET" || req.method === "HEAD") return {};

    const chunks = [];
    let size = 0;
    for await (const chunk of req) {
        size += chunk.length;
        if (size > limit) {
            throw httpError(413, "body_too_large", "Request body is too large");
        }
        chunks.push(chunk);
    }

    if (chunks.length === 0) return {};
    const text = Buffer.concat(chunks).toString("utf8").trim();
    if (!text) return {};
    try {
        const parsed = JSON.parse(text);
        if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
            throw new Error("Expected a JSON object");
        }
        return parsed;
    } catch (error) {
        throw httpError(
            400,
            "invalid_json",
            "Request body must be a JSON object",
            error?.message,
        );
    }
}

function isLoopbackOrigin(origin) {
    try {
        const parsed = new URL(origin);
        return ["http:", "https:"].includes(parsed.protocol)
            && ["localhost", "127.0.0.1", "::1", "[::1]"].includes(parsed.hostname);
    } catch {
        return false;
    }
}

function applyCorsHeaders(req, res) {
    const origin = req.headers.origin;
    if (origin && isLoopbackOrigin(origin)) {
        res.setHeader(
            "Access-Control-Allow-Origin",
            origin,
        );
        res.setHeader("Vary", "Origin");
    }
    res.setHeader("Access-Control-Allow-Methods", "GET,POST,PATCH,PUT,DELETE,OPTIONS");
    res.setHeader(
        "Access-Control-Allow-Headers",
        req.headers["access-control-request-headers"] || "Authorization, Content-Type",
    );
    res.setHeader("Access-Control-Max-Age", "600");
}

function managementIpWhitelist() {
    try {
        return normalizeManagementIpWhitelist(
            serverconfig?.serverinfo?.management?.ipWhitelist ?? [],
        );
    } catch (error) {
        Logger.warn(`Invalid management IP whitelist: ${error.message}`);
        return ["127.0.0.1", "::1"];
    }
}

function parseBearerToken(req) {
    const authorization = String(req.headers.authorization ?? "");
    const match = authorization.match(/^Bearer\s+(.+)$/i);
    return match?.[1]?.trim() ?? "";
}

function requireManagementToken(req, expectedToken) {
    const suppliedToken = parseBearerToken(req);
    if (!safeTokenCompare(suppliedToken, expectedToken)) {
        throw httpError(
            401,
            "unauthorized",
            "A valid management token is required",
        );
    }
}

function decodePathSegments(pathname) {
    try {
        return pathname
            .split("/")
            .filter(Boolean)
            .map(segment => decodeURIComponent(segment));
    } catch {
        throw httpError(400, "invalid_path", "The request path is invalid");
    }
}

function requireObject(value, name = "body") {
    if (!value || typeof value !== "object" || Array.isArray(value)) {
        throw httpError(400, "invalid_body", `${name} must be an object`);
    }
    return value;
}

function normalizeRoleId(roleId) {
    const id = String(roleId ?? "").trim();
    if (!ROLE_ID_PATTERN.test(id)) {
        throw httpError(400, "invalid_role_id", "Invalid role id");
    }
    return id;
}

function normalizeMemberId(memberId) {
    const id = String(memberId ?? "").trim();
    if (!MEMBER_ID_PATTERN.test(id)) {
        throw httpError(400, "invalid_member_id", "Invalid member id");
    }
    return id;
}

function normalizeServerPathId(serverId) {
    try {
        return normalizeServerId(serverId);
    } catch {
        throw httpError(400, "invalid_server_id", "Invalid server id");
    }
}

function normalizeInteger(value, name, {
    min = Number.MIN_SAFE_INTEGER,
    max = Number.MAX_SAFE_INTEGER,
} = {}) {
    const number = Number(value);
    if (!Number.isInteger(number) || number < min || number > max) {
        throw httpError(400, "invalid_value", `${name} must be an integer`);
    }
    return number;
}

function normalizeBoolean(value, name) {
    if ([true, false, 1, 0, "1", "0"].includes(value)) {
        return value === true || value === 1 || value === "1";
    }
    throw httpError(400, "invalid_value", `${name} must be a boolean`);
}

function normalizeLimitedText(value, name, maxLength, {sanitize = true} = {}) {
    if (typeof value !== "string") {
        throw httpError(400, "invalid_value", `${name} must be a string`);
    }
    const text = sanitize ? stripHTML(value).trim() : value.trim();
    if (text.length > maxLength) {
        throw httpError(
            400,
            "invalid_value",
            `${name} must not be longer than ${maxLength} characters`,
        );
    }
    return text;
}

function normalizeServerSetting(key, value) {
    const setting = SERVER_SETTING_ALIASES[key] ?? key;
    if (!PATCHABLE_SERVER_SETTINGS.has(setting)) {
        throw httpError(400, "unknown_setting", `Unknown server setting: ${key}`);
    }

    if (NESTED_BOOLEAN_SETTINGS.has(setting)) {
        return [setting, normalizeBoolean(value, setting)];
    }
    if (NESTED_NUMBER_SETTINGS.has(setting)) {
        return [setting, normalizeInteger(value, setting, {min: 0})];
    }
    if (NESTED_JSON_SETTINGS.has(setting)) {
        if (setting === "instance.contact.owner") {
            if (!value || typeof value !== "object" || Array.isArray(value)) {
                throw httpError(400, "invalid_value", `${setting} must be an object`);
            }
        } else if (!Array.isArray(value)) {
            throw httpError(400, "invalid_value", `${setting} must be an array`);
        }
        return [setting, value];
    }
    if (setting === "moderation.bans.displayMessageNotice") {
        return [setting, sanitizeHTML(String(value ?? "")).slice(0, 500)];
    }
    if (setting === "discovery.defaultStatus") {
        const status = normalizeLimitedText(value, setting, 255).toLowerCase();
        if (!["verified", "pending", "blocked", "block"].includes(status)) {
            throw httpError(
                400,
                "invalid_value",
                "discovery.defaultStatus must be verified, pending or blocked",
            );
        }
        return [setting, status === "block" ? "blocked" : status];
    }
    if (setting.includes(".")) {
        return [setting, normalizeLimitedText(value, setting, 500, {
            sanitize: false,
        })];
    }
    if (setting === "port" || setting === "webPort") {
        return [setting, normalizeInteger(value, setting, {min: 1, max: 65535})];
    }
    if (setting === "setup") {
        return [setting, normalizeInteger(value, setting, {min: 0, max: 1})];
    }
    if (setting === "url") {
        let domain;
        try {
            domain = validateCaddyDomain(value);
        } catch {
            throw httpError(400, "invalid_domain", "Invalid server domain");
        }
        return [setting, domain || "localhost"];
    }
    if ([
        "maxUploadStorageMb",
        "messengerDefaultFileUploadLimitMB",
        "maxDmParticipants",
        "slots",
        "reserved",
        "maxLoginAttempts",
        "messageLoadLimit",
        "rateLimit",
        "dropInterval",
    ].includes(setting)) {
        return [setting, normalizeInteger(value, setting, {min: 0})];
    }
    if (setting === "pow_difficulty") {
        return [setting, normalizeInteger(value, setting, {min: 0, max: 12})];
    }
    if ([
        "registration_enabled",
        "reportsEnabled",
        "showMemberCountryCodes",
        "welcomeMessageEnabled",
    ].includes(setting)) {
        return [setting, normalizeBoolean(value, setting) ? 1 : 0];
    }
    if (setting === "uploadFileTypes") {
        if (!value || typeof value !== "object" || Array.isArray(value)) {
            throw httpError(400, "invalid_value", "uploadFileTypes must be an object");
        }
        return [setting, value];
    }
    if (setting === "slotsIpWhitelist") {
        if (!Array.isArray(value) || value.some(item => typeof item !== "string")) {
            throw httpError(400, "invalid_value", "slotsIpWhitelist must be a string array");
        }
        return [setting, value];
    }
    if (setting === "welcomeMessageText") {
        return [setting, sanitizeHTML(String(value ?? "")).slice(0, 20_000)];
    }
    if (setting === "about") {
        return [setting, sanitizeHTML(String(value ?? "")).slice(0, 100_000)];
    }
    if (setting === "name") {
        const name = normalizeLimitedText(value, setting, 120);
        if (!name) throw httpError(400, "invalid_value", "name must not be empty");
        return [setting, name];
    }
    if (["description", "homeTitle", "homeSubtitle"].includes(setting)) {
        return [setting, normalizeLimitedText(value, setting, 500)];
    }
    if (["icon", "banner_url"].includes(setting)) {
        return [setting, normalizeLimitedText(value, setting, 100_000)];
    }
    if (setting === "defaultChannel" || setting === "defaultTheme") {
        return [setting, normalizeLimitedText(value, setting, 500)];
    }
    if (setting === "inactiveMemberIgnoreTimeout") {
        return [setting, normalizeLimitedText(value, setting, 255)];
    }
    if (setting === "countryCode") {
        const countryCode = normalizeLimitedText(value, setting, 3).toUpperCase();
        return [setting, countryCode || null];
    }

    return [setting, String(value ?? "")];
}

function normalizeServerPatch(body, ignoredKeys = new Set()) {
    const patch = {};
    for (const [key, value] of Object.entries(requireObject(body))) {
        if (ignoredKeys.has(key)) continue;
        if (value === undefined) continue;
        const [setting, normalized] = normalizeServerSetting(key, value);
        patch[setting] = normalized;
    }
    if (Object.keys(patch).length === 0) {
        throw httpError(400, "empty_update", "No server settings were provided");
    }
    return patch;
}

function sanitizeServer(server, workerManager = null) {
    if (!server) return null;
    return {
        ...server,
        id: String(server.id),
        runtime: workerManager?.getStatus(server.id) ?? null,
    };
}

async function nextServerId() {
    const servers = await getServers();
    const ids = new Set(servers.map(server => String(server.id)));
    let maxNumeric = -1;
    for (const id of ids) {
        if (/^\d+$/.test(id)) maxNumeric = Math.max(maxNumeric, Number(id));
    }

    let candidate = maxNumeric + 1;
    while (ids.has(String(candidate))) candidate += 1;
    return String(candidate);
}

async function findFreeServerPort() {
    const servers = await getServers();
    const usedPorts = new Set(servers.map(server => Number(server.port)));
    for (let port = 2052; port <= 65535; port += 1) {
        if (!usedPorts.has(port)) return port;
    }
    throw httpError(409, "no_free_port", "No free server port is available");
}

async function assertServerPortAvailable(serverId, port) {
    const rows = await queryDatabase(
        "SELECT id FROM servers WHERE port = ? AND id <> ? LIMIT 1",
        [port, serverId],
    );
    if (rows.length > 0) {
        throw httpError(409, "port_in_use", `Port ${port} is already used by another server`);
    }
}

async function assertServerDomainAvailable(domain, serverId = null) {
    if (!domain || [
        "localhost",
        "127.0.0.1",
        "::1",
        "chat.example.com",
    ].includes(domain)) {
        return;
    }

    const rows = serverId === null
        ? await queryDatabase(
            "SELECT id FROM servers WHERE LOWER(url) = ? LIMIT 1",
            [domain],
        )
        : await queryDatabase(
            "SELECT id FROM servers WHERE LOWER(url) = ? AND id <> ? LIMIT 1",
            [domain, serverId],
        );
    if (rows.length > 0) {
        throw httpError(
            409,
            "domain_in_use",
            `Domain ${domain} is already used by server ${rows[0].id}`,
        );
    }
}

async function syncWorker(workerManager, serverId) {
    try {
        return await workerManager.reload(serverId);
    } catch (error) {
        workerManager.logger?.warn?.(`Could not reload worker for server ${serverId}`);
        workerManager.logger?.warn?.(error);
        return {running: true, reloaded: false, error: error?.message ?? String(error)};
    }
}

async function syncAllWorkers(workerManager) {
    return await workerManager.reloadAll({continueOnError: true});
}

async function handleServerCollection(ctx, req, res) {
    const workerManager = ctx.workerManager;
    if (req.method === "GET") {
        const servers = await getServers();
        sendJson(res, 200, servers.map(server => sanitizeServer(server, workerManager)));
        return;
    }

    if (req.method !== "POST") {
        throw httpError(405, "method_not_allowed", "Method not allowed");
    }

    const body = await readJsonBody(req, ctx.bodyLimit);
    const id = body.id === undefined
        ? await nextServerId()
        : normalizeServerPathId(body.id);
    if (await getServer(id)) {
        throw httpError(409, "server_exists", `Server ${id} already exists`);
    }

    const patch = normalizeServerPatch(body, new Set(["id", "start"]));
    const port = patch.port ?? await findFreeServerPort();
    await assertServerPortAvailable(id, port);
    if (patch.url !== undefined) {
        await assertServerDomainAvailable(patch.url);
    }
    patch.port = port;
    patch.webPort ??= port;
    patch.setup ??= 1;

    let server = await createServer(id, patch);
    await setServerSettings(id, patch);
    server = await getServer(id);
    let caddy = null;
    let worker = null;

    try {
        caddy = await ctx.caddyManager.syncServer(server);
    } catch (error) {
        throw httpError(
            503,
            "caddy_error",
            `Server ${id} was created, but Caddy could not be configured`,
            {server: sanitizeServer(server, workerManager), error: error?.message ?? String(error)},
        );
    }

    if (body.start !== false) {
        try {
            worker = await workerManager.start(server);
        } catch (error) {
            worker = {
                running: false,
                ready: false,
                error: error?.message ?? String(error),
            };
        }
    }

    server = await getServer(id);
    sendJson(res, 201, {
        server: sanitizeServer(server, workerManager),
        caddy,
        worker,
    });
}

async function handleServerItem(ctx, req, res, serverId) {
    const server = await getServer(serverId);
    if (!server) throw httpError(404, "server_not_found", "Server not found");

    if (req.method === "GET") {
        const settings = await getServerSettings(serverId);
        sendJson(res, 200, {
            ...sanitizeServer(server, ctx.workerManager),
            settings,
        });
        return;
    }

    if (req.method === "PATCH") {
        const patch = normalizeServerPatch(await readJsonBody(req, ctx.bodyLimit));
        if (patch.port !== undefined) {
            await assertServerPortAvailable(serverId, patch.port);
        }
        if (patch.webPort !== undefined && patch.port === undefined) {
            await assertServerPortAvailable(serverId, patch.webPort);
        }
        if (patch.url !== undefined) {
            await assertServerDomainAvailable(patch.url, serverId);
        }

        const requiresRestart = patch.port !== undefined || patch.webPort !== undefined;
        const requiresCaddyUpdate = patch.url !== undefined || patch.port !== undefined;
        await setServerSettings(serverId, patch);
        let updated = await getServer(serverId);

        let caddy = null;
        if (requiresCaddyUpdate) {
            try {
                caddy = await ctx.caddyManager.syncServer(updated);
            } catch (error) {
                if (patch.url !== undefined) {
                    await setServerSettingForServer(serverId, "url", server.url);
                }
                if (patch.port !== undefined) {
                    await setServerSettingForServer(serverId, "port", server.port);
                }
                throw httpError(
                    503,
                    "caddy_error",
                    "Caddy could not be updated; routing fields were restored",
                    error?.message ?? String(error),
                );
            }
        }

        const workerWasRunning = ctx.workerManager.getStatus(serverId).running;
        let worker;
        try {
            worker = requiresRestart
                ? workerWasRunning
                    ? await ctx.workerManager.restart(serverId)
                    : {running: false, restarted: false}
                : await syncWorker(ctx.workerManager, serverId);
        } catch (error) {
            worker = {
                running: false,
                error: error?.message ?? String(error),
            };
        }

        updated = await getServer(serverId);
        sendJson(res, 200, {
            server: sanitizeServer(updated, ctx.workerManager),
            caddy,
            worker,
        });
        return;
    }

    if (req.method === "DELETE") {
        await ctx.workerManager.stop(serverId);
        await ctx.caddyManager.removeServer(serverId);
        await deleteServerData(serverId);
        removeServerFiles(serverId);
        sendEmpty(res);
        return;
    }

    throw httpError(405, "method_not_allowed", "Method not allowed");
}

async function handleServerAction(ctx, req, res, serverId, action) {
    if (action === "status" && req.method !== "GET") {
        throw httpError(405, "method_not_allowed", "Method not allowed");
    }
    if (action !== "status" && req.method !== "POST") {
        throw httpError(405, "method_not_allowed", "Method not allowed");
    }

    const server = await getServer(serverId);
    if (!server) throw httpError(404, "server_not_found", "Server not found");

    if (action === "status") {
        sendJson(res, 200, {
            serverId,
            ...ctx.workerManager.getStatus(serverId),
        });
        return;
    }
    if (action === "start") {
        await ctx.caddyManager.syncServer(server);
        sendJson(res, 200, {
            serverId,
            ...(await ctx.workerManager.start(server)),
        });
        return;
    }
    if (action === "stop") {
        sendJson(res, 200, {
            serverId,
            ...(await ctx.workerManager.stop(serverId)),
        });
        return;
    }
    if (action === "restart") {
        await ctx.caddyManager.syncServer(server);
        sendJson(res, 200, {
            serverId,
            ...(await ctx.workerManager.restart(serverId)),
        });
        return;
    }

    throw httpError(404, "not_found", "Endpoint not found");
}

async function deleteServerData(serverId) {
    await queryDatabase(
        "DELETE FROM inbox WHERE type = 'dm' AND JSON_VALUE(data, '$.serverId') = ?",
        [serverId]
    );

    for (const table of SERVER_DELETE_TABLES) {
        await queryDatabase(`DELETE FROM ${table} WHERE serverId = ?`, [serverId]);
    }
    await queryDatabase("DELETE FROM servers WHERE id = ?", [serverId]);
}

function removeServerFiles(serverId) {
    const workspace = path.resolve(process.cwd());
    const targets = [
        path.resolve(workspace, "public", "uploads", serverId),
        path.resolve(workspace, "public", "emojis", serverId),
        path.resolve(workspace, "configs", "emojis", `${serverId}.json`),
    ];

    for (const target of targets) {
        if (!target.startsWith(`${workspace}${path.sep}`)) {
            throw new Error("Refusing to remove files outside the workspace");
        }
        fs.rmSync(target, {recursive: true, force: true});
    }
}

function sanitizeMember(row) {
    if (!row) return null;
    return {
        id: String(row.id),
        onboarding: Boolean(row.onboarding),
        loginName: row.loginName ?? null,
        name: row.name,
        country_code: row.country_code ?? null,
        status: row.status ?? "",
        aboutme: row.aboutme ?? "",
        icon: row.icon ?? "",
        banner: row.banner ?? "",
        card: row.card ?? "",
        joined: Number(row.joined ?? 0),
        isOnline: Boolean(row.isOnline),
        lastOnline: Number(row.lastOnline ?? 0),
        isBanned: Number(row.banUntil) > Date.now(),
        isMuted: Number(row.timeoutUntil) === -1 || Number(row.timeoutUntil) > Date.now(),
        timeoutUntil: row.timeoutUntil == null ? null : Number(row.timeoutUntil),
        type: row.type ?? null,
        isVerifiedKey: Boolean(row.isVerifiedKey),
        publicKey: row.publicKey ?? null,
    };
}

function roleInfo(role) {
    return {
        ...(role?.info ?? {}),
        id: String(role?.info?.id ?? ""),
    };
}

function rolesForMember(roles, memberId) {
    return Object.values(roles)
        .filter(role => role?.members?.map(String).includes(memberId))
        .map(roleInfo);
}

async function getMemberRow(memberId) {
    const rows = await queryDatabase("SELECT * FROM members WHERE id = ? LIMIT 1", [memberId]);
    return rows[0] ?? null;
}

async function memberBelongsToServer(serverId, memberId) {
    const rows = await queryDatabase(
        `SELECT 1
         FROM role_members
         WHERE serverId = ? AND memberId = ?
         LIMIT 1`,
        [serverId, memberId],
    );
    return rows.length > 0;
}

async function getServerMemberRows(serverId, {memberId = null, includeSystem = false} = {}) {
    const params = [serverId];
    if (memberId) params.push(memberId);

    return await queryDatabase(
        `SELECT DISTINCT m.*, b.until AS banUntil, t.until AS timeoutUntil
         FROM members m
         INNER JOIN role_members rm ON rm.memberId = m.id
         LEFT JOIN bans b ON b.serverId = rm.serverId AND b.memberId = m.id
         LEFT JOIN mutes t ON t.serverId = rm.serverId AND t.identifier = m.id
         WHERE rm.serverId = ?
           ${includeSystem ? "" : "AND m.id <> 'system'"}
           ${memberId ? "AND m.id = ?" : ""}
         ORDER BY m.joined ASC, m.name ASC`,
        params,
    );
}

async function listMembersForServer(serverId, {includeSystem = false} = {}) {
    const rows = await getServerMemberRows(serverId, {includeSystem});
    const roles = await getServerRoles(serverId);

    return rows.map(row => {
        const member = sanitizeMember(row);
        delete member.publicKey;
        member.roles = rolesForMember(roles, member.id);
        if (!member.roles.some(role => role.id === "0") && roles["0"]) {
            member.roles.unshift(roleInfo(roles["0"]));
        }
        return member;
    });
}

async function getMemberForServer(serverId, memberId) {
    const [row] = await getServerMemberRows(serverId, {memberId});

    if (!row) {
        throw httpError(404, "member_not_found", "Member not found on this server");
    }
    const roles = await getServerRoles(serverId);
    const member = sanitizeMember(row);
    member.roles = rolesForMember(roles, memberId);
    if (!member.roles.some(role => role.id === "0") && roles["0"]) {
        member.roles.unshift(roleInfo(roles["0"]));
    }
    member.accountScope = "global";
    return member;
}

function normalizeMemberPatch(body) {
    const patch = {};
    for (const [field, value] of Object.entries(requireObject(body))) {
        if (MEMBER_PROTECTED_FIELDS.has(field)) {
            throw httpError(
                400,
                "protected_field",
                `Member field ${field} cannot be changed through this endpoint`,
            );
        }
        if (!MEMBER_UPDATE_FIELDS.has(field)) {
            throw httpError(400, "unknown_field", `Unknown member field: ${field}`);
        }

        if (field === "onboarding") {
            patch[field] = normalizeBoolean(value, field) ? 1 : 0;
        } else {
            throw httpError(400, "unknown_field", `Unknown member field: ${field}`);
        }
    }
    if (Object.keys(patch).length === 0) {
        throw httpError(400, "empty_update", "No member fields were provided");
    }
    return patch;
}

async function updateMemberRow(memberId, patch) {
    const columns = Object.keys(patch);
    await queryDatabase(
        `UPDATE members
         SET ${columns.map(column => `${column} = ?`).join(", ")}
         WHERE id = ?`,
        [...columns.map(column => patch[column]), memberId],
    );
}

function localRoleId(serverId, databaseRoleId) {
    const prefix = `${serverId}:`;
    const id = String(databaseRoleId);
    return id.startsWith(prefix) ? id.slice(prefix.length) : id;
}

function databaseRoleId(serverId, roleId) {
    return `${serverId}:${roleId}`;
}

function decodePermissionValue(value) {
    if (typeof value !== "string") return value;
    try {
        return JSON.parse(value);
    } catch {
        return value;
    }
}

function isEnabledPermission(value) {
    return value === true
        || value === 1
        || value === "1"
        || value === "true";
}

async function getAdministratorRoleIds(serverId) {
    const rows = await queryDatabase(
        `SELECT roleId, permission_value
         FROM role_permissions
         WHERE serverId = ?
           AND permission_name = 'administrator'`,
        [serverId],
    );
    return rows
        .filter(row => isEnabledPermission(decodePermissionValue(row.permission_value)))
        .map(row => localRoleId(serverId, row.roleId));
}

async function getAdministratorMemberIds(serverId) {
    const roleIds = await getAdministratorRoleIds(serverId);
    if (roleIds.length === 0) return new Set();

    const rows = await queryDatabase(
        `SELECT DISTINCT memberId
         FROM role_members
         WHERE serverId = ?
           AND roleId IN (${roleIds.map(() => "?").join(", ")})`,
        [serverId, ...roleIds],
    );
    return new Set(rows.map(row => String(row.memberId)));
}

async function getRoleRow(serverId, roleId) {
    const rows = await queryDatabase(
        "SELECT * FROM roles WHERE serverId = ? AND id = ? LIMIT 1",
        [serverId, databaseRoleId(serverId, roleId)],
    );
    return rows[0] ?? null;
}

function sanitizeRole(role) {
    const {token = [], ...rest} = role;
    return {
        ...rest,
        info: {
            ...(rest.info ?? {}),
            id: String(rest.info?.id ?? ""),
        },
        tokenCount: token.length,
    };
}

async function listRoles(serverId) {
    const roles = await getServerRoles(serverId);
    return Object.values(roles).map(sanitizeRole);
}

async function getRole(serverId, roleId) {
    const roles = await getServerRoles(serverId);
    const role = roles[roleId];
    if (!role) throw httpError(404, "role_not_found", "Role not found");
    return sanitizeRole(role);
}

function validatePermissions(permissions) {
    if (!permissions || typeof permissions !== "object" || Array.isArray(permissions)) {
        throw httpError(400, "invalid_permissions", "permissions must be an object");
    }
    const normalized = {};
    for (const [name, value] of Object.entries(permissions)) {
        if (!PERMISSION_NAME_PATTERN.test(name)) {
            throw httpError(400, "invalid_permission", `Invalid permission name: ${name}`);
        }
        if (value === undefined) continue;
        normalized[name] = value;
    }
    return normalized;
}

async function replaceRolePermissions(serverId, roleId, permissions) {
    const normalized = validatePermissions(permissions);
    const roleDatabaseId = databaseRoleId(serverId, roleId);
    await queryDatabase(
        "DELETE FROM role_permissions WHERE serverId = ? AND roleId = ?",
        [serverId, roleDatabaseId],
    );
    for (const [permission, value] of Object.entries(normalized)) {
        await queryDatabase(
            `INSERT INTO role_permissions
                (serverId, roleId, permission_name, permission_value)
             VALUES (?, ?, ?, ?)`,
            [serverId, roleDatabaseId, permission, JSON.stringify(value)],
        );
    }
}

async function nextRoleId(serverId) {
    const rows = await queryDatabase(
        "SELECT id FROM roles WHERE serverId = ?",
        [serverId],
    );
    const ids = new Set(rows.map(row => localRoleId(serverId, row.id)));
    for (let attempt = 0; attempt < 1_000; attempt += 1) {
        const candidate = String(crypto.randomInt(1_000, 10_000));
        if (!ids.has(candidate)) return candidate;
    }
    throw httpError(409, "role_id_exhausted", "No free role id is available");
}

async function createRole(serverId, body) {
    requireObject(body);
    const roleId = body.id === undefined
        ? await nextRoleId(serverId)
        : normalizeRoleId(body.id);
    if (await getRoleRow(serverId, roleId)) {
        throw httpError(409, "role_exists", `Role ${roleId} already exists`);
    }

    const roleRows = await queryDatabase(
        "SELECT sortId FROM roles WHERE serverId = ? ORDER BY sortId DESC LIMIT 1",
        [serverId],
    );
    const sortId = body.sortId === undefined
        ? Number(roleRows[0]?.sortId ?? 0) + 1
        : normalizeInteger(body.sortId, "sortId");
    const name = body.name === undefined
        ? "New Role"
        : normalizeLimitedText(body.name, "name", 255);
    if (!name) throw httpError(400, "invalid_value", "Role name must not be empty");

    await queryDatabase(
        `INSERT INTO roles
            (id, serverId, name, color, background, backgroundClip, icon,
             deletable, sortId, displaySeperate, hasRole)
         VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?)`,
        [
            databaseRoleId(serverId, roleId),
            serverId,
            name,
            normalizeLimitedText(body.color ?? "#FFFFFF", "color", 100),
            body.background == null ? null : normalizeLimitedText(body.background, "background", 100),
            body.backgroundClip == null
                ? null
                : normalizeLimitedText(body.backgroundClip, "backgroundClip", 255),
            body.icon == null ? null : normalizeLimitedText(body.icon, "icon", 100_000),
            sortId,
            normalizeBoolean(body.displaySeperate ?? false, "displaySeperate") ? 1 : 0,
            normalizeBoolean(body.hasRole ?? 0, "hasRole") ? 1 : 0,
        ],
    );

    await replaceRolePermissions(
        serverId,
        roleId,
        body.permissions ?? {
            readMessages: 1,
            sendMessages: 1,
            uploadFiles: 1,
        },
    );
    return await getRole(serverId, roleId);
}

async function updateRole(serverId, roleId, body) {
    const row = await getRoleRow(serverId, roleId);
    if (!row) throw httpError(404, "role_not_found", "Role not found");
    requireObject(body);

    const updates = {};
    for (const [field, value] of Object.entries(body)) {
        if (field === "permissions") continue;
        if (!ROLE_UPDATE_FIELDS.has(field)) {
            throw httpError(400, "unknown_field", `Unknown role field: ${field}`);
        }

        if (field === "name") {
            const name = normalizeLimitedText(value, field, 255);
            if (!name) throw httpError(400, "invalid_value", "Role name must not be empty");
            updates[field] = name;
        } else if (["sortId", "displaySeperate", "hasRole"].includes(field)) {
            updates[field] = normalizeInteger(value, field, {min: 0});
        } else if (["color", "background", "backgroundClip"].includes(field)) {
            updates[field] = value === null
                ? null
                : normalizeLimitedText(value, field, field === "backgroundClip" ? 255 : 100);
        } else if (field === "icon") {
            updates[field] = value === null
                ? null
                : normalizeLimitedText(value, field, 100_000);
        }
    }

    let permissions = null;
    if (body.permissions !== undefined) {
        permissions = validatePermissions(body.permissions);
        if (roleId === "1111" && !isEnabledPermission(permissions.administrator)) {
            throw httpError(
                409,
                "administrator_permission_required",
                "The built-in Administrator role must keep the administrator permission",
            );
        }

        const currentAdministratorRoles = await getAdministratorRoleIds(serverId);
        if (currentAdministratorRoles.includes(roleId)
            && !isEnabledPermission(permissions.administrator)) {
            const currentAdministrators = await getAdministratorMemberIds(serverId);
            const otherAdministratorRoles = currentAdministratorRoles
                .filter(id => id !== roleId);
            let remainingAdministrators = new Set();
            if (otherAdministratorRoles.length > 0) {
                const rows = await queryDatabase(
                    `SELECT DISTINCT memberId
                     FROM role_members
                     WHERE serverId = ?
                       AND roleId IN (${otherAdministratorRoles.map(() => "?").join(", ")})`,
                    [serverId, ...otherAdministratorRoles],
                );
                remainingAdministrators = new Set(
                    rows.map(admin => String(admin.memberId)),
                );
            }
            if (currentAdministrators.size > 0 && remainingAdministrators.size === 0) {
                throw httpError(
                    409,
                    "last_administrator",
                    "At least one administrator must keep the administrator permission",
                );
            }
        }
    }

    if (Object.keys(updates).length > 0) {
        const columns = Object.keys(updates);
        await queryDatabase(
            `UPDATE roles
             SET ${columns.map(column => `${column} = ?`).join(", ")}
             WHERE serverId = ? AND id = ?`,
            [...columns.map(column => updates[column]), serverId, row.id],
        );
    }

    if (permissions !== null) {
        await replaceRolePermissions(serverId, roleId, permissions);
    }

    return await getRole(serverId, roleId);
}

async function deleteRole(serverId, roleId) {
    const row = await getRoleRow(serverId, roleId);
    if (!row) throw httpError(404, "role_not_found", "Role not found");
    if (Number(row.deletable) === 0 || ["0", "1", "1111"].includes(roleId)) {
        throw httpError(409, "role_protected", "This role cannot be deleted");
    }

    const administratorRoles = await getAdministratorRoleIds(serverId);
    if (administratorRoles.includes(roleId)) {
        throw httpError(
            409,
            "administrator_role_protected",
            "Roles with the administrator permission cannot be deleted",
        );
    }

    await queryDatabase(
        "DELETE FROM role_permissions WHERE serverId = ? AND roleId = ?",
        [serverId, row.id],
    );
    await queryDatabase(
        "DELETE FROM role_members WHERE serverId = ? AND roleId = ?",
        [serverId, roleId],
    );
    await queryDatabase(
        "DELETE FROM role_tokens WHERE serverId = ? AND roleId = ?",
        [serverId, roleId],
    );
    await queryDatabase(
        "DELETE FROM group_permissions WHERE serverId = ? AND roleId = ?",
        [serverId, roleId],
    );
    await queryDatabase(
        "DELETE FROM channel_permissions WHERE serverId = ? AND roleId = ?",
        [serverId, roleId],
    );
    await queryDatabase(
        "DELETE FROM roles WHERE serverId = ? AND id = ?",
        [serverId, row.id],
    );
}

async function validateMemberIds(memberIds) {
    if (!Array.isArray(memberIds)) {
        throw httpError(400, "invalid_members", "memberIds must be an array");
    }
    const ids = [...new Set(memberIds.map(normalizeMemberId))];
    if (ids.length === 0) return ids;

    const rows = await queryDatabase(
        `SELECT id FROM members
         WHERE id IN (${ids.map(() => "?").join(", ")})`,
        ids,
    );
    const known = new Set(rows.map(row => String(row.id)));
    const missing = ids.filter(id => !known.has(id));
    if (missing.length > 0) {
        throw httpError(404, "member_not_found", "One or more members were not found", missing);
    }
    return ids;
}

async function validateRoleIds(serverId, roleIds) {
    if (!Array.isArray(roleIds)) {
        throw httpError(400, "invalid_roles", "roleIds must be an array");
    }
    const ids = [...new Set(roleIds.map(normalizeRoleId))];
    for (const roleId of ids) {
        if (!(await getRoleRow(serverId, roleId))) {
            throw httpError(404, "role_not_found", `Role ${roleId} not found`);
        }
    }
    return ids;
}

async function replaceRoleMembers(serverId, roleId, memberIds) {
    const role = await getRoleRow(serverId, roleId);
    if (!role) throw httpError(404, "role_not_found", "Role not found");
    if (roleId === "0") {
        throw httpError(
            409,
            "default_role_protected",
            "The default Member role is assigned automatically",
        );
    }

    const ids = await validateMemberIds(memberIds);
    const administratorRoles = await getAdministratorRoleIds(serverId);
    if (administratorRoles.includes(roleId)) {
        const currentAdministrators = await getAdministratorMemberIds(serverId);
        const nextAdministrators = new Set(currentAdministrators);
        const currentRoleMembers = await queryDatabase(
            "SELECT memberId FROM role_members WHERE serverId = ? AND roleId = ?",
            [serverId, roleId],
        );
        for (const row of currentRoleMembers) {
            nextAdministrators.delete(String(row.memberId));
        }
        for (const memberId of ids) nextAdministrators.add(memberId);
        if (nextAdministrators.size === 0) {
            throw httpError(
                409,
                "last_administrator",
                "At least one administrator must remain assigned",
            );
        }
    }

    await queryDatabase(
        "DELETE FROM role_members WHERE serverId = ? AND roleId = ?",
        [serverId, roleId],
    );
    for (const memberId of ids) {
        await queryDatabase(
            `INSERT INTO role_members (serverId, roleId, memberId)
             VALUES (?, ?, ?)`,
            [serverId, roleId, memberId],
        );
    }
}

async function getMemberRoleIds(serverId, memberId) {
    const rows = await queryDatabase(
        "SELECT roleId FROM role_members WHERE serverId = ? AND memberId = ?",
        [serverId, memberId],
    );
    return rows.map(row => String(row.roleId));
}

async function replaceMemberRoles(serverId, memberId, roleIds) {
    if (!(await getMemberRow(memberId))) {
        throw httpError(404, "member_not_found", "Member not found");
    }
    const ids = [...new Set([...(await validateRoleIds(serverId, roleIds)), "0"])];
    const administratorRoles = await getAdministratorRoleIds(serverId);
    const currentAdministrators = await getAdministratorMemberIds(serverId);

    if (currentAdministrators.has(memberId)
        && !ids.some(roleId => administratorRoles.includes(roleId))) {
        const remaining = new Set(currentAdministrators);
        remaining.delete(memberId);
        if (remaining.size === 0) {
            throw httpError(
                409,
                "last_administrator",
                "At least one administrator must remain assigned",
            );
        }
    }

    await queryDatabase(
        "DELETE FROM role_members WHERE serverId = ? AND memberId = ?",
        [serverId, memberId],
    );
    for (const roleId of ids) {
        await queryDatabase(
            `INSERT INTO role_members (serverId, roleId, memberId)
             VALUES (?, ?, ?)`,
            [serverId, roleId, memberId],
        );
    }
}

async function addMemberRole(serverId, memberId, roleId) {
    if (roleId === "0") {
        throw httpError(409, "role_already_assigned", "The Member role is assigned automatically");
    }
    const roles = await getMemberRoleIds(serverId, memberId);
    if (roles.includes(roleId)) {
        throw httpError(409, "role_already_assigned", "Role is already assigned");
    }
    await replaceMemberRoles(serverId, memberId, [...roles, roleId]);
}

async function removeMemberRole(serverId, memberId, roleId) {
    if (roleId === "0") {
        throw httpError(409, "default_role_protected", "The Member role cannot be removed");
    }
    const roles = await getMemberRoleIds(serverId, memberId);
    if (!roles.includes(roleId)) {
        throw httpError(404, "role_not_assigned", "Role is not assigned to this member");
    }
    await replaceMemberRoles(
        serverId,
        memberId,
        roles.filter(id => id !== roleId),
    );
}

async function assertMemberCanBeDeleted(memberId) {
    const servers = await getServers();
    for (const server of servers) {
        const administrators = await getAdministratorMemberIds(server.id);
        if (administrators.has(memberId) && administrators.size <= 1) {
            throw httpError(
                409,
                "last_administrator",
                `Member is the last administrator of server ${server.id}`,
            );
        }
    }
}

async function deleteMember(memberId) {
    if (!(await getMemberRow(memberId))) {
        throw httpError(404, "member_not_found", "Member not found");
    }
    await assertMemberCanBeDeleted(memberId);

    await queryDatabase("DELETE FROM role_members WHERE memberId = ?", [memberId]);
    await queryDatabase("DELETE FROM dm_room_participants WHERE memberId = ?", [memberId]);
    await queryDatabase("DELETE FROM inbox WHERE type = 'dm' AND targetId = ?", [memberId]);
    await queryDatabase("DELETE FROM bans WHERE memberId = ?", [memberId]);
    await queryDatabase("DELETE FROM mutes WHERE identifier = ?", [memberId]);
    await queryDatabase("DELETE FROM members WHERE id = ?", [memberId]);
}

async function handleMembers(ctx, req, res, serverId, memberId = null) {
    if (!(await getServer(serverId))) {
        throw httpError(404, "server_not_found", "Server not found");
    }

    if (!memberId) {
        if (req.method !== "GET") {
            throw httpError(405, "method_not_allowed", "Method not allowed");
        }
        const url = new URL(req.url, "http://localhost");
        const members = await listMembersForServer(serverId, {
            includeSystem: url.searchParams.get("includeSystem") === "true",
        });
        sendJson(res, 200, members);
        return;
    }

    if (req.method === "GET") {
        sendJson(res, 200, await getMemberForServer(serverId, memberId));
        return;
    }

    if (req.method === "PATCH") {
        const patch = normalizeMemberPatch(await readJsonBody(req, ctx.bodyLimit));
        await updateMemberRow(memberId, patch);
        const workerSync = await syncAllWorkers(ctx.workerManager);
        sendJson(res, 200, {
            member: await getMemberForServer(serverId, memberId),
            workerSync,
        });
        return;
    }

    throw httpError(405, "method_not_allowed", "Method not allowed");
}

async function handleMemberModeration(ctx, req, res, serverId, memberId, action) {
    const remove = req.method === "DELETE" && action !== "kick";
    if (req.method !== "POST" && !remove) {
        throw httpError(405, "method_not_allowed", "Method not allowed");
    }

    const [row] = await getServerMemberRows(serverId, {memberId});
    if (!row) {
        throw httpError(404, "member_not_found", "Member not found on this server");
    }

    const member = new DCTS.Members.Builder(row, serverId);
    const body = await readJsonBody(req, ctx.bodyLimit);
    const reason = normalizeLimitedText(body.reason ?? "", "reason", 500);

    if (action === "ban") {
        if (remove) await member.unban();
        else await member.ban({reason});
    }

    if (action === "timeout") {
        if (remove) {
            await member.unmute();
        } else {
            const minutes = body.minutes;
            if (!Number.isInteger(minutes) || minutes < 1 || minutes > 10080) {
                throw httpError(400, "invalid_value", "Timeout duration must be between 1 and 10080 whole minutes");
            }

            await member.mute({duration: `${minutes} minutes`, reason});
        }
    }

    let worker;

    try {
        worker = await ctx.workerManager.request(serverId, {
            type: "moderate-member",
            action: remove ? `un${action}` : action,
            memberId,
            reason,
        });
    } catch (error) {
        if (action === "kick") throw error;
        worker = {error: error.message};
    }

    if (action === "kick" && !worker?.connections) {
        throw httpError(409, "member_offline", "This member is not connected to this server.");
    }

    sendJson(res, 200, {memberId, worker});
}

async function handleMemberPublicKey(ctx, req, res, serverId, memberId) {
    if (req.method !== "DELETE") {
        throw httpError(405, "method_not_allowed", "Method not allowed");
    }
    if (!(await getServer(serverId))) {
        throw httpError(404, "server_not_found", "Server not found");
    }
    if (!(await getMemberRow(memberId))
        || !(await memberBelongsToServer(serverId, memberId))) {
        throw httpError(404, "member_not_found", "Member not found on this server");
    }

    await queryDatabase(
        `UPDATE members
         SET publicKey = NULL, homeServer = NULL, isVerifiedKey = 0
         WHERE id = ?`,
        [memberId],
    );
    const workerSync = await syncAllWorkers(ctx.workerManager);
    sendJson(res, 200, {
        member: await getMemberForServer(serverId, memberId),
        workerSync,
    });
}

async function handleMemberRoles(ctx, req, res, serverId, memberId, roleId = null) {
    if (!(await getServer(serverId))) {
        throw httpError(404, "server_not_found", "Server not found");
    }
    if (!(await getMemberRow(memberId))
        || !(await memberBelongsToServer(serverId, memberId))) {
        throw httpError(404, "member_not_found", "Member not found on this server");
    }

    if (!roleId && req.method === "GET") {
        const roles = await getServerRoles(serverId);
        const assignedRoles = await getMemberRoleIds(serverId, memberId);
        const result = assignedRoles
            .map(id => roleInfo(roles[id]))
            .filter(role => role.id);
        if (!result.some(role => role.id === "0") && roles["0"]) {
            result.unshift(roleInfo(roles["0"]));
        }
        sendJson(res, 200, result);
        return;
    }

    if (!roleId && req.method === "PUT") {
        const body = await readJsonBody(req, ctx.bodyLimit);
        if (!Array.isArray(body.roleIds)) {
            throw httpError(400, "invalid_roles", "roleIds must be an array");
        }
        await replaceMemberRoles(serverId, memberId, body.roleIds);
        const worker = await syncWorker(ctx.workerManager, serverId);
        const roles = await getServerRoles(serverId);
        const assignedRoles = await getMemberRoleIds(serverId, memberId);
        const roleResult = assignedRoles
            .map(id => roleInfo(roles[id]))
            .filter(role => role.id);
        if (!roleResult.some(role => role.id === "0") && roles["0"]) {
            roleResult.unshift(roleInfo(roles["0"]));
        }
        sendJson(res, 200, {
            roles: roleResult,
            worker,
        });
        return;
    }

    if (roleId && req.method === "POST") {
        await addMemberRole(serverId, memberId, roleId);
        const worker = await syncWorker(ctx.workerManager, serverId);
        sendJson(res, 200, {
            memberId,
            roleId,
            worker,
        });
        return;
    }

    if (roleId && req.method === "DELETE") {
        await removeMemberRole(serverId, memberId, roleId);
        const worker = await syncWorker(ctx.workerManager, serverId);
        sendJson(res, 200, {
            memberId,
            roleId,
            worker,
        });
        return;
    }

    throw httpError(405, "method_not_allowed", "Method not allowed");
}

async function handleRoles(ctx, req, res, serverId, roleId = null, subresource = null) {
    if (!(await getServer(serverId))) {
        throw httpError(404, "server_not_found", "Server not found");
    }

    if (!roleId) {
        if (req.method === "GET") {
            sendJson(res, 200, await listRoles(serverId));
            return;
        }
        if (req.method === "POST") {
            const role = await createRole(
                serverId,
                await readJsonBody(req, ctx.bodyLimit),
            );
            const worker = await syncWorker(ctx.workerManager, serverId);
            sendJson(res, 201, {role, worker});
            return;
        }
        throw httpError(405, "method_not_allowed", "Method not allowed");
    }

    if (!subresource) {
        if (req.method === "GET") {
            sendJson(res, 200, await getRole(serverId, roleId));
            return;
        }
        if (req.method === "PATCH") {
            const role = await updateRole(
                serverId,
                roleId,
                await readJsonBody(req, ctx.bodyLimit),
            );
            const worker = await syncWorker(ctx.workerManager, serverId);
            sendJson(res, 200, {role, worker});
            return;
        }
        if (req.method === "DELETE") {
            await deleteRole(serverId, roleId);
            const worker = await syncWorker(ctx.workerManager, serverId);
            sendJson(res, 200, {deleted: true, roleId, worker});
            return;
        }
        throw httpError(405, "method_not_allowed", "Method not allowed");
    }

    if (subresource !== "members") {
        throw httpError(404, "not_found", "Endpoint not found");
    }

    if (req.method === "GET") {
        const roles = await getServerRoles(serverId);
        const role = roles[roleId];
        if (!role) throw httpError(404, "role_not_found", "Role not found");
        const ids = role.members.map(String);
        if (ids.length === 0) {
            sendJson(res, 200, []);
            return;
        }
        const rows = await queryDatabase(
            `SELECT * FROM members
             WHERE id IN (${ids.map(() => "?").join(", ")})
             ORDER BY joined ASC, name ASC`,
            ids,
        );
        sendJson(res, 200, rows.map(sanitizeMember));
        return;
    }

    if (req.method === "PUT") {
        const body = await readJsonBody(req, ctx.bodyLimit);
        if (!Array.isArray(body.memberIds)) {
            throw httpError(400, "invalid_members", "memberIds must be an array");
        }
        await replaceRoleMembers(serverId, roleId, body.memberIds);
        const worker = await syncWorker(ctx.workerManager, serverId);
        sendJson(res, 200, {
            roleId,
            members: await validateMemberIds(body.memberIds),
            worker,
        });
        return;
    }

    throw httpError(405, "method_not_allowed", "Method not allowed");
}

async function handleCaddy(ctx, req, res, serverId = null, reload = false) {
    if (reload) {
        if (req.method !== "POST") {
            throw httpError(405, "method_not_allowed", "Method not allowed");
        }
        sendJson(res, 200, await ctx.caddyManager.reload());
        return;
    }

    const server = await getServer(serverId);
    if (!server) throw httpError(404, "server_not_found", "Server not found");

    if (req.method === "GET") {
        sendJson(res, 200, {
            enabled: ctx.caddyManager.enabled,
            available: ctx.caddyManager.available,
            configId: ctx.caddyManager.getServerConfigId(serverId),
            domain: server.url,
            target: `127.0.0.1:${server.port}`,
            config: await ctx.caddyManager.getServerRoute(serverId),
        });
        return;
    }

    if (req.method === "PUT") {
        const body = await readJsonBody(req, ctx.bodyLimit);
        let domain;
        try {
            domain = validateCaddyDomain(body.domain ?? body.url) || "localhost";
        } catch {
            throw httpError(400, "invalid_domain", "Invalid Caddy domain");
        }
        await assertServerDomainAvailable(domain, serverId);

        const caddy = await ctx.caddyManager.syncServer({...server, url: domain});
        await setServerSettingForServer(serverId, "url", domain);
        const worker = await syncWorker(ctx.workerManager, serverId);
        sendJson(res, 200, {
            domain,
            caddy,
            worker,
        });
        return;
    }

    if (req.method === "DELETE") {
        const caddy = await ctx.caddyManager.syncServer({...server, url: "localhost"});
        await setServerSettingForServer(serverId, "url", "localhost");
        const worker = await syncWorker(ctx.workerManager, serverId);
        sendJson(res, 200, {
            domain: "localhost",
            caddy,
            worker,
        });
        return;
    }

    throw httpError(405, "method_not_allowed", "Method not allowed");
}

async function handleManagementSettings(ctx, req, res) {
    if (req.method === "GET") {
        sendJson(res, 200, {
            loopbackOnly: true,
            ipWhitelist: managementIpWhitelist(),
            livekitUrl: serverconfig?.serverinfo?.livekit?.url ?? null,
        });
        return;
    }

    if (req.method !== "PATCH") {
        throw httpError(405, "method_not_allowed", "Method not allowed");
    }

    const body = await readJsonBody(req, ctx.bodyLimit);
    if (body.ipWhitelist !== undefined && !Array.isArray(body.ipWhitelist)) {
        throw httpError(400, "invalid_value", "ipWhitelist must be an array");
    }

    let ipWhitelist;
    if (body.ipWhitelist !== undefined) {
        try {
            ipWhitelist = normalizeManagementIpWhitelist(body.ipWhitelist);
        } catch (error) {
            throw httpError(400, "invalid_value", error.message);
        }
    }

    let livekitUrl;
    if (body.livekitUrl !== undefined) {
        const raw = String(body.livekitUrl ?? "").trim();
        const domainPattern = /^(?=.{1,253}$)([a-zA-Z0-9]([a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?\.)+[a-zA-Z]{2,63}$/;
        const match = raw.match(/^(.+?)(:\d{1,5})?$/);
        const domain = match?.[1] ?? "";
        if (!domainPattern.test(domain)) {
            throw httpError(400, "invalid_value", "livekitUrl must be a domain with an optional port");
        }
        livekitUrl = `${domain}${match?.[2] ?? ""}`;
    }

    serverconfig.serverinfo ??= {};
    if (ipWhitelist) {
        serverconfig.serverinfo.management ??= {};
        serverconfig.serverinfo.management.ipWhitelist = ipWhitelist;
    }
    if (livekitUrl) {
        serverconfig.serverinfo.livekit ??= {};
        serverconfig.serverinfo.livekit.url = livekitUrl;
    }
    await saveConfig(serverconfig);
    const workerSync = await syncAllWorkers(ctx.workerManager);

    sendJson(res, 200, {
        loopbackOnly: true,
        ipWhitelist: ipWhitelist ?? managementIpWhitelist(),
        livekitUrl: serverconfig.serverinfo.livekit?.url ?? null,
        workerSync,
    });
}

async function routeRequest(ctx, req, res) {
    const url = new URL(req.url, "http://localhost");
    const segments = decodePathSegments(url.pathname);

    if (req.method === "OPTIONS") {
        sendEmpty(res);
        return;
    }

    if (segments[0] !== "api") {
        throw httpError(404, "not_found", "Endpoint not found");
    }

    if (req.method === "GET" && segments.length === 2 && segments[1] === "health") {
        sendJson(res, 200, {
            status: "ok",
            service: "dcts-management",
            authentication: "bearer",
        });
        return;
    }

    requireManagementToken(req, ctx.token);

    if (req.method === "GET" && segments[1] === "permissions" && segments.length === 2) {
        sendJson(res, 200, permList);
        return;
    }

    if (segments[1] === "management" && segments.length === 2) {
        await handleManagementSettings(ctx, req, res);
        return;
    }

    if (req.method === "GET" && segments.length === 2 && segments[1] === "session") {
        sendJson(res, 200, {
            authenticated: true,
            permissions: ["management"],
        });
        return;
    }

    if (segments[1] === "caddy" && segments[2] === "reload" && segments.length === 3) {
        await handleCaddy(ctx, req, res, null, true);
        return;
    }

    if (segments[1] === "members" && segments.length === 3) {
        const memberId = normalizeMemberId(segments[2]);
        if (req.method !== "DELETE") {
            throw httpError(405, "method_not_allowed", "Method not allowed");
        }
        await deleteMember(memberId);
        const workerSync = await syncAllWorkers(ctx.workerManager);
        sendJson(res, 200, {deleted: true, memberId, workerSync});
        return;
    }

    if (segments[1] !== "servers") {
        throw httpError(404, "not_found", "Endpoint not found");
    }

    if (segments.length === 2) {
        await handleServerCollection(ctx, req, res);
        return;
    }

    const serverId = normalizeServerPathId(segments[2]);
    if (segments.length === 3) {
        await handleServerItem(ctx, req, res, serverId);
        return;
    }

    const resource = segments[3];
    if (["start", "stop", "restart", "status"].includes(resource) && segments.length === 4) {
        await handleServerAction(ctx, req, res, serverId, resource);
        return;
    }

    if (resource === "caddy" && segments.length === 4) {
        await handleCaddy(ctx, req, res, serverId);
        return;
    }

    if (resource === "members") {
        const memberId = segments[4] ? normalizeMemberId(segments[4]) : null;
        if (memberId && segments.length === 6 && ["ban", "kick", "timeout"].includes(segments[5])) {
            await handleMemberModeration(ctx, req, res, serverId, memberId, segments[5]);
            return;
        }

        if (segments[5] === "public-key") {
            if (segments.length !== 6 || !memberId) {
                throw httpError(404, "not_found", "Endpoint not found");
            }
            await handleMemberPublicKey(ctx, req, res, serverId, memberId);
            return;
        }
        if (segments[5] === "roles") {
            const roleId = segments[6] ? normalizeRoleId(segments[6]) : null;
            if (segments.length > 7) throw httpError(404, "not_found", "Endpoint not found");
            await handleMemberRoles(ctx, req, res, serverId, memberId, roleId);
            return;
        }
        if (segments.length > 5) throw httpError(404, "not_found", "Endpoint not found");
        await handleMembers(ctx, req, res, serverId, memberId);
        return;
    }

    if (resource === "roles") {
        const roleId = segments[4] ? normalizeRoleId(segments[4]) : null;
        const subresource = segments[5] ?? null;
        if (segments.length > 6) throw httpError(404, "not_found", "Endpoint not found");
        await handleRoles(ctx, req, res, serverId, roleId, subresource);
        return;
    }

    throw httpError(404, "not_found", "Endpoint not found");
}

export function createManagementToken() {
    return crypto.randomBytes(32).toString("base64url");
}

export async function startManagementApi({
    workerManager,
    caddyManager,
    token = createManagementToken(),
    host = DEFAULT_HOST,
    port = 0,
    logger = Logger,
    bodyLimit = DEFAULT_BODY_LIMIT,
    logCredentials = true,
    getIpWhitelist = managementIpWhitelist,
} = {}) {
    if (!workerManager) throw new Error("Management API requires a WorkerManager");
    if (!caddyManager) throw new Error("Management API requires a CaddyManager");
    if (typeof token !== "string" || token.length < 24) {
        throw new Error("Management token must contain at least 24 characters");
    }
    if (!["127.0.0.1", "::1", "localhost"].includes(host)) {
        throw new Error(
            "The management API can only listen on localhost",
        );
    }

    const ctx = {
        workerManager,
        caddyManager,
        token,
        logger,
        bodyLimit,
    };

    const server = http.createServer(async (req, res) => {
        applyCorsHeaders(req, res);
        try {
            const clientIp = getManagementClientIp(req);
            if (!isManagementIpAllowed(clientIp, getIpWhitelist())) {
                sendJson(res, 403, {
                    error: {
                        code: "management_ip_denied",
                        message: "This IP address is not allowed to use the management API",
                    },
                });
                return;
            }

            await routeRequest(ctx, req, res);
        } catch (error) {
            const status = error instanceof ManagementHttpError
                ? error.status
                : 500;
            const code = error instanceof ManagementHttpError
                ? error.code
                : "internal_error";
            const message = status === 500
                ? "Internal management API error"
                : error.message;

            if (status >= 500) {
                logger.error("Management API error");
                logger.error(error);
            }

            sendJson(res, status, {
                error: {
                    code,
                    message,
                    ...(error?.details !== undefined ? {details: error.details} : {}),
                },
            }, status === 401 ? {"WWW-Authenticate": "Bearer"} : {});
        }
    });
    server.requestTimeout = 30_000;
    server.headersTimeout = 10_000;

    await new Promise((resolve, reject) => {
        const onError = error => {
            server.off("listening", onListening);
            reject(error);
        };
        const onListening = () => {
            server.off("error", onError);
            resolve();
        };
        server.once("error", onError);
        server.once("listening", onListening);
        server.listen(port, host);
    });

    const address = server.address();
    const actualPort = typeof address === "object" && address
        ? address.port
        : port;
    const displayHost = host.includes(":") ? `[${host}]` : host;
    const url = `http://${displayHost}:${actualPort}`;

    if (logCredentials) {
        logger.info(`Management API session token: ${Logger.sensitive(token)}`);
        logger.info("The management token changes every time DCTS starts.");
    }

    return {
        server,
        host,
        port: actualPort,
        token,
        url,
        async close() {
            if (!server.listening) return;
            await new Promise((resolve, reject) => {
                server.close(error => error ? reject(error) : resolve());
                server.closeAllConnections?.();
            });
        },
    };
}
