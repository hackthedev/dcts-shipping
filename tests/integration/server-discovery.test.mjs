import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import net from "net";
import { serverconfig } from "../../modules/functions/init/config.mjs";
import { queryDatabase } from "../../modules/functions/mysql/mysql.mjs";
import {
    ADMIN, MOD, USER,
    auth, emit, openSocket, removeFixtures, seedFixtures
} from "../security/helpers.mjs";
import { request, sleep, waitUntil } from "./server-helpers.mjs";

const VERIFIED = "sec-verified.dcts-test.invalid";
const PENDING = "sec-pending.dcts-test.invalid";
const BLOCKED = "sec-blocked.dcts-test.invalid";

let socket;
let listener;
let port;
let connections = 0;
let saved;

function discovery() {
    return serverconfig.serverinfo.discovery;
}

async function status(address) {
    const rows = await queryDatabase(`SELECT status FROM network_servers WHERE address = ?`, [address]);
    return rows[0]?.status ?? null;
}

async function cleanup() {
    await queryDatabase(`DELETE FROM network_servers WHERE address LIKE ?`, ["sec-%.dcts-test.invalid"]);
    if (port) {
        await queryDatabase(`DELETE FROM network_servers WHERE address IN (?, ?, ?)`, [`127.0.0.1:${port}`, `localhost:${port}`, `[::1]:${port}`]);
    }
}

beforeAll(async () => {
    seedFixtures();
    socket = await openSocket();

    saved = { enabled: discovery().enabled, hosts: discovery().hosts, hasHosts: "hosts" in discovery() };

    listener = net.createServer(connection => {
        connections += 1;
        connection.on("error", () => {});
        connection.destroy();
    });
    await new Promise(resolve => listener.listen(0, "127.0.0.1", resolve));
    port = listener.address().port;

    await cleanup();
    await queryDatabase(
        `INSERT INTO network_servers (address, status) VALUES (?, ?), (?, ?), (?, ?)`,
        [VERIFIED, "verified", PENDING, "pending", BLOCKED, "blocked"]
    );
});

afterAll(async () => {
    discovery().enabled = saved.enabled;
    if (saved.hasHosts) discovery().hosts = saved.hosts;
    else delete discovery().hosts;

    await cleanup();
    await new Promise(resolve => listener.close(resolve));
    await removeFixtures();
});

describe("GET /discover", () => {
    test("returns the public server info while discovery is enabled", async () => {
        discovery().enabled = true;
        const res = await request("/discover");
        const body = await res.json();

        expect(res.status).toBe(200);
        expect(res.headers.get("cache-control")).toBe("no-store");
        expect(body.serverinfo.name).toBe(serverconfig.serverinfo.name);
        expect(body.serverinfo.registration).toBe(serverconfig.serverinfo.registration.enabled);
        expect(body.serverinfo.slots.limit).toBe(serverconfig.serverinfo.slots.limit);
        expect(typeof body.serverinfo.version).toBe("string");
    });

    test("does not expose the management settings", async () => {
        discovery().enabled = true;
        const body = await (await request("/discover")).json();

        for (const key of ["sql", "livekit", "moderation", "rateLimit", "login", "discovery", "maxUploadStorage"]) {
            expect([key, key in body.serverinfo]).toEqual([key, false]);
        }
        expect(JSON.stringify(body)).not.toContain(serverconfig.serverinfo.sql.password);
    });

    test("returns an error while discovery is disabled", async () => {
        discovery().enabled = false;
        try {
            const body = await (await request("/discover")).json();

            expect(typeof body.error).toBe("string");
            expect(body.serverinfo).toBeUndefined();
        } finally {
            discovery().enabled = true;
        }
    });
});

describe("GET /servers", () => {
    test("lists verified servers only", async () => {
        discovery().enabled = true;
        const res = await request("/servers");
        const body = await res.json();
        const addresses = body.servers.map(server => server.address);

        expect(res.status).toBe(200);
        expect(addresses).toContain(VERIFIED);
        expect(addresses).not.toContain(PENDING);
        expect(addresses).not.toContain(BLOCKED);
        expect(Object.keys(body.servers.find(server => server.address === VERIFIED))).toEqual(["address"]);
    });

    test("returns an error while discovery is disabled", async () => {
        discovery().enabled = false;
        try {
            const body = await (await request("/servers")).json();

            expect(typeof body.error).toBe("string");
            expect(body.servers).toBeUndefined();
        } finally {
            discovery().enabled = true;
        }
    });
});

describe("POST /servers/add/:address", () => {
    test("the local listener notices connections from the server process", async () => {
        await fetch(`https://127.0.0.1:${port}/discover`).catch(() => null);

        expect(await waitUntil(() => connections > 0)).toBe(true);
        connections = 0;
    });

    test("internal addresses are never requested or stored", async () => {
        const targets = [`127.0.0.1:${port}`, `localhost:${port}`, `[::1]:${port}`, `http://127.0.0.1:${port}/discover`];

        for (const target of targets) {
            const res = await request(`/servers/add/${encodeURIComponent(target)}`, { method: "POST" });
            expect([target, res.status]).toEqual([target, 200]);
        }

        await sleep(600);

        expect(connections).toBe(0);
        const rows = await queryDatabase(`SELECT address FROM network_servers WHERE address LIKE ? OR address LIKE ?`, [`%:${port}`, "%127.0.0.1%"]);
        expect(rows).toEqual([]);
    });
});

