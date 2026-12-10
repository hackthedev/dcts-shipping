import crypto from "node:crypto";
import {Worker} from "node:worker_threads";
import Logger from "@hackthedev/terminal-logger";
import {
    createServer,
    getServer,
    getServers,
    getServerRuntimeConfig,
    normalizeServerId,
} from "../servers.mjs";

const DEFAULT_READY_TIMEOUT = 60_000;
const DEFAULT_RELOAD_TIMEOUT = 15_000;
const DEFAULT_RESTART_DELAY = 1_000;

export function getWorkerStatus(record) {
    if (!record) {
        return {
            running: false,
            ready: false,
            starting: false,
            threadId: null,
        };
    }

    return {
        running: true,
        ready: record.ready === true,
        starting: record.ready !== true && record.stopping !== true,
        stopping: record.stopping === true,
        threadId: record.worker?.threadId ?? null,
    };
}

export class WorkerManager {
    constructor({
        workerUrl,
        args = [],
        baseConfig,
        readyTimeout = DEFAULT_READY_TIMEOUT,
        reloadTimeout = DEFAULT_RELOAD_TIMEOUT,
        restartDelay = DEFAULT_RESTART_DELAY,
        logger = Logger,
    } = {}) {
        if (!(workerUrl instanceof URL)) {
            throw new Error("WorkerManager requires a valid workerUrl");
        }

        this.workerUrl = workerUrl;
        this.args = [...args];
        this.baseConfig = baseConfig;
        this.readyTimeout = readyTimeout;
        this.reloadTimeout = reloadTimeout;
        this.restartDelay = restartDelay;
        this.logger = logger;
        this.workers = new Map();
        this.shuttingDown = false;
        this.managementApiUrl = null;
    }

    setManagementApiUrl(value) {
        const url = new URL(value);
        if (!["127.0.0.1", "::1", "[::1]", "localhost"].includes(url.hostname)) {
            throw new Error("WorkerManager only accepts a local management API URL");
        }
        this.managementApiUrl = url.toString().replace(/\/$/, "");
    }

    getStatus(serverId) {
        return getWorkerStatus(this.workers.get(normalizeServerId(serverId)));
    }

    listStatuses() {
        return Object.fromEntries(
            [...this.workers.entries()].map(([serverId, record]) => [
                serverId,
                getWorkerStatus(record),
            ]),
        );
    }

    async start(serverOrId) {
        const requestedId = typeof serverOrId === "object"
            ? serverOrId?.id
            : serverOrId;
        const serverId = normalizeServerId(requestedId);
        const current = this.workers.get(serverId);
        if (current) {
            if (current.ready) return getWorkerStatus(current);
            await current.readyPromise;
            return getWorkerStatus(current);
        }

        const existingServer = await getServer(serverId);
        if (!existingServer) throw new Error(`Server ${serverId} does not exist`);
        await createServer(serverId);
        const server = await getServer(serverId) ?? existingServer;

        const runtimeConfig = await getServerRuntimeConfig(serverId, this.baseConfig);
        const worker = new Worker(this.workerUrl, {
            workerData: {
                server: {...server},
                serverConfig: runtimeConfig,
                args: [...this.args],
                managementApiUrl: this.managementApiUrl,
            },
        });

        const record = {
            worker,
            server,
            ready: false,
            stopping: false,
            expectedExit: false,
            restartTimer: null,
            readyResolve: null,
            readyReject: null,
            reloadRequests: new Map(),
            readyPromise: null,
        };
        record.readyPromise = new Promise((resolve, reject) => {
            record.readyResolve = resolve;
            record.readyReject = reject;
        });
        this.workers.set(serverId, record);

        worker.on("message", message => {
            this.#handleMessage(serverId, record, message);
        });
        worker.on("error", error => {
            if (!record.ready) record.readyReject(error);
            this.logger.error(`Worker error for server ${serverId}`);
            this.logger.error(error);
        });
        worker.on("exit", code => {
            this.#handleExit(serverId, record, code);
        });

        this.logger.debug(`Started worker for server ${serverId} on port ${server.port}`);
        const timeout = setTimeout(() => {
            if (record.ready) return;
            const error = new Error(
                `Worker for server ${serverId} did not become ready in time`,
            );
            record.readyReject(error);
            this.stop(serverId).catch(stopError => {
                this.logger.error(`Could not stop unavailable worker for server ${serverId}`);
                this.logger.error(stopError);
            });
        }, this.readyTimeout);
        timeout.unref?.();

        try {
            await record.readyPromise;
            clearTimeout(timeout);
            this.logger.debug(`Worker for server ${serverId} is ready`);
            return getWorkerStatus(record);
        } catch (error) {
            clearTimeout(timeout);
            throw error;
        }
    }

    async startAll(servers = null, {continueOnError = false} = {}) {
        const list = servers ?? await getServers();
        const results = [];

        for (const server of list) {
            try {
                results.push({
                    serverId: String(server.id),
                    ...(await this.start(server)),
                });
            } catch (error) {
                results.push({
                    serverId: String(server.id),
                    running: false,
                    ready: false,
                    error: error?.message ?? String(error),
                });
                if (!continueOnError) throw error;
                this.logger.error(`Could not start worker for server ${server.id}`);
                this.logger.error(error);
            }
        }

        return results;
    }

