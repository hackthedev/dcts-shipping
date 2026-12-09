import http from "node:http";
import {afterEach, describe, expect, test} from "bun:test";
import {
    createManagementProxyHandler,
    isManagementIpAllowed,
    normalizeManagementIpWhitelist,
} from "../../modules/functions/init/managementAccess.mjs";

const servers = [];

async function listen(server) {
    await new Promise((resolve, reject) => {
        server.once("error", reject);
        server.listen(0, "127.0.0.1", resolve);
    });
    servers.push(server);
    return server.address().port;
}

afterEach(async () => {
    await Promise.all(servers.splice(0).map(server => new Promise(resolve => {
        server.close(() => resolve());
        server.closeAllConnections?.();
    })));
});

describe("Management IP whitelist", () => {
    test("always keeps loopback access and validates exact IPs", () => {
        const whitelist = normalizeManagementIpWhitelist(["203.0.113.20"]);

        expect(whitelist).toContain("127.0.0.1");
        expect(whitelist).toContain("::1");
        expect(isManagementIpAllowed("203.0.113.20", whitelist)).toBe(true);
        expect(isManagementIpAllowed("203.0.113.21", whitelist)).toBe(false);
    });

    test("supports IPv4 and IPv6 CIDR ranges", () => {
        const whitelist = normalizeManagementIpWhitelist([
            "203.0.113.0/24",
            "2001:db8::/32",
        ]);

        expect(isManagementIpAllowed("203.0.113.99", whitelist)).toBe(true);
        expect(isManagementIpAllowed("203.0.114.1", whitelist)).toBe(false);
        expect(isManagementIpAllowed("2001:db8::42", whitelist)).toBe(true);
        expect(isManagementIpAllowed("2001:db9::42", whitelist)).toBe(false);
    });

    test("rejects malformed entries", () => {
        expect(() => normalizeManagementIpWhitelist(["not-an-ip"]))
            .toThrow("Invalid management IP whitelist entry");
        expect(() => normalizeManagementIpWhitelist(["203.0.113.20/99"]))
            .toThrow("Invalid management IP whitelist entry");
    });
});

describe("Management proxy", () => {
    test("forwards API requests and the original client IP", async () => {
        let received;
        const targetPort = await listen(http.createServer((req, res) => {
            received = {
                url: req.url,
                clientIp: req.headers["x-dcts-management-client-ip"],
            };
            res.writeHead(200, {"Content-Type": "application/json"});
            res.end(JSON.stringify({ok: true}));
        }));

        const proxy = http.createServer(
            createManagementProxyHandler(`http://127.0.0.1:${targetPort}`),
        );
        const proxyPort = await listen(proxy);
        const response = await fetch(`http://127.0.0.1:${proxyPort}/session?test=1`, {
            headers: {
                Authorization: "Bearer test-token",
                "X-DCTS-Management-Client-IP": "203.0.113.20",
            },
        });

        expect(response.status).toBe(200);
        expect(await response.json()).toEqual({ok: true});
        expect(received).toEqual({
            url: "/api/session?test=1",
            clientIp: "203.0.113.20",
        });
    });

    test("uses the address appended by the local reverse proxy", async () => {
        let receivedIp;
        const targetPort = await listen(http.createServer((req, res) => {
            receivedIp = req.headers["x-dcts-management-client-ip"];
            res.end("ok");
        }));
        const proxy = http.createServer(
            createManagementProxyHandler(`http://127.0.0.1:${targetPort}`),
        );
        const proxyPort = await listen(proxy);

        await fetch(`http://127.0.0.1:${proxyPort}/health`, {
            headers: {
                "X-Forwarded-For": "198.51.100.10, 203.0.113.20",
            },
        });

        expect(receivedIp).toBe("203.0.113.20");
    });
});
