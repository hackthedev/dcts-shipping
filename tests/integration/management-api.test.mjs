import crypto from "node:crypto";
import {afterAll, beforeAll, describe, expect, test} from "bun:test";
import {startManagementApi} from "../../modules/functions/init/management.mjs";
import {queryDatabase} from "../../modules/functions/mysql/mysql.mjs";

const managementToken = "integration-management-token-123456789";
const testServerId = `management_test_${Date.now()}_${crypto.randomInt(1000, 9999)}`;
const testMemberId = `9${String(Date.now()).slice(-11)}`;
const outsideMemberId = `8${String(Date.now()).slice(-11)}`;

let api;
let fakeCaddy;
let fakeWorkers;
let customRoleId;

function authHeaders(extra = {}) {
    return {
        Authorization: `Bearer ${managementToken}`,
        "Content-Type": "application/json",
        ...extra,
    };
}

async function request(pathname, {method = "GET", body} = {}) {
    const response = await fetch(`${api.url}${pathname}`, {
        method,
        headers: authHeaders(),
        body: body === undefined ? undefined : JSON.stringify(body),
    });
    const text = await response.text();
    return {
        response,
        body: text ? JSON.parse(text) : null,
    };
}

beforeAll(async () => {
    fakeWorkers = {
        calls: [],
        getStatus(serverId) {
            return {
                running: false,
                ready: false,
                starting: false,
                serverId,
            };
        },
        async start(server) {
            this.calls.push(["start", String(server.id)]);
            return {running: true, ready: true};
        },
        async stop(serverId) {
            this.calls.push(["stop", String(serverId)]);
            return {running: false, stopped: true};
        },
        async restart(serverId) {
            this.calls.push(["restart", String(serverId)]);
            return {running: true, ready: true};
        },
        async reload(serverId) {
            this.calls.push(["reload", String(serverId)]);
            return {running: false, reloaded: false};
        },
        async reloadAll() {
            return [];
        },
        async request(serverId, message) {
            this.calls.push([message.action, serverId, message.memberId]);
            return {connections: 1};
        },
    };

    fakeCaddy = {
        enabled: false,
        available: false,
        calls: [],
        getServerConfigId(serverId) {
            return `server-${serverId}`;
        },
        async syncServer(server) {
            this.calls.push(["sync", String(server.id), server.url]);
            return {enabled: false, available: false, configured: false};
        },
        async removeServer(serverId) {
            this.calls.push(["remove", String(serverId)]);
            return {enabled: false, available: false, removed: false};
        },
        async getServerRoute() {
            return null;
        },
        async reload() {
            return {enabled: false, reloaded: false};
        },
    };

    api = await startManagementApi({
        workerManager: fakeWorkers,
        caddyManager: fakeCaddy,
        token: managementToken,
        logCredentials: false,
    });

    const staleServers = await queryDatabase(
        "SELECT id FROM servers WHERE id LIKE 'management_test_%'",
    );
    for (const staleServer of staleServers) {
        await request(`/api/servers/${staleServer.id}`, {method: "DELETE"});
    }
});

afterAll(async () => {
    await request(`/api/servers/${testServerId}`, {method: "DELETE"}).catch(() => null);
    await queryDatabase("DELETE FROM role_members WHERE memberId = ?", [testMemberId]);
    await queryDatabase("DELETE FROM members WHERE id = ?", [testMemberId]);
    await queryDatabase("DELETE FROM role_members WHERE memberId = ?", [outsideMemberId]);
    await queryDatabase("DELETE FROM members WHERE id = ?", [outsideMemberId]);
    await api?.close();
});

