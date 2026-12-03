import Logger from "@hackthedev/terminal-logger";

const GATEWAY_VERSION = 10;
const INTENT_GUILDS = 1 << 0;
const INTENT_GUILD_MESSAGES = 1 << 9;
const INTENT_DIRECT_MESSAGES = 1 << 12;
const INTENT_MESSAGE_CONTENT = 1 << 15;
const FATAL_CLOSE_CODES = [4004, 4010, 4011, 4012, 4013, 4014];

export class DiscordClient {
    constructor({token, apiBase, onReady, onMessage}) {
        this.token = token;
        this.apiBase = String(apiBase).replace(/\/+$/, "");
        this.onReady = onReady;
        this.onMessage = onMessage;

        this.socket = null;
        this.heartbeatTimer = null;
        this.reconnectTimer = null;
        this.lastSequence = null;
        this.sessionId = null;
        this.resumeUrl = null;
        this.gatewayUrl = null;
        this.heartbeatAcked = true;
        this.reconnectAttempts = 0;
        this.stopped = false;
        this.user = null;
    }

    async request(method, path, body = null, retry = true) {
        const isWebhookCall = path.startsWith("/webhooks/") && path.split("/").length > 3;
        const headers = {"Content-Type": "application/json"};
        if (!isWebhookCall) headers["Authorization"] = `Bot ${this.token}`;

        const response = await fetch(`${this.apiBase}${path}`, {
            method,
            headers,
            body: body ? JSON.stringify(body) : undefined,
            signal: AbortSignal.timeout(15000)
        });

        if (response.status === 429 && retry) {
            const info = await response.json().catch(() => ({}));
            const waitMs = Math.min(Math.ceil(Number(info?.retry_after ?? 1) * 1000), 10000);
            await new Promise(resolve => setTimeout(resolve, waitMs));
            return this.request(method, path, body, false);
        }

        if (response.status === 204) return null;

        const data = await response.json().catch(() => null);
        if (!response.ok) {
            const error = new Error(`Discord API ${method} ${path.split("?")[0].replace(/\/webhooks\/(\d+)\/[^/?]+/, "/webhooks/$1/…")} failed with ${response.status}`);
            error.status = response.status;
            error.data = data;
            throw error;
        }

        return data;
    }

    async start() {
        this.stopped = false;
        const gateway = await this.request("GET", "/gateway/bot");
        if (!gateway?.url) throw new Error("Discord did not return a gateway url");

        this.gatewayUrl = gateway.url;
        this.connect();
    }

    stop() {
        this.stopped = true;
        clearInterval(this.heartbeatTimer);
        clearTimeout(this.reconnectTimer);
        try {
            this.socket?.close(1000);
        } catch {
        }
        this.socket = null;
    }

    connect() {
        if (this.stopped) return;

        const canResume = this.sessionId && this.resumeUrl;
        const base = (canResume ? this.resumeUrl : this.gatewayUrl).replace(/\/+$/, "");
        const socket = new WebSocket(`${base}/?v=${GATEWAY_VERSION}&encoding=json`);
        this.socket = socket;

        socket.addEventListener("message", event => {
            if (this.socket !== socket) return;

            let packet;
            try {
                packet = JSON.parse(String(event.data));
            } catch {
                return;
            }

            this.handlePacket(packet);
        });

        socket.addEventListener("close", event => {
            if (this.socket !== socket) return;
            clearInterval(this.heartbeatTimer);

            if (this.stopped) return;

            if (FATAL_CLOSE_CODES.includes(event.code)) {
                this.stopped = true;
                Logger.error(`Discord bridge stopped, gateway closed with code ${event.code}. Check the bot token and enable the Message Content intent.`);
                return;
            }

            if (event.code === 4007 || event.code === 4009) this.resetSession();
            this.scheduleReconnect();
        });

        socket.addEventListener("error", () => {
        });
    }

    resetSession() {
        this.sessionId = null;
        this.resumeUrl = null;
        this.lastSequence = null;
    }

    scheduleReconnect() {
        if (this.stopped) return;

        clearTimeout(this.reconnectTimer);
        const delay = Math.min(1000 * 2 ** this.reconnectAttempts, 30000);
        this.reconnectAttempts++;
        this.reconnectTimer = setTimeout(() => this.connect(), delay);
    }

    send(op, d) {
        if (this.socket?.readyState !== WebSocket.OPEN) return;
        this.socket.send(JSON.stringify({op, d}));
    }

    startHeartbeat(interval) {
        clearInterval(this.heartbeatTimer);
        this.heartbeatAcked = true;

        this.heartbeatTimer = setInterval(() => {
            if (!this.heartbeatAcked) {
                try {
                    this.socket?.close(4000);
                } catch {
                }
                return;
            }

            this.heartbeatAcked = false;
            this.send(1, this.lastSequence);
        }, interval);
    }

    handlePacket(packet) {
        if (packet?.s != null) this.lastSequence = packet.s;

        if (packet.op === 10) {
            this.startHeartbeat(packet.d.heartbeat_interval);

            if (this.sessionId && this.resumeUrl) {
                this.send(6, {token: this.token, session_id: this.sessionId, seq: this.lastSequence});
            } else {
                this.send(2, {
                    token: this.token,
                    intents: INTENT_GUILDS | INTENT_GUILD_MESSAGES | INTENT_DIRECT_MESSAGES | INTENT_MESSAGE_CONTENT,
                    properties: {os: process.platform, browser: "dcts", device: "dcts"}
                });
            }
            return;
        }

        if (packet.op === 11) {
            this.heartbeatAcked = true;
            return;
        }

        if (packet.op === 1) {
            this.send(1, this.lastSequence);
            return;
        }

        if (packet.op === 7) {
            try {
                this.socket?.close(4000);
            } catch {
            }
            return;
        }

        if (packet.op === 9) {
            if (packet.d !== true) this.resetSession();
            try {
                this.socket?.close(4000);
            } catch {
            }
            return;
        }

        if (packet.op !== 0) return;

        if (packet.t === "READY") {
            this.sessionId = packet.d.session_id;
            this.resumeUrl = packet.d.resume_gateway_url;
            this.user = packet.d.user;
            this.reconnectAttempts = 0;
            Promise.resolve(this.onReady?.(packet.d)).catch(error => Logger.error(error));
            return;
        }

        if (packet.t === "RESUMED") {
            this.reconnectAttempts = 0;
            return;
        }

        if (packet.t === "MESSAGE_CREATE") {
            Promise.resolve(this.onMessage?.(packet.d)).catch(error => Logger.error(error));
        }
    }
}
