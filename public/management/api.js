class ManagementApiError extends Error {
    constructor(message, {
        status = 0,
        code = "request_failed",
        details = undefined,
    } = {}) {
        super(message);
        this.name = "ManagementApiError";
        this.status = status;
        this.code = code;
        this.details = details;
    }
}

const MANAGEMENT_API_BASE = "/management/api";

function parseJsonValue(value, label = "JSON") {
    const text = String(value ?? "").trim();
    if (!text) return null;

    try {
        return JSON.parse(text);
    } catch (error) {
        throw new Error(`${label} is invalid: ${error.message}`);
    }
}

function parseJsonObject(value, label = "JSON") {
    const parsed = parseJsonValue(value, label);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
        throw new Error(`${label} must contain a JSON object`);
    }

    return parsed;
}

class ManagementApi {
    constructor(token, {
        fetchImpl = globalThis.fetch,
        timeout = 20_000,
    } = {}) {
        if (typeof fetchImpl !== "function") {
            throw new Error("This browser does not support fetch()");
        }

        this.token = String(token ?? "").trim();
        this.fetchImpl = fetchImpl;
        this.timeout = timeout;
    }

    path(serverId, suffix = "") {
        return `/api/servers/${encodeURIComponent(serverId)}${suffix}`;
    }

    async request(pathname, {
        method = "GET",
        body,
        token = this.token,
        timeout = this.timeout,
    } = {}) {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), timeout);
        const headers = {
            Accept: "application/json",
        };

        if (token) headers.Authorization = `Bearer ${token}`;
        if (body !== undefined) headers["Content-Type"] = "application/json";

        const apiPath = String(pathname).replace(/^\/api(?=\/|$)/i, "");
        const requestUrl = `${MANAGEMENT_API_BASE}${apiPath.startsWith("/") ? apiPath : `/${apiPath}`}`;

        try {
            const response = await this.fetchImpl.call(
                globalThis,
                requestUrl,
                {
                    method,
                    headers,
                    body: body === undefined ? undefined : JSON.stringify(body),
                    signal: controller.signal,
                    cache: "no-store",
                },
            );
            const text = await response.text();
            let payload = null;

            if (text) {
                try {
                    payload = JSON.parse(text);
                } catch {
                    payload = {error: {message: text}};
                }
            }

            if (!response.ok) {
                const apiError = payload?.error;
                throw new ManagementApiError(
                    apiError?.message || `Management API returned HTTP ${response.status}`,
                    {
                        status: response.status,
                        code: apiError?.code || "http_error",
                        details: apiError?.details,
                    },
                );
            }

            return response.status === 204 ? null : payload;
        } catch (error) {
            if (error instanceof ManagementApiError) throw error;
            if (error?.name === "AbortError") {
                throw new ManagementApiError(
                    "The management API did not answer in time",
                    {code: "timeout"},
                );
            }
            throw new ManagementApiError(
                error?.message || "Could not reach the management API",
                {code: "network_error"},
            );
        } finally {
            clearTimeout(timer);
        }
    }

    async health() {
        return await this.request("/api/health", {token: "", timeout: 8_000});
    }

    async session() {
        return await this.request("/api/session");
    }

    async verifyConnection() {
        const [health, session] = await Promise.all([
            this.health(),
            this.session(),
        ]);
        return {health, session};
    }

    async getServers() {
        return await this.request("/api/servers");
    }

    async createServer(data) {
        return await this.request("/api/servers", {
            method: "POST",
            body: data,
        });
    }

    async getServer(serverId) {
        return await this.request(this.path(serverId));
    }

    async updateServer(serverId, data) {
        return await this.request(this.path(serverId), {
            method: "PATCH",
            body: data,
        });
    }

    async deleteServer(serverId) {
        return await this.request(this.path(serverId), {
            method: "DELETE",
        });
    }

    async serverStatus(serverId) {
        return await this.request(this.path(serverId, "/status"));
    }

    async startServer(serverId) {
        return await this.request(this.path(serverId, "/start"), {
            method: "POST",
        });
    }

    async stopServer(serverId) {
        return await this.request(this.path(serverId, "/stop"), {
            method: "POST",
        });
    }

    async restartServer(serverId) {
        return await this.request(this.path(serverId, "/restart"), {
            method: "POST",
        });
    }

    async getCaddy(serverId) {
        return await this.request(this.path(serverId, "/caddy"));
    }

    async setCaddy(serverId, domain) {
        return await this.request(this.path(serverId, "/caddy"), {
            method: "PUT",
            body: {domain},
        });
    }

    async removeCaddy(serverId) {
        return await this.request(this.path(serverId, "/caddy"), {
            method: "DELETE",
        });
    }

    async reloadCaddy() {
        return await this.request("/api/caddy/reload", {
            method: "POST",
        });
    }

    async getManagementSettings() {
        return await this.request("/api/management");
    }

    async getPermissions() {
        return await this.request("/api/permissions");
    }

    async updateManagementSettings(ipWhitelist) {
        return await this.request("/api/management", {
            method: "PATCH",
            body: {ipWhitelist},
        });
    }

    async getMembers(serverId, {includeSystem = false} = {}) {
        const query = includeSystem ? "?includeSystem=true" : "";
        return await this.request(this.path(serverId, `/members${query}`));
    }

    async getMember(serverId, memberId) {
        return await this.request(
            this.path(serverId, `/members/${encodeURIComponent(memberId)}`),
        );
    }

    async updateMember(serverId, memberId, data) {
        return await this.request(
            this.path(serverId, `/members/${encodeURIComponent(memberId)}`),
            {
                method: "PATCH",
                body: data,
            },
        );
    }

    async moderateMember(serverId, memberId, action, {remove = false, reason, minutes} = {}) {
        return await this.request(
            this.path(serverId, `/members/${encodeURIComponent(memberId)}/${action}`),
            {
                method: remove ? "DELETE" : "POST",
                body: remove ? undefined : {reason, minutes},
            },
        );
    }

    async clearMemberPublicKey(serverId, memberId) {
        return await this.request(
            this.path(
                serverId,
                `/members/${encodeURIComponent(memberId)}/public-key`,
            ),
            {method: "DELETE"},
        );
    }

    async getMemberRoles(serverId, memberId) {
        return await this.request(
            this.path(serverId, `/members/${encodeURIComponent(memberId)}/roles`),
        );
    }

    async setMemberRoles(serverId, memberId, roleIds) {
        return await this.request(
            this.path(serverId, `/members/${encodeURIComponent(memberId)}/roles`),
            {
                method: "PUT",
                body: {roleIds},
            },
        );
    }

    async addMemberRole(serverId, memberId, roleId) {
        return await this.request(
            this.path(
                serverId,
                `/members/${encodeURIComponent(memberId)}/roles/${encodeURIComponent(roleId)}`,
            ),
            {method: "POST"},
        );
    }

    async removeMemberRole(serverId, memberId, roleId) {
        return await this.request(
            this.path(
                serverId,
                `/members/${encodeURIComponent(memberId)}/roles/${encodeURIComponent(roleId)}`,
            ),
            {method: "DELETE"},
        );
    }

    async deleteMember(memberId) {
        return await this.request(`/api/members/${encodeURIComponent(memberId)}`, {
            method: "DELETE",
        });
    }

    async getRoles(serverId) {
        return await this.request(this.path(serverId, "/roles"));
    }

    async getRole(serverId, roleId) {
        return await this.request(
            this.path(serverId, `/roles/${encodeURIComponent(roleId)}`),
        );
    }

    async createRole(serverId, data) {
        return await this.request(this.path(serverId, "/roles"), {
            method: "POST",
            body: data,
        });
    }

    async updateRole(serverId, roleId, data) {
        return await this.request(
            this.path(serverId, `/roles/${encodeURIComponent(roleId)}`),
            {
                method: "PATCH",
                body: data,
            },
        );
    }

    async deleteRole(serverId, roleId) {
        return await this.request(
            this.path(serverId, `/roles/${encodeURIComponent(roleId)}`),
            {method: "DELETE"},
        );
    }

    async getRoleMembers(serverId, roleId) {
        return await this.request(
            this.path(serverId, `/roles/${encodeURIComponent(roleId)}/members`),
        );
    }

    async setRoleMembers(serverId, roleId, memberIds) {
        return await this.request(
            this.path(serverId, `/roles/${encodeURIComponent(roleId)}/members`),
            {
                method: "PUT",
                body: {memberIds},
            },
        );
    }
}
