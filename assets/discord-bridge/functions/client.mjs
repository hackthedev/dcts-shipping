import Logger from "@hackthedev/terminal-logger";

export class DiscordClient {
    constructor({token, apiBase, onReady, onMessage}) {
        this.token = token;
        this.apiBase = String(apiBase).replace(/\/+$/, "");
        this.onReady = onReady;
        this.onMessage = onMessage;

    }

}