describe("Management servers", () => {
    test("returns the server-role permission definitions", async () => {
        const result = await request("/api/permissions");

        expect(result.response.status).toBe(200);
        expect(result.body.readMessages.type).toBe("checkbox");
        expect(result.body.maxUpload.type).toBe("int");
    });

    test("creates and lists a server without starting a worker", async () => {
        const created = await request("/api/servers", {
            method: "POST",
            body: {
                id: testServerId,
                name: "Management Test",
                description: "temporary",
                start: false,
            },
        });

        expect(created.response.status).toBe(201);
        expect(created.body.server.id).toBe(testServerId);
        expect(created.body.server.name).toBe("Management Test");
        expect(created.body.server.runtime.running).toBe(false);
        expect(created.body.server.webPort).toBe(created.body.server.port);

        const welcomeMessage = await queryDatabase(
            "SELECT welcomeMessageText FROM servers WHERE id = ?",
            [testServerId],
        );
        expect(welcomeMessage[0].welcomeMessageText).toContain(
            "https://ko-fi.com/shydevil/tip",
        );
        expect(welcomeMessage[0].welcomeMessageText).not.toContain(
            "Support</b> button",
        );

        const listed = await request("/api/servers");
        expect(listed.response.status).toBe(200);
        expect(listed.body.some(server => server.id === testServerId)).toBe(true);
    });

    test("new servers allow registration without an invite by default", async () => {
        const loaded = await request(`/api/servers/${testServerId}`);
        expect(loaded.response.status).toBe(200);
        expect(loaded.body.registration_enabled).toBe(1);
        expect(loaded.body.settings.registrationEnabled).toBe(true);
    });

    test("updates server settings and keeps the persisted value", async () => {
        const patched = await request(`/api/servers/${testServerId}`, {
            method: "PATCH",
            body: {
                description: "changed by management api",
                rateLimit: 123,
                "moderation.ip.blockTor": false,
                "discovery.enabled": false,
            },
        });

        expect(patched.response.status).toBe(200);
        expect(patched.body.server.description).toBe("changed by management api");
        expect(patched.body.server.rateLimit).toBe(123);

        const loaded = await request(`/api/servers/${testServerId}`);
        expect(loaded.body.description).toBe("changed by management api");
        expect(loaded.body.rateLimit).toBe(123);
        expect(loaded.body.settings.moderation.ip.blockTor).toBe(0);
        expect(loaded.body.settings.discovery.enabled).toBe(0);
        expect(loaded.body.settings.blockTor).toBe(false);
        expect(loaded.body.settings.discoveryEnabled).toBe(false);

        const rows = await queryDatabase(
            "SELECT settingKey, value FROM serversettings WHERE serverId = ? ORDER BY settingKey",
            [testServerId],
        );
        expect(rows.map(row => [row.settingKey, JSON.parse(row.value)])).toEqual([
            ["blockTor", false],
            ["discoveryEnabled", false],
        ]);
    });

    test("accepts API aliases and database column names for the same setting", async () => {
        for (const [name, value] of [["serverinfo.pow.difficulty", 6], ["powDifficulty", 7], ["pow_difficulty", 4]]) {
            const patched = await request(`/api/servers/${testServerId}`, {
                method: "PATCH",
                body: {[name]: value},
            });
            expect(patched.response.status).toBe(200);
            const loaded = await request(`/api/servers/${testServerId}`);
            expect(loaded.body.settings.powDifficulty).toBe(value);
        }
    });

    test("rejects internal keys and invalid values before saving settings", async () => {
        for (const body of [
            {ipSecApiKey: "test"},
            {"serverinfo.pow.difficulty": 13},
            {"discovery.enabled": "invalid"},
            {"discovery.hosts": {}},
            {"instance.contact.owner": []},
        ]) {
            const result = await request(`/api/servers/${testServerId}`, {method: "PATCH", body});
            expect(result.response.status).toBe(400);
        }
    });
});