describe("updateDiscovery", () => {
    test("members without manageServer are rejected", async () => {
        const before = structuredClone(discovery());

        for (const member of [USER, MOD]) {
            const res = await emit(socket, "updateDiscovery", auth(member, { enabled: !before.enabled, hosts: ["sec-evil.dcts-test.invalid"] }));
            expect([member.name, res?.type === "error" || typeof res?.error === "string"]).toEqual([member.name, true]);
        }

        await sleep(100);
        expect(discovery()).toEqual(before);
    });

    test("a wrong token changes nothing", async () => {
        const before = structuredClone(discovery());
        socket.emit("updateDiscovery", { id: ADMIN.id, token: USER.token, enabled: !before.enabled, hosts: ["sec-evil.dcts-test.invalid"] }, () => {});

        await sleep(400);
        expect(discovery()).toEqual(before);
    });

    test("server managers can disable discovery", async () => {
        const res = await emit(socket, "updateDiscovery", auth(ADMIN, { enabled: false, hosts: ["sec-host.dcts-test.invalid"] }));

        expect(res.type).toBe("success");
        expect(discovery().enabled).toBe(false);
        expect(discovery().hosts).toEqual(["sec-host.dcts-test.invalid"]);

        const discover = await (await request("/discover")).json();
        const servers = await (await request("/servers")).json();
        expect(discover.serverinfo).toBeUndefined();
        expect(servers.servers).toBeUndefined();
    });

    test("server managers can enable discovery again", async () => {
        const res = await emit(socket, "updateDiscovery", auth(ADMIN, { enabled: true, hosts: [] }));

        expect(res.type).toBe("success");
        expect(discovery().enabled).toBe(true);
        expect(discovery().hosts).toEqual([]);

        const discover = await (await request("/discover")).json();
        expect(discover.serverinfo.name).toBe(serverconfig.serverinfo.name);
    });
});

describe("Network servers", () => {
    test("managers get every known server with its status", async () => {
        const res = await emit(socket, "getNetworkServers", auth(ADMIN), 3000);

        expect(res.error).toBeNull();
        const byAddress = Object.fromEntries(res.servers.map(server => [server.address, server.status]));
        expect(byAddress[VERIFIED]).toBe("verified");
        expect(byAddress[PENDING]).toBe("pending");
        expect(byAddress[BLOCKED]).toBe("blocked");
    });

    test("members cannot list the network servers", async () => {
        for (const member of [USER, MOD]) {
            const res = await emit(socket, "getNetworkServers", auth(member), 3000);
            expect([member.name, typeof res?.error, res?.servers]).toEqual([member.name, "string", undefined]);
        }
    });

    test("a wrong token gets no server list", async () => {
        const res = await emit(socket, "getNetworkServers", { id: ADMIN.id, token: USER.token }, 3000);
        expect(res?.servers).toBeUndefined();
    });

    test("changing the status validates the request", async () => {
        const noAddress = await emit(socket, "changeNetworkServerStatus", auth(ADMIN, { status: "blocked" }), 3000);
        const noStatus = await emit(socket, "changeNetworkServerStatus", auth(ADMIN, { address: PENDING }), 3000);
        const badStatus = await emit(socket, "changeNetworkServerStatus", auth(ADMIN, { address: PENDING, status: "trusted" }), 3000);

        expect(typeof noAddress.error).toBe("string");
        expect(typeof noStatus.error).toBe("string");
        expect(typeof badStatus.error).toBe("string");

        await sleep(100);
        expect(await status(PENDING)).toBe("pending");
    });

    test("members cannot change the status of a server", async () => {
        for (const member of [USER, MOD]) {
            const res = await emit(socket, "changeNetworkServerStatus", auth(member, { address: PENDING, status: "verified" }), 3000);
            expect([member.name, typeof res?.error]).toEqual([member.name, "string"]);
        }

        socket.emit("changeNetworkServerStatus", { id: ADMIN.id, token: USER.token, address: PENDING, status: "verified" }, () => {});

        await sleep(300);
        expect(await status(PENDING)).toBe("pending");
    });

    test("managers can verify a pending server", async () => {
        const res = await emit(socket, "changeNetworkServerStatus", auth(ADMIN, { address: PENDING, status: "verified" }), 3000);

        expect(res).toEqual({ error: null });
        expect(await waitUntil(async () => await status(PENDING) === "verified")).toBe(true);

        const body = await (await request("/servers")).json();
        expect(body.servers.map(server => server.address)).toContain(PENDING);
    });

    test("managers can block a server", async () => {
        const res = await emit(socket, "changeNetworkServerStatus", auth(ADMIN, { address: VERIFIED, status: "blocked" }), 3000);

        expect(res).toEqual({ error: null });
        expect(await waitUntil(async () => await status(VERIFIED) === "blocked")).toBe(true);
        expect(await status(BLOCKED)).toBe("blocked");

        const body = await (await request("/servers")).json();
        expect(body.servers.map(server => server.address)).not.toContain(VERIFIED);

        const list = await emit(socket, "getNetworkServers", auth(ADMIN), 3000);
        expect(list.servers.find(server => server.address === VERIFIED).status).toBe("blocked");
    });
});
