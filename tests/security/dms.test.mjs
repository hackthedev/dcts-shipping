import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { queryDatabase } from "../../modules/functions/mysql/mysql.mjs";
import { ADMIN, OTHER, USER, auth, emit, openSocket, removeFixtures, seedFixtures } from "./helpers.mjs";

const ROOM = "300000000001";
let socket;
let adminMessageId;

function dm(member, text, extra = {}, author = member) {
    return auth(member, {
        payload: { data: { roomId: ROOM, author: { id: author.id }, message: text }, ...extra }
    });
}

async function cleanup() {
    await queryDatabase(`DELETE FROM inbox WHERE type = 'dm' AND targetId IN (?, ?) AND JSON_VALUE(data, '$.roomId') = ?`, [ADMIN.id, USER.id, ROOM]);
    await queryDatabase(`DELETE FROM dms WHERE roomId = ?`, [ROOM]);
    await queryDatabase(`DELETE FROM dm_room_participants WHERE roomId = ?`, [ROOM]);
    await queryDatabase(`DELETE FROM dm_rooms WHERE roomId = ?`, [ROOM]);
}

beforeAll(async () => {
    seedFixtures();
    await cleanup();
    await queryDatabase(`INSERT INTO dm_rooms (roomId, title, creatorId) VALUES (?, ?, ?)`, [ROOM, "Security Test", ADMIN.id]);
    await queryDatabase(`INSERT INTO dm_room_participants (roomId, memberId) VALUES (?, ?), (?, ?)`, [ROOM, ADMIN.id, ROOM, USER.id]);
    socket = await openSocket();
});

afterAll(async () => {
    await cleanup();
    await removeFixtures();
});

describe("DM room access", () => {
    test("participants can join", async () => {
        const res = await emit(socket, "joinDmRoom", auth(USER, { roomId: ROOM }), 4000);
        expect(res?.error).toBeNull();
    });

    test("outsiders cannot join", async () => {
        const res = await emit(socket, "joinDmRoom", auth(OTHER, { roomId: ROOM }), 4000);
        expect(res?.error).toBe("unauthorized");
    });

    test("outsiders cannot send", async () => {
        const res = await emit(socket, "sendDmMessage", dm(OTHER, "intruder"), 4000);
        expect(res?.error).toBe("unauthorized");

        const rows = await queryDatabase(`SELECT messageId FROM dms WHERE roomId = ? AND authorId = ?`, [ROOM, OTHER.id]);
        expect(rows.length).toBe(0);
    });
});

describe("DM authorship", () => {
    test("participants can send", async () => {
        const res = await emit(socket, "sendDmMessage", dm(ADMIN, "hello from admin"), 4000);
        expect(res?.error).toBeNull();
        expect(res.payload.data.author.id).toBe(ADMIN.id);

        const rows = await queryDatabase(`SELECT messageId FROM dms WHERE roomId = ? AND authorId = ?`, [ROOM, ADMIN.id]);
        expect(rows.length).toBe(1);
        adminMessageId = rows[0].messageId;
    });

    test("the author is always the sender", async () => {
        const res = await emit(socket, "sendDmMessage", dm(USER, "spoofed author", {}, ADMIN), 4000);
        expect(res?.error).toBeNull();
        expect(res.payload.data.author.id).toBe(USER.id);

        const rows = await queryDatabase(`SELECT authorId FROM dms WHERE roomId = ? AND message LIKE ?`, [ROOM, "%spoofed author%"]);
        expect(rows.length).toBe(1);
        expect(String(rows[0].authorId)).toBe(USER.id);
    });

    test("messages of other members cannot be edited", async () => {
        const res = await emit(socket, "sendDmMessage", dm(USER, "edited by someone else", { messageEditId: String(adminMessageId) }), 4000);
        expect(res?.error).toBe("unauthorized");

        const rows = await queryDatabase(`SELECT message FROM dms WHERE messageId = ?`, [adminMessageId]);
        expect(rows[0].message).toContain("hello from admin");
    });

    test("authors can edit their own message", async () => {
        const res = await emit(socket, "sendDmMessage", dm(ADMIN, "edited by the author", { messageEditId: String(adminMessageId) }), 4000);
        expect(res?.error).toBeNull();
    });
});