describe("Management members and roles", () => {
    beforeAll(async () => {
        await queryDatabase(
            `INSERT INTO members (id, name, onboarding)
             VALUES (?, ?, 1)
             ON DUPLICATE KEY UPDATE name = VALUES(name), onboarding = 1`,
            [testMemberId, "Management Test Member"],
        );
        await queryDatabase(
            `INSERT IGNORE INTO role_members (serverId, roleId, memberId)
             VALUES (?, '0', ?)`,
            [testServerId, testMemberId],
        );
        await queryDatabase(
            `INSERT INTO members (id, name, onboarding)
             VALUES (?, ?, 1)
             ON DUPLICATE KEY UPDATE name = VALUES(name), onboarding = 1`,
            [outsideMemberId, "Member On Another Server"],
        );
        await queryDatabase(
            `INSERT IGNORE INTO role_members (serverId, roleId, memberId)
             VALUES ('0', '0', ?)`,
            [outsideMemberId],
        );
    });

    test("lists members and creates a server role", async () => {
        const members = await request(`/api/servers/${testServerId}/members`);
        expect(members.response.status).toBe(200);
        const listedMember = members.body.find(member => member.id === testMemberId);
        expect(listedMember).toBeTruthy();
        expect(listedMember.publicKey).toBeUndefined();
        expect(members.body.some(member => member.id === outsideMemberId)).toBe(false);

        const outside = await request(
            `/api/servers/${testServerId}/members/${outsideMemberId}`,
        );
        expect(outside.response.status).toBe(404);

        const created = await request(`/api/servers/${testServerId}/roles`, {
            method: "POST",
            body: {
                name: "Management Role",
                color: "#123456",
                permissions: {
                    readMessages: 1,
                    sendMessages: 1,
                },
            },
        });

        expect(created.response.status).toBe(201);
        expect(created.body.role.info.name).toBe("Management Role");
        expect(created.body.role.permissions.readMessages).toBe(1);
        customRoleId = created.body.role.info.id;
    });

    test("moderates only members of the selected server", async () => {
        const path = `/api/servers/${testServerId}/members`;

        for (const action of ["kick", "ban", "timeout"]) {
            const outside = await request(`${path}/${outsideMemberId}/${action}`, {
                method: "POST",
                body: {minutes: 5},
            });
            expect(outside.response.status).toBe(404);
        }

        const kick = await request(`${path}/${testMemberId}/kick`, {method: "POST"});
        expect(kick.response.status).toBe(200);
        expect(fakeWorkers.calls.at(-1)).toEqual(["kick", testServerId, testMemberId]);

        const member = await request(`${path}/${testMemberId}`);
        expect(member.body.isBanned).toBe(false);
    });

    test("bans and unbans on one server without changing the global account", async () => {
        const path = `/api/servers/${testServerId}/members/${testMemberId}`;
        const ban = await request(`${path}/ban`, {method: "POST", body: {reason: "spam"}});

        expect(ban.response.status).toBe(200);
        expect((await request(path)).body.isBanned).toBe(true);

        const rows = await queryDatabase("SELECT serverId, reason FROM bans WHERE memberId = ?", [testMemberId]);
        expect(rows).toEqual([{serverId: testServerId, reason: "spam"}]);

        const unban = await request(`${path}/ban`, {method: "DELETE"});
        expect(unban.response.status).toBe(200);
        expect((await request(path)).body.isBanned).toBe(false);
    });

    test("validates, expires and removes chat timeouts", async () => {
        const path = `/api/servers/${testServerId}/members/${testMemberId}`;

        for (const minutes of [0, -1, 0.5, 10081, true]) {
            const result = await request(`${path}/timeout`, {method: "POST", body: {minutes}});
            expect(result.response.status).toBe(400);
        }

        const start = Date.now();
        const timeout = await request(`${path}/timeout`, {method: "POST", body: {minutes: 5}});
        expect(timeout.response.status).toBe(200);

        const member = await request(path);
        expect(member.body.isMuted).toBe(true);
        expect(member.body.timeoutUntil).toBeGreaterThanOrEqual(start + 300_000);
        expect(member.body.timeoutUntil).toBeLessThanOrEqual(Date.now() + 300_000);

        await queryDatabase("UPDATE mutes SET until = 1 WHERE serverId = ? AND identifier = ?", [testServerId, testMemberId]);
        expect((await request(path)).body.isMuted).toBe(false);

        await request(`${path}/timeout`, {method: "POST", body: {minutes: 10}});
        await request(`${path}/timeout`, {method: "DELETE"});
        expect((await request(path)).body.isMuted).toBe(false);
    });

    test("updates onboarding while keeping public keys read-only", async () => {
        const updated = await request(
            `/api/servers/${testServerId}/members/${testMemberId}`,
            {
                method: "PATCH",
                body: {onboarding: false},
            },
        );
        expect(updated.response.status).toBe(200);
        expect(updated.body.member.onboarding).toBe(false);

        const protectedKey = await request(
            `/api/servers/${testServerId}/members/${testMemberId}`,
            {
                method: "PATCH",
                body: {publicKey: "not-allowed"},
            },
        );
        expect(protectedKey.response.status).toBe(400);
        expect(protectedKey.body.error.code).toBe("protected_field");

        await queryDatabase(
            "UPDATE members SET publicKey = ?, isVerifiedKey = 1 WHERE id = ?",
            ["member-public-key", testMemberId],
        );
        const cleared = await request(
            `/api/servers/${testServerId}/members/${testMemberId}/public-key`,
            {method: "DELETE"},
        );
        expect(cleared.response.status).toBe(200);
        expect(cleared.body.member.publicKey).toBeNull();

        const storedKey = await queryDatabase(
            "SELECT publicKey, isVerifiedKey FROM members WHERE id = ?",
            [testMemberId],
        );
        expect(storedKey[0].publicKey).toBeNull();
        expect(Boolean(storedKey[0].isVerifiedKey)).toBe(false);

        const rejected = await request(
            `/api/servers/${testServerId}/members/${testMemberId}`,
            {
                method: "PATCH",
                body: {name: "Not allowed"},
            },
        );
        expect(rejected.response.status).toBe(400);
        expect(rejected.body.error.code).toBe("unknown_field");
    });

    test("does not remove the administrator permission from the last admin role", async () => {
        const madeAdministrator = await request(
            `/api/servers/${testServerId}/roles/${customRoleId}`,
            {
                method: "PATCH",
                body: {
                    permissions: {
                        readMessages: 1,
                        administrator: 1,
                    },
                },
            },
        );
        expect(madeAdministrator.response.status).toBe(200);

        const assigned = await request(
            `/api/servers/${testServerId}/members/${testMemberId}/roles/${customRoleId}`,
            {method: "POST"},
        );
        expect(assigned.response.status).toBe(200);

        const removed = await request(
            `/api/servers/${testServerId}/roles/${customRoleId}`,
            {
                method: "PATCH",
                body: {
                    permissions: {
                        readMessages: 1,
                    },
                },
            },
        );
        expect(removed.response.status).toBe(409);
        expect(removed.body.error.code).toBe("last_administrator");

        const builtInAdmin = await request(
            `/api/servers/${testServerId}/members/${testMemberId}/roles/1111`,
            {method: "POST"},
        );
        expect(builtInAdmin.response.status).toBe(200);

        const unassigned = await request(
            `/api/servers/${testServerId}/members/${testMemberId}/roles/${customRoleId}`,
            {method: "DELETE"},
        );
        expect(unassigned.response.status).toBe(200);
    });

    test("refuses to remove the last assigned administrator", async () => {
        const roles = await request(
            `/api/servers/${testServerId}/members/${testMemberId}/roles`,
        );
        expect(roles.body.some(role => role.id === "1111")).toBe(true);

        const removed = await request(
            `/api/servers/${testServerId}/members/${testMemberId}/roles/1111`,
            {method: "DELETE"},
        );
        expect(removed.response.status).toBe(409);
        expect(removed.body.error.code).toBe("last_administrator");
    });
});