    async stop(serverId) {
        const id = normalizeServerId(serverId);
        const record = this.workers.get(id);
        if (!record) return {running: false, stopped: false};

        record.stopping = true;
        record.expectedExit = true;
        if (record.restartTimer) clearTimeout(record.restartTimer);
        record.restartTimer = null;

        if (!record.ready) {
            record.readyReject?.(new Error(`Worker for server ${id} was stopped`));
        }
        for (const request of record.reloadRequests.values()) {
            clearTimeout(request.timeout);
            request.reject(new Error(`Worker for server ${id} was stopped`));
        }
        record.reloadRequests.clear();

        try {
            await record.worker.terminate();
        } finally {
            if (this.workers.get(id) === record) this.workers.delete(id);
        }

        this.logger.info(`Stopped worker for server ${id}`);
        return {running: false, stopped: true};
    }

    async restart(serverOrId) {
        const serverId = normalizeServerId(
            typeof serverOrId === "object" ? serverOrId?.id : serverOrId,
        );
        await this.stop(serverId);
        const server = await getServer(serverId);
        if (!server) throw new Error(`Server ${serverId} does not exist`);
        return await this.start(server);
    }

    async reload(serverId, timeout = this.reloadTimeout) {
        const id = normalizeServerId(serverId);
        const record = this.workers.get(id);
        if (!record || !record.ready) {
            return {running: false, reloaded: false};
        }

        const requestId = crypto.randomUUID();
        const responsePromise = new Promise((resolve, reject) => {
            const timer = setTimeout(() => {
                record.reloadRequests.delete(requestId);
                reject(new Error(`Worker for server ${id} did not reload in time`));
            }, timeout);
            timer.unref?.();
            record.reloadRequests.set(requestId, {
                resolve,
                reject,
                timeout: timer,
            });
        });

        record.worker.postMessage({
            type: "reload-runtime-config",
            requestId,
            serverId: id,
        });

        await responsePromise;
        return {running: true, reloaded: true};
    }

    async reloadAll({continueOnError = true} = {}) {
        const results = [];
        for (const [serverId, record] of this.workers.entries()) {
            if (!record.ready) continue;
            try {
                results.push({
                    serverId,
                    ...(await this.reload(serverId)),
                });
            } catch (error) {
                results.push({
                    serverId,
                    running: true,
                    reloaded: false,
                    error: error?.message ?? String(error),
                });
                if (!continueOnError) throw error;
                this.logger.warn(`Could not reload worker for server ${serverId}`);
                this.logger.warn(error);
            }
        }
        return results;
    }

    async shutdown() {
        if (this.shuttingDown) return;
        this.shuttingDown = true;

        const records = [...this.workers.values()];
        for (const record of records) {
            record.expectedExit = true;
            record.stopping = true;
            if (record.restartTimer) clearTimeout(record.restartTimer);
        }
        this.workers.clear();
        await Promise.allSettled(records.map(record => record.worker.terminate()));
    }

    #handleMessage(serverId, record, message) {
        if (message?.type === "worker-booted") {
            this.logger.debug(`Worker bootstrap loaded for server ${serverId}`);
            return;
        }

        if (message?.type === "worker-ready") {
            if (!record.ready) {
                record.ready = true;
                record.readyResolve?.();
            }
            return;
        }

        if (message?.type === "runtime-config-reloaded") {
            const request = record.reloadRequests.get(message.requestId);
            if (!request) return;
            clearTimeout(request.timeout);
            record.reloadRequests.delete(message.requestId);
            request.resolve(message);
            return;
        }

        if (message?.type === "runtime-config-reload-failed") {
            const request = record.reloadRequests.get(message.requestId);
            if (!request) return;
            clearTimeout(request.timeout);
            record.reloadRequests.delete(message.requestId);
            request.reject(new Error(message.error ?? "Worker reload failed"));
        }
    }

    #handleExit(serverId, record, code) {
        if (this.workers.get(serverId) === record) {
            this.workers.delete(serverId);
        }

        if (!record.ready) {
            record.readyReject?.(
                new Error(`Worker for server ${serverId} exited before it became ready (code ${code})`),
            );
        }
        for (const request of record.reloadRequests.values()) {
            clearTimeout(request.timeout);
            request.reject(new Error(`Worker for server ${serverId} exited`));
        }
        record.reloadRequests.clear();

        if (record.expectedExit || this.shuttingDown) return;

        this.logger.warn(`Worker for server ${serverId} exited with code ${code}; restarting`);
        record.restartTimer = setTimeout(async () => {
            try {
                const server = await getServer(serverId);
                if (server) await this.start(server);
            } catch (error) {
                this.logger.error(`Could not restart worker for server ${serverId}`);
                this.logger.error(error);
            }
        }, this.restartDelay);
        record.restartTimer.unref?.();
    }
}
