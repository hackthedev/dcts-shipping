import Logger from "@hackthedev/terminal-logger";

export class DiscordClient {
    constructor({token, apiBase, onReady, onMessage}) {
        this.token = token;
        this.apiBase = String(apiBase).replace(/\/+$/, "");
        this.onReady = onReady;
        this.onMessage = onMessage;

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

}
