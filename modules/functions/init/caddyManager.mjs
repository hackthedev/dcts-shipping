import fs from "node:fs";
import {execFile} from "node:child_process";
import {promisify} from "node:util";
import CaddySdk from "@hackthedev/caddy-sdk";
import Logger from "@hackthedev/terminal-logger";
import {normalizeServerId} from "../servers.mjs";

const execFileAsync = promisify(execFile);
const DEFAULT_CADDY_FILE = "/etc/caddy/Caddyfile";
const DOMAIN_PATTERN = /^(?=.{1,253}$)(?:\*\.)?(?:[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?\.)+[a-zA-Z]{2,63}$/;
const IGNORED_DOMAINS = new Set([
    "",
    "localhost",
    "127.0.0.1",
    "::1",
    "chat.example.com",
]);

export function validateCaddyDomain(value) {
    const raw = String(value ?? "").trim().toLowerCase();
    if (IGNORED_DOMAINS.has(raw)) return raw;
    const domain = raw.replace(/:\d+$/, "");
    if (IGNORED_DOMAINS.has(domain)) return domain;
    if (raw.includes("://") || /[\s/{}]/.test(raw)) {
        throw new Error("Invalid Caddy domain");
    }
    if (!DOMAIN_PATTERN.test(domain)) {
        throw new Error("Invalid Caddy domain");
    }
    return domain;
}

function routeHeaders() {
    return `
    header {
        Strict-Transport-Security "max-age=31536000; includeSubDomains; preload"
        X-Content-Type-Options "nosniff"
        X-Frame-Options "DENY"
        Referrer-Policy "strict-origin-when-cross-origin"
        -Server
    }`;
}

function renderServerRoute(domain, port) {
    return `${domain} {
    reverse_proxy 127.0.0.1:${Number(port)}
${routeHeaders()}
}`;
}

function renderLiveKitRoute(domain) {
    return `${domain} {
    reverse_proxy localhost:7880 {
        transport http {
            versions 1.1
        }
    }
${routeHeaders()}
}`;
}

export class CaddyManager extends CaddySdk {
    constructor({
        enabled = true,
        projectId = "dcts",
        caddyfilePath = DEFAULT_CADDY_FILE,
        logger = Logger,
    } = {}) {
        super(projectId, caddyfilePath);
        this.enabled = enabled !== false;
        this.caddyfilePath = this.path;
        this.logger = logger;
        this.available = false;
    }

    getServerConfigId(serverId) {
        return `server-${normalizeServerId(serverId)}`;
    }

    async initialize(servers, globalConfig) {
        if (!this.enabled) {
            return {enabled: false, available: false, configuredServers: 0};
        }
        if (!fs.existsSync(this.caddyfilePath)) {
            this.logger.warn(`Caddyfile not found at ${this.caddyfilePath}; Caddy management disabled`);
            return {enabled: true, available: false, configuredServers: 0};
        }

        this.available = true;

        // DCTS owns the whole Caddyfile now. Reset it first so legacy
        // listeners (like the old global :80 route) and any manual leftovers
        // disappear before the current routes are written again.
        await this.resetConfig();
        this.logger.info("Caddyfile reset; DCTS now manages all Caddy routes");

        await this.#syncLiveKit(globalConfig, false);
        let configuredServers = 0;
        for (const server of servers) {
            try {
                if (await this.#writeServerRoute(server)) configuredServers += 1;
            } catch (error) {
                this.logger.error(`Could not configure Caddy for server ${server.id}`);
                this.logger.error(error);
            }
        }
        await this.reload();
        return {
            enabled: true,
            available: true,
            configuredServers,
        };
    }

    async syncServer(server, {reload = true} = {}) {
        if (!this.enabled) {
            return {enabled: false, available: false, configured: false};
        }
        if (!this.available) {
            return {enabled: true, available: false, configured: false};
        }

        const configured = await this.#writeServerRoute(server);
        if (reload) await this.reload();
        return {
            enabled: true,
            available: true,
            configured,
            configId: this.getServerConfigId(server.id),
        };
    }

    async removeServer(serverId, {reload = true} = {}) {
        if (!this.enabled) {
            return {enabled: false, available: false, removed: false};
        }
        if (!this.available) {
            return {enabled: true, available: false, removed: false};
        }

        const removed = await this.removeConfig(
            this.getServerConfigId(serverId),
        );
        if (reload) await this.reload();
        return {enabled: true, available: true, removed};
    }

    async getServerRoute(serverId) {
        if (!this.enabled || !this.available) {
            return null;
        }
        return await this.getConfig(this.getServerConfigId(serverId));
    }

    async reload() {
        if (!this.enabled) return {enabled: false, reloaded: false};
        if (!this.available) {
            return {enabled: true, available: false, reloaded: false};
        }

        await execFileAsync("caddy", [
            "reload",
            `--config=${this.caddyfilePath}`,
        ]);
        return {enabled: true, reloaded: true};
    }

    async #writeServerRoute(server) {
        const configId = this.getServerConfigId(server.id);
        const domain = validateCaddyDomain(server.url);
        if (IGNORED_DOMAINS.has(domain)) {
            await this.removeConfig(configId);
            return false;
        }

        await this.setConfig(
            configId,
            renderServerRoute(domain, server.port),
        );
        return true;
    }

    async #syncLiveKit(globalConfig, reload) {
        const liveKitUrl = globalConfig?.serverinfo?.livekit?.url;
        const domain = validateCaddyDomain(liveKitUrl);
        if (IGNORED_DOMAINS.has(domain)) {
            await this.removeConfig("livekit");
            return false;
        }

        await this.setConfig("livekit", renderLiveKitRoute(domain));
        if (reload) await this.reload();
        return true;
    }
}