describe("Management cleanup", () => {
    test("deletes the temporary server and all server-scoped rows", async () => {
        const deleted = await request(`/api/servers/${testServerId}`, {
            method: "DELETE",
        });
        expect(deleted.response.status).toBe(204);

        const rows = await queryDatabase(
            "SELECT id FROM servers WHERE id = ?",
            [testServerId],
        );
        const roles = await queryDatabase(
            "SELECT id FROM roles WHERE serverId = ?",
            [testServerId],
        );
        expect(rows).toEqual([]);
        expect(roles).toEqual([]);
    });

    test("deletes the temporary member account", async () => {
        const deleted = await request(`/api/members/${testMemberId}`, {
            method: "DELETE",
        });
        expect(deleted.response.status).toBe(200);

        const rows = await queryDatabase(
            "SELECT id FROM members WHERE id = ?",
            [testMemberId],
        );
        expect(rows).toEqual([]);
    });

    test("leaves no temporary management data behind", async () => {
        const servers = await queryDatabase(
            "SELECT id FROM servers WHERE id LIKE 'management_test_%'",
        );
        const members = await queryDatabase(
            "SELECT id FROM members WHERE name = 'Management Test Member'",
        );

        expect(servers).toEqual([]);
        expect(members).toEqual([]);
    });
});
