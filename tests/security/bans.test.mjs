import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { queryDatabase } from "../../modules/functions/mysql/mysql.mjs";
import { getSocketIp } from "../../modules/functions/chat/main.mjs";
import { io } from "../../modules/functions/init/sockets.mjs";
import {
    ADMIN, CHANNEL_OPEN, NO_RESPONSE, OTHER, USER,
    auth, emit, openSocket, removeFixtures, seedFixtures
} from "./helpers.mjs";

const MARKER = `banned-content-${Date.now()}`;
const FUTURE = Date.now() + 60 * 60 * 1000;
let socket;

async function until(check, timeout = 3000) {
    const end = Date.now() + timeout;
    while (Date.now() < end) {
        if (await check()) return true;
        await new Promise(resolve => setTimeout(resolve, 50));
    }
    return false;
}

async function removeBans() {
    await queryDatabase(`DELETE FROM bans WHERE issuerId = ?`, ["security-test"]);
}

beforeAll(async () => {
    seedFixtures();
    await removeBans();
    socket = await openSocket();

    const sent = await emit(socket, "messageSend", {
        author: { id: USER.id }, token: USER.token, message: MARKER, group: "0", category: "0", channel: CHANNEL_OPEN
    }, 4000);
    expect(sent?.error).toBeNull();

    const stored = await until(async () => (await queryDatabase(`SELECT messageId FROM messages WHERE room = ? AND message LIKE ?`, [CHANNEL_OPEN, `%${MARKER}%`])).length > 0);
    expect(stored).toBe(true);

    await queryDatabase(`INSERT INTO bans (memberId, issuerId, reason, until) VALUES (?, ?, ?, ?)`, [USER.id, "security-test", "test", FUTURE]);
});

afterAll(async () => {
    await removeBans();
    await removeFixtures();
});

describe("Messages of banned members", () => {
    test("regular members do not see author or content", async () => {
        const res = await emit(socket, "getChatlog", auth(OTHER, { channelId: CHANNEL_OPEN, index: -1 }), 4000);
        expect(res?.data).toBeArray();
        expect(res.data.length).toBeGreaterThan(0);

        const serialized = JSON.stringify(res.data);
        expect(serialized).not.toContain(MARKER);
        expect(serialized).not.toContain(USER.id);
        expect(serialized).not.toContain(USER.name);
    });

    test("members with viewAnonymousMessages still see them", async () => {
        const res = await emit(socket, "getChatlog", auth(ADMIN, { channelId: CHANNEL_OPEN, index: -1 }), 4000);
        const message = res?.data?.find(entry => String(entry.message).includes(MARKER));

        expect(message).toBeDefined();
        expect(message.author.id).toBe(USER.id);
    });

    test("the banned member is locked out", async () => {
        const res = await emit(socket, "getChatlog", auth(USER, { channelId: CHANNEL_OPEN, index: -1 }), 600);
        expect(res).toBe(NO_RESPONSE);
    });
});

describe("IP bans on password login", () => {
    test("a banned ip cannot log in", async () => {
        const loginSocket = await openSocket();
        const ip = getSocketIp(io.sockets.sockets.get(loginSocket.id));
        await queryDatabase(`INSERT INTO bans (memberId, ip, issuerId, reason, until) VALUES (?, ?, ?, ?, ?)`, [`ip-${Date.now()}`, ip, "security-test", "test", FUTURE]);

        const res = await emit(loginSocket, "userLogin", { loginName: "nobody", password: "wrong" }, 4000);
        expect(res?.error).toBe("You've been temporarily banned. Please try again later");

        await queryDatabase(`DELETE FROM bans WHERE ip = ? AND issuerId = ?`, [ip, "security-test"]);
    });

    test("an expired ip ban is removed and the login continues", async () => {
        const loginSocket = await openSocket();
        const ip = getSocketIp(io.sockets.sockets.get(loginSocket.id));
        await queryDatabase(`INSERT INTO bans (memberId, ip, issuerId, reason, until) VALUES (?, ?, ?, ?, ?)`, [`ip-${Date.now()}`, ip, "security-test", "test", Date.now() - 1000]);

        const res = await emit(loginSocket, "userLogin", { loginName: "nobody", password: "wrong" }, 4000);
        expect(res).not.toBe(NO_RESPONSE);
        expect(res?.error).not.toBe("You've been temporarily banned. Please try again later");

        const rows = await queryDatabase(`SELECT memberId FROM bans WHERE ip = ?`, [ip]);
        expect(rows.length).toBe(0);
    });
});
