import {afterAll, beforeAll, describe, expect, test} from "bun:test";
import {
    createManagementToken,
    startManagementApi,
} from "../../modules/functions/init/management.mjs";

const managementToken = "management-test-token-1234567890";
let api;

function authHeaders(extra = {}) {
    return {
        Authorization: `Bearer ${managementToken}`,
        ...extra,
    };
}

beforeAll(async () => {
    api = await startManagementApi({
        workerManager: {},
        caddyManager: {},
        token: managementToken,
        logCredentials: false,
    });
});

afterAll(async () => {
    await api?.close();
});

describe("Management API authentication", () => {
    test("health is public", async () => {
        const response = await fetch(`${api.url}/api/health`);

        expect(response.status).toBe(200);
        expect(await response.json()).toEqual({
            status: "ok",
            service: "dcts-management",
            authentication: "bearer",
        });
    });

    test("session endpoints require the bearer token", async () => {
        const missing = await fetch(`${api.url}/api/session`);
        const wrong = await fetch(`${api.url}/api/session`, {
            headers: authHeaders({Authorization: "Bearer wrong"}),
        });

        expect(missing.status).toBe(401);
        expect(missing.headers.get("www-authenticate")).toBe("Bearer");
        expect(wrong.status).toBe(401);
    });

    test("accepts mixed-case Bearer and multiple spaces or tabs", async () => {
        for (const prefix of ["bEaReR   ", "Bearer\t"]) {
            const response = await fetch(`${api.url}/api/session`, {
                headers: {Authorization: prefix + managementToken},
            });
            expect(response.status).toBe(200);
        }
    });

    test("rejects a missing token, a missing separator and a different scheme", async () => {
        for (const authorization of ["Bearer", `Bearer${managementToken}`, `Basic ${managementToken}`]) {
            const response = await fetch(`${api.url}/api/session`, {
                headers: {Authorization: authorization},
            });
            expect(response.status).toBe(401);
        }
    });

    test("the session token authenticates management requests", async () => {
        const response = await fetch(`${api.url}/api/session`, {
            headers: authHeaders(),
        });

        expect(response.status).toBe(200);
        expect(await response.json()).toEqual({
            authenticated: true,
            permissions: ["management"],
        });
    });
});

describe("Management API request handling", () => {
    test("malformed server ids are rejected before any lookup", async () => {
        const response = await fetch(`${api.url}/api/servers/not%24valid`, {
            headers: authHeaders(),
        });

        expect(response.status).toBe(400);
        expect((await response.json()).error.code).toBe("invalid_server_id");
    });

    test("malformed JSON is rejected", async () => {
        const response = await fetch(`${api.url}/api/servers`, {
            method: "POST",
            headers: authHeaders({"Content-Type": "application/json"}),
            body: "{",
        });

        expect(response.status).toBe(400);
        expect((await response.json()).error.code).toBe("invalid_json");
    });

    test("localhost CORS preflights need no token", async () => {
        const response = await fetch(`${api.url}/api/servers`, {
            method: "OPTIONS",
            headers: {
                Origin: "http://localhost:5173",
                "Access-Control-Request-Headers": "authorization,content-type",
            },
        });

        expect(response.status).toBe(204);
        expect(response.headers.get("access-control-allow-origin"))
            .toBe("http://localhost:5173");
    });

    test("non-localhost browser origins do not get CORS permission", async () => {
        const response = await fetch(`${api.url}/api/health`, {
            headers: {Origin: "https://example.com"},
        });

        expect(response.status).toBe(200);
        expect(response.headers.get("access-control-allow-origin")).toBeNull();
    });

    test("only configured client IPs may use the management API", async () => {
        const denied = await fetch(`${api.url}/api/health`, {
            headers: {"X-DCTS-Management-Client-IP": "203.0.113.20"},
        });

        expect(denied.status).toBe(403);
        expect((await denied.json()).error.code).toBe("management_ip_denied");

        const allowlistedApi = await startManagementApi({
            workerManager: {},
            caddyManager: {},
            token: managementToken,
            logCredentials: false,
            getIpWhitelist: () => ["127.0.0.1", "::1", "203.0.113.20"],
        });
        try {
            const allowed = await fetch(`${allowlistedApi.url}/api/health`, {
                headers: {"X-DCTS-Management-Client-IP": "203.0.113.20"},
            });
            expect(allowed.status).toBe(200);
        } finally {
            await allowlistedApi.close();
        }
    });

    test("generated session tokens are long and unique", () => {
        const first = createManagementToken();
        const second = createManagementToken();

        expect(first.length).toBeGreaterThanOrEqual(40);
        expect(second.length).toBeGreaterThanOrEqual(40);
        expect(first).not.toBe(second);
    });

    test("the management API cannot bind outside localhost", async () => {
        await expect(startManagementApi({
            workerManager: {},
            caddyManager: {},
            token: managementToken,
            host: "0.0.0.0",
            logCredentials: false,
        })).rejects.toThrow("only listen on localhost");
    });
});
