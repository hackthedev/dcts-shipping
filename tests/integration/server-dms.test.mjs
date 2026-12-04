import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { queryDatabase } from "../../modules/functions/mysql/mysql.mjs";
import { sendSystemMessage } from "../../modules/sockets/home/general.mjs";
import {
    ADMIN, MEMBERS, MOD, NO_RESPONSE, OTHER, USER,
    auth, emit, removeFixtures, seedFixtures, waitForEvent
} from "../security/helpers.mjs";
import { openMemberSocket, serverSide } from "./server-helpers.mjs";

const IDS = MEMBERS.map(member => member.id);
const MARK = `secdm-${Date.now()}`;

let adminSocket;
let userSocket;
let otherSocket;
let modSocket;
let room;
let firstMessageId;
let replyMessageId;

function placeholders(list) {
    return list.map(() => "?").join(",");
}

async function cleanup() {
    const rows = await queryDatabase(
        `SELECT DISTINCT roomId FROM dm_room_participants WHERE memberId IN (${placeholders(IDS)})
         UNION SELECT roomId FROM dm_rooms WHERE creatorId IN (${placeholders(IDS)})`,
        [...IDS, ...IDS]
    );
    const roomIds = rows.map(row => row.roomId);

    if (roomIds.length > 0) {
        await queryDatabase(`DELETE FROM dms WHERE roomId IN (${placeholders(roomIds)})`, roomIds);
        await queryDatabase(`DELETE FROM dm_room_participants WHERE roomId IN (${placeholders(roomIds)})`, roomIds);
        await queryDatabase(`DELETE FROM dm_rooms WHERE roomId IN (${placeholders(roomIds)})`, roomIds);
        await queryDatabase(`DELETE FROM dm_reads WHERE targetId IN (${placeholders(roomIds)})`, roomIds);
    }

    await queryDatabase(`DELETE FROM dms WHERE authorId IN (${placeholders(IDS)})`, IDS);
    await queryDatabase(`DELETE FROM dm_reads WHERE memberId IN (${placeholders(IDS)})`, IDS);
}

async function participants(roomId) {
    const rows = await queryDatabase(`SELECT memberId FROM dm_room_participants WHERE roomId = ?`, [roomId]);
    return rows.map(row => String(row.memberId)).sort();
}

async function roomRows(roomId) {
    return await queryDatabase(`SELECT roomId, title, creatorId FROM dm_rooms WHERE roomId = ?`, [roomId]);
}

function dm(member, roomId, text, extra = {}, data = {}) {
    return auth(member, {
        payload: { data: { roomId, author: { id: member.id }, message: text, ...data }, ...extra }
    });
}

beforeAll(async () => {
    seedFixtures();
    await cleanup();

    adminSocket = await openMemberSocket(ADMIN);
    userSocket = await openMemberSocket(USER);
    otherSocket = await openMemberSocket(OTHER);
    modSocket = await openMemberSocket(MOD);
});

afterAll(async () => {
    await cleanup();
    await removeFixtures();
});

describe("createDmRoom", () => {
    test("the request is validated", async () => {
        const missing = await emit(adminSocket, "createDmRoom", auth(ADMIN));
        const noArray = await emit(adminSocket, "createDmRoom", auth(ADMIN, { participants: USER.id }));
        const tooMany = await emit(adminSocket, "createDmRoom", auth(ADMIN, { participants: Array.from({ length: 11 }, (_, i) => String(400000000000 + i)) }));
        const wrongToken = await emit(adminSocket, "createDmRoom", { id: ADMIN.id, token: USER.token, participants: [USER.id] });

        expect(missing.error).toBe("participants array missing");
        expect(noArray.error).toBe("participants must be an array");
        expect(typeof tooMany.error).toBe("string");
        expect(wrongToken.error).toBe("unauthorized");

        const rows = await queryDatabase(`SELECT roomId FROM dm_rooms WHERE creatorId = ?`, [ADMIN.id]);
        expect(rows.length).toBe(0);
    });

    test("a member can create a room and the participants are invited", async () => {
        const invitation = waitForEvent(userSocket, "roomInvitation", () => true, 3000);
        const res = await emit(adminSocket, "createDmRoom", auth(ADMIN, { participants: [USER.id] }), 4000);

        expect(res.error).toBeNull();
        expect(res.roomId).toHaveLength(12);
        room = res.roomId;

        const rows = await roomRows(room);
        expect(rows.length).toBe(1);
        expect(String(rows[0].creatorId)).toBe(ADMIN.id);
        expect(rows[0].title).toContain(ADMIN.name);
        expect(rows[0].title).toContain(USER.name);
        expect(await participants(room)).toEqual([ADMIN.id, USER.id]);
        expect(await invitation).toEqual({ roomId: room });
    });

    test("creating the same room again returns the existing room", async () => {
        const fromAdmin = await emit(adminSocket, "createDmRoom", auth(ADMIN, { participants: [USER.id] }), 4000);
        const fromUser = await emit(userSocket, "createDmRoom", auth(USER, { participants: [ADMIN.id, ADMIN.id] }), 4000);

        expect(fromAdmin).toEqual({ error: null, roomId: room });
        expect(fromUser).toEqual({ error: null, roomId: room });

        const rows = await queryDatabase(`SELECT roomId FROM dm_rooms WHERE creatorId IN (?, ?)`, [ADMIN.id, USER.id]);
        expect(rows.length).toBe(1);
    });
});

describe("getDmRooms and joinDmRoom", () => {
    test("participants see the room with its resolved participants", async () => {
        const res = await emit(userSocket, "getDmRooms", auth(USER), 4000);

        expect(res.error).toBeNull();
        const entry = res.rooms.find(item => item.roomId === room);
        expect(entry).toBeDefined();
        expect(String(entry.creatorId)).toBe(ADMIN.id);
        expect(Object.keys(entry.participants).sort()).toEqual([ADMIN.id, USER.id]);
        expect(entry.participants[ADMIN.id].name).toBe(ADMIN.name);
        expect(entry.participants[ADMIN.id].token).toBeUndefined();
        expect(entry.participants[ADMIN.id].password).toBeUndefined();
    });

    test("other members do not see the room", async () => {
        const res = await emit(otherSocket, "getDmRooms", auth(OTHER), 4000);

        expect(res.error).toBeNull();
        expect((res.rooms ?? []).some(item => item.roomId === room)).toBe(false);
    });

    test("getDmRooms needs a valid login", async () => {
        const res = await emit(userSocket, "getDmRooms", { id: USER.id, token: ADMIN.token }, 4000);

        expect(res.error).toBe("unauthorized");
        expect(res.rooms).toBeUndefined();
    });

    test("joining puts the socket into the room", async () => {
        expect(serverSide(userSocket).rooms.has(room)).toBe(false);

        const missing = await emit(userSocket, "joinDmRoom", auth(USER), 4000);
        expect(missing.error).toBe("roomId missing");

        for (const [socket, member] of [[userSocket, USER], [adminSocket, ADMIN]]) {
            const res = await emit(socket, "joinDmRoom", auth(member, { roomId: room }), 4000);
            expect(res).toEqual({ error: null });
            expect(serverSide(socket).rooms.has(room)).toBe(true);
        }
    });
});

describe("sendDmMessage and getDmRoomMessages", () => {
    test("the payload is validated", async () => {
        const noPayload = await emit(adminSocket, "sendDmMessage", auth(ADMIN), 4000);
        const noRoom = await emit(adminSocket, "sendDmMessage", auth(ADMIN, { payload: { data: { author: { id: ADMIN.id }, message: MARK } } }), 4000);
        const badRoom = await emit(adminSocket, "sendDmMessage", dm(ADMIN, "123", MARK), 4000);
        const noAuthor = await emit(adminSocket, "sendDmMessage", auth(ADMIN, { payload: { data: { roomId: room, message: MARK } } }), 4000);
        const badEdit = await emit(adminSocket, "sendDmMessage", dm(ADMIN, room, MARK, { messageEditId: "123" }), 4000);
        const unknownEdit = await emit(adminSocket, "sendDmMessage", dm(ADMIN, room, MARK, { messageEditId: "399999999999" }), 4000);

        expect(noPayload.error).toBe("Missing message payload");
        expect(noRoom.error).toBe("roomId missing");
        expect(badRoom.error).toBe("Invalid roomId format");
        expect(typeof noAuthor.error).toBe("string");
        expect(badEdit.error).toBe("Invalid messageEditId format");
        expect(unknownEdit.error).toBe("Message not found");

        const rows = await queryDatabase(`SELECT messageId FROM dms WHERE roomId = ?`, [room]);
        expect(rows.length).toBe(0);
    });

    test("a message is stored and delivered to every participant", async () => {
        const text = `${MARK} first`;
        const forUser = waitForEvent(userSocket, "newDmMessage", data => data?.payload?.data?.message === text, 3000);
        const forOutsider = waitForEvent(otherSocket, "newDmMessage", data => data?.payload?.data?.message === text, 600);
        const res = await emit(adminSocket, "sendDmMessage", dm(ADMIN, room, text), 4000);

        expect(res.error).toBeNull();
        firstMessageId = res.payload.meta.messageId;
        expect(firstMessageId).toHaveLength(12);
        expect(res.payload.data.message).toBe(text);
        expect(res.payload.meta.author.id).toBe(ADMIN.id);
        expect(res.payload.meta.author.name).toBe(ADMIN.name);

        const rows = await queryDatabase(`SELECT authorId, roomId, message, editedAt FROM dms WHERE messageId = ?`, [firstMessageId]);
        expect(rows.length).toBe(1);
        expect(String(rows[0].authorId)).toBe(ADMIN.id);
        expect(rows[0].roomId).toBe(room);
        expect(JSON.parse(rows[0].message).data.message).toBe(text);
        expect(rows[0].editedAt).toBeNull();

        const delivered = await forUser;
        expect(delivered.payload.meta.messageId).toBe(firstMessageId);
        expect(delivered.payload.meta.author.id).toBe(ADMIN.id);
        expect(await forOutsider).toBe(NO_RESPONSE);
    });

    test("a reply carries the resolved original message", async () => {
        const text = `${MARK} reply`;
        const forAdmin = waitForEvent(adminSocket, "newDmMessage", data => data?.payload?.data?.message === text, 3000);
        const res = await emit(userSocket, "sendDmMessage", dm(USER, room, text, {}, { reply: { messageId: firstMessageId } }), 4000);

        expect(res.error).toBeNull();
        replyMessageId = res.payload.meta.messageId;
        expect(res.payload.meta.author.id).toBe(USER.id);
        expect(res.payload.meta.reply.meta.messageId).toBe(firstMessageId);
        expect(res.payload.meta.reply.data.message).toBe(`${MARK} first`);

        const delivered = await forAdmin;
        expect(delivered.payload.meta.messageId).toBe(replyMessageId);
        expect(delivered.payload.meta.reply.meta.messageId).toBe(firstMessageId);
    });

    test("editing updates the stored message and notifies the participants", async () => {
        const text = `${MARK} first edited`;
        const forUser = waitForEvent(userSocket, "newDmMessage", data => data?.payload?.data?.message === text, 3000);
        const res = await emit(adminSocket, "sendDmMessage", dm(ADMIN, room, text, { messageEditId: firstMessageId }), 4000);

        expect(res.error).toBeNull();
        expect(res.payload.messageEditId).toBe(firstMessageId);
        expect(res.payload.data.message).toBe(text);

        const rows = await queryDatabase(`SELECT messageId, message, editedAt FROM dms WHERE roomId = ? AND authorId = ?`, [room, ADMIN.id]);
        expect(rows.length).toBe(1);
        expect(rows[0].messageId).toBe(firstMessageId);
        expect(JSON.parse(rows[0].message).data.message).toBe(text);
        expect(Number(rows[0].editedAt)).toBeGreaterThan(0);

        const delivered = await forUser;
        expect(delivered.payload.messageEditId).toBe(firstMessageId);
    });

    test("participants can load the room messages", async () => {
        const res = await emit(userSocket, "getDmRoomMessages", auth(USER, { roomId: room }), 4000);

        expect(res.error).toBeNull();
        expect(Object.keys(res.messages).sort()).toEqual([firstMessageId, replyMessageId].sort());
        expect(res.messages[firstMessageId].data.message).toBe(`${MARK} first edited`);
        expect(res.messages[firstMessageId].meta.author.id).toBe(ADMIN.id);
        expect(Number(res.messages[firstMessageId].meta.editedAt)).toBeGreaterThan(0);
        expect(res.messages[replyMessageId].meta.author.id).toBe(USER.id);
        expect(res.messages[replyMessageId].meta.reply.meta.messageId).toBe(firstMessageId);
    });

    test("the timestamp only returns older messages", async () => {
        const rows = await queryDatabase(`SELECT createdAt FROM dms WHERE messageId IN (?, ?) ORDER BY createdAt ASC`, [firstMessageId, replyMessageId]);
        const oldest = Number(rows[0].createdAt);
        const newest = Number(rows[1].createdAt);
        expect(newest).toBeGreaterThan(oldest);

        const beforeAll = await emit(userSocket, "getDmRoomMessages", auth(USER, { roomId: room, timestamp: oldest }), 4000);
        const beforeNewest = await emit(userSocket, "getDmRoomMessages", auth(USER, { roomId: room, timestamp: newest }), 4000);

        expect(beforeAll).toEqual({ error: null, messages: null });
        expect(Object.keys(beforeNewest.messages)).toEqual([firstMessageId]);
    });

    test("getDmRoomMessages validates the request", async () => {
        const missing = await emit(userSocket, "getDmRoomMessages", auth(USER), 4000);
        const invalid = await emit(userSocket, "getDmRoomMessages", auth(USER, { roomId: "123" }), 4000);
        const wrongToken = await emit(userSocket, "getDmRoomMessages", { id: USER.id, token: ADMIN.token, roomId: room }, 4000);

        expect(missing.error).toBe("roomId missing");
        expect(invalid.error).toBe("Invalid roomId format");
        expect(wrongToken.error).toBe("unauthorized");
        expect(wrongToken.messages).toBeUndefined();
    });

    test("members outside the room get no messages", async () => {
        const res = await emit(otherSocket, "getDmRoomMessages", auth(OTHER, { roomId: room }), 4000);
        expect(res.messages).toBeNull();
    });
});

describe("Unread counters", () => {
    test("getAllUnread counts messages of other participants", async () => {
        const forUser = await emit(userSocket, "getAllUnread", auth(USER), 4000);
        const forAdmin = await emit(adminSocket, "getAllUnread", auth(ADMIN), 4000);

        expect(forUser.type).toBe("success");
        expect(Number(forUser.unreads[room])).toBe(1);
        expect(Number(forUser.total)).toBe(1);
        expect(Number(forAdmin.unreads[room])).toBe(1);
    });

    test("getAllUnread needs a valid login", async () => {
        const res = await emit(userSocket, "getAllUnread", { id: USER.id, token: ADMIN.token }, 4000);

        expect(res.type).toBe("error");
        expect(res.unreads).toBeUndefined();
    });

    test("markDmAsRead validates the request", async () => {
        const missing = await emit(userSocket, "markDmAsRead", auth(USER), 4000);
        const badMessage = await emit(userSocket, "markDmAsRead", auth(USER, { messageId: "123" }), 4000);
        const badRoom = await emit(userSocket, "markDmAsRead", auth(USER, { roomId: "123" }), 4000);
        const wrongToken = await emit(userSocket, "markDmAsRead", { id: USER.id, token: ADMIN.token, roomId: room }, 4000);

        expect(missing.error).toBe("messageId or roomId required");
        expect(badMessage.error).toBe("invalid messageId");
        expect(badRoom.error).toBe("invalid roomId");
        expect(wrongToken.error).toBe("unauthorized");

        const rows = await queryDatabase(`SELECT id FROM dm_reads WHERE memberId = ?`, [USER.id]);
        expect(rows.length).toBe(0);
    });

    test("marking a message as read stores its timestamp", async () => {
        const res = await emit(userSocket, "markDmAsRead", auth(USER, { messageId: firstMessageId }), 4000);
        expect(res).toEqual({ error: null });

        const message = await queryDatabase(`SELECT createdAt FROM dms WHERE messageId = ?`, [firstMessageId]);
        const reads = await queryDatabase(`SELECT targetId, lastReadAt FROM dm_reads WHERE memberId = ?`, [USER.id]);
        expect(reads.length).toBe(1);
        expect(reads[0].targetId).toBe(room);
        expect(Number(reads[0].lastReadAt)).toBe(Number(message[0].createdAt));

        const unread = await emit(userSocket, "getAllUnread", auth(USER), 4000);
        expect(unread.unreads[room]).toBeUndefined();
        expect(Number(unread.total)).toBe(0);
    });

    test("marking a room as read clears the counter of that member only", async () => {
        const res = await emit(adminSocket, "markDmAsRead", auth(ADMIN, { roomId: room }), 4000);
        expect(res).toEqual({ error: null });

        const reads = await queryDatabase(`SELECT lastReadAt FROM dm_reads WHERE memberId = ? AND targetId = ?`, [ADMIN.id, room]);
        expect(reads.length).toBe(1);

        const forAdmin = await emit(adminSocket, "getAllUnread", auth(ADMIN), 4000);
        expect(forAdmin.unreads[room]).toBeUndefined();

        const text = `${MARK} unread again`;
        const sent = await emit(adminSocket, "sendDmMessage", dm(ADMIN, room, text), 4000);
        expect(sent.error).toBeNull();

        const forUser = await emit(userSocket, "getAllUnread", auth(USER), 4000);
        const stillRead = await emit(adminSocket, "getAllUnread", auth(ADMIN), 4000);
        expect(Number(forUser.unreads[room])).toBe(1);
        expect(stillRead.unreads[room]).toBeUndefined();
    });
});

describe("DM room participants", () => {
    test("adding validates the request", async () => {
        const badRoom = await emit(adminSocket, "addDmRoomParticipant", auth(ADMIN, { roomId: "123", memberId: OTHER.id }), 4000);
        const badMember = await emit(adminSocket, "addDmRoomParticipant", auth(ADMIN, { roomId: room, memberId: "123" }), 4000);
        const wrongToken = await emit(adminSocket, "addDmRoomParticipant", { id: ADMIN.id, token: USER.token, roomId: room, memberId: OTHER.id }, 4000);

        expect(badRoom.error).toBe("invalid roomId");
        expect(badMember.error).toBe("invalid memberId");
        expect(wrongToken.error).toBe("unauthorized");
        expect(await participants(room)).toEqual([ADMIN.id, USER.id]);
    });

    test("members outside the room cannot add anybody", async () => {
        const res = await emit(modSocket, "addDmRoomParticipant", auth(MOD, { roomId: room, memberId: MOD.id }), 4000);

        expect(res.error).toBe("unauthorized");
        expect(await participants(room)).toEqual([ADMIN.id, USER.id]);
    });

    test("a participant can add a member", async () => {
        const added = waitForEvent(userSocket, "dmParticipantAdded", () => true, 3000);
        const invitation = waitForEvent(otherSocket, "roomInvitation", () => true, 3000);
        const res = await emit(adminSocket, "addDmRoomParticipant", auth(ADMIN, { roomId: room, memberId: OTHER.id }), 4000);

        expect(res).toEqual({ error: null });
        expect(await participants(room)).toEqual([ADMIN.id, USER.id, OTHER.id]);
        expect(await added).toEqual({ roomId: room, memberId: OTHER.id });
        expect(await invitation).toEqual({ roomId: room });

        const rooms = await emit(otherSocket, "getDmRooms", auth(OTHER), 4000);
        expect(rooms.rooms.some(item => item.roomId === room)).toBe(true);

        const messages = await emit(otherSocket, "getDmRoomMessages", auth(OTHER, { roomId: room }), 4000);
        expect(Object.keys(messages.messages)).toContain(firstMessageId);
    });

    test("a member cannot be added twice", async () => {
        const res = await emit(userSocket, "addDmRoomParticipant", auth(USER, { roomId: room, memberId: OTHER.id }), 4000);

        expect(res.error).toBe("already in room");
        expect(await participants(room)).toEqual([ADMIN.id, USER.id, OTHER.id]);
    });

    test("removing validates the request", async () => {
        const badRoom = await emit(adminSocket, "removeDmRoomParticipant", auth(ADMIN, { roomId: "123", memberId: OTHER.id }), 4000);
        const badMember = await emit(adminSocket, "removeDmRoomParticipant", auth(ADMIN, { roomId: room, memberId: "123" }), 4000);
        const unknownRoom = await emit(adminSocket, "removeDmRoomParticipant", auth(ADMIN, { roomId: "399999999999", memberId: OTHER.id }), 4000);
        const notInRoom = await emit(adminSocket, "removeDmRoomParticipant", auth(ADMIN, { roomId: room, memberId: MOD.id }), 4000);
        const wrongToken = await emit(adminSocket, "removeDmRoomParticipant", { id: ADMIN.id, token: USER.token, roomId: room, memberId: OTHER.id }, 4000);

        expect(badRoom.error).toBe("invalid roomId");
        expect(badMember.error).toBe("invalid memberId");
        expect(unknownRoom.error).toBe("room not found");
        expect(notInRoom.error).toBe("not in room");
        expect(wrongToken.error).toBe("unauthorized");
        expect(await participants(room)).toEqual([ADMIN.id, USER.id, OTHER.id]);
    });

    test("only the creator can remove other participants", async () => {
        const fromParticipant = await emit(userSocket, "removeDmRoomParticipant", auth(USER, { roomId: room, memberId: OTHER.id }), 4000);
        const fromOutsider = await emit(modSocket, "removeDmRoomParticipant", auth(MOD, { roomId: room, memberId: OTHER.id }), 4000);

        expect(fromParticipant.error).toBe("unauthorized");
        expect(fromOutsider.error).toBe("unauthorized");
        expect(await participants(room)).toEqual([ADMIN.id, USER.id, OTHER.id]);
    });

    test("the creator can remove a participant", async () => {
        const removed = waitForEvent(userSocket, "dmParticipantRemoved", () => true, 3000);
        const res = await emit(adminSocket, "removeDmRoomParticipant", auth(ADMIN, { roomId: room, memberId: OTHER.id }), 4000);

        expect(res).toEqual({ error: null });
        expect(await participants(room)).toEqual([ADMIN.id, USER.id]);
        expect(await removed).toEqual({ roomId: room, memberId: OTHER.id });

        const messages = await emit(otherSocket, "getDmRoomMessages", auth(OTHER, { roomId: room }), 4000);
        expect(messages.messages).toBeNull();
    });

    test("a participant can leave on their own", async () => {
        const added = await emit(userSocket, "addDmRoomParticipant", auth(USER, { roomId: room, memberId: OTHER.id }), 4000);
        expect(added).toEqual({ error: null });

        const res = await emit(otherSocket, "removeDmRoomParticipant", auth(OTHER, { roomId: room, memberId: OTHER.id }), 4000);
        expect(res).toEqual({ error: null });
        expect(await participants(room)).toEqual([ADMIN.id, USER.id]);
        expect((await roomRows(room)).length).toBe(1);
    });

    test("the room is deleted when the last participant leaves", async () => {
        const created = await emit(otherSocket, "createDmRoom", auth(OTHER, { participants: [] }), 4000);
        expect(created.error).toBeNull();
        expect(await participants(created.roomId)).toEqual([OTHER.id]);

        const joined = await emit(otherSocket, "joinDmRoom", auth(OTHER, { roomId: created.roomId }), 4000);
        expect(joined).toEqual({ error: null });

        const deleted = waitForEvent(otherSocket, "roomDeleted", () => true, 3000);
        const res = await emit(otherSocket, "removeDmRoomParticipant", auth(OTHER, { roomId: created.roomId, memberId: OTHER.id }), 4000);

        expect(res).toEqual({ error: null });
        expect(await participants(created.roomId)).toEqual([]);
        expect((await roomRows(created.roomId)).length).toBe(0);
        expect(await deleted).toEqual({ roomId: created.roomId });
    });
});

describe("deleteDmRoom", () => {
    test("the room id is required", async () => {
        const missing = await emit(adminSocket, "deleteDmRoom", auth(ADMIN), 4000);
        const wrongToken = await emit(adminSocket, "deleteDmRoom", { id: ADMIN.id, token: USER.token, roomId: room }, 4000);

        expect(missing.error).toBe("roomId missing");
        expect(wrongToken.error).toBe("unauthorized");
        expect((await roomRows(room)).length).toBe(1);
    });

    test("unknown rooms are reported", async () => {
        const res = await emit(adminSocket, "deleteDmRoom", auth(ADMIN, { roomId: "399999999999" }), 4000);
        expect(res.error).toContain("Room not found");
    });

    test("members outside the room cannot delete it", async () => {
        const res = await emit(modSocket, "deleteDmRoom", auth(MOD, { roomId: room }), 4000);

        expect(typeof res.error).toBe("string");
        expect((await roomRows(room)).length).toBe(1);
        expect(await participants(room)).toEqual([ADMIN.id, USER.id]);
    });

    test("a participant who is not the creator only leaves the room", async () => {
        const added = await emit(adminSocket, "addDmRoomParticipant", auth(ADMIN, { roomId: room, memberId: OTHER.id }), 4000);
        expect(added).toEqual({ error: null });

        const res = await emit(otherSocket, "deleteDmRoom", auth(OTHER, { roomId: room }), 4000);

        expect(res).toEqual({ error: null });
        expect((await roomRows(room)).length).toBe(1);
        expect(await participants(room)).toEqual([ADMIN.id, USER.id]);
    });

    test("the creator deletes the room for everybody", async () => {
        const deleted = waitForEvent(userSocket, "roomDeleted", () => true, 3000);
        const res = await emit(adminSocket, "deleteDmRoom", auth(ADMIN, { roomId: room }), 4000);

        expect(res).toEqual({ error: null });
        expect((await roomRows(room)).length).toBe(0);
        expect((await deleted).roomId).toBe(room);

        const rooms = await emit(userSocket, "getDmRooms", auth(USER), 4000);
        expect((rooms.rooms ?? []).some(item => item.roomId === room)).toBe(false);
    });
});

describe("System messages", () => {
    test("sendSystemMessage creates a system room and stores the message", async () => {
        const invitation = waitForEvent(otherSocket, "roomInvitation", () => true, 3000);
        const payload = await sendSystemMessage(OTHER.id, `${MARK} system one`);
        const roomId = payload.data.roomId;

        expect(roomId).toHaveLength(12);
        expect(payload.data.author).toEqual({ id: "system" });
        expect(payload.data.message[OTHER.id]).toBe(`${MARK} system one`);
        expect(payload.meta.author.name).toBe("System");
        expect(await invitation).toEqual({ roomId });

        const rooms = await roomRows(roomId);
        expect(rooms.length).toBe(1);
        expect(rooms[0].creatorId).toBe("system");
        expect(await participants(roomId)).toEqual([OTHER.id, "system"]);

        const rows = await queryDatabase(`SELECT authorId, message FROM dms WHERE roomId = ?`, [roomId]);
        expect(rows.length).toBe(1);
        expect(rows[0].authorId).toBe("system");
        expect(JSON.parse(rows[0].message).data.message[OTHER.id]).toBe(`${MARK} system one`);

        const visible = await emit(otherSocket, "getDmRooms", auth(OTHER), 4000);
        expect(visible.rooms.some(item => item.roomId === roomId)).toBe(true);
    });

    test("further system messages reuse the room and reach the joined member", async () => {
        const existing = await queryDatabase(`SELECT roomId FROM dm_rooms WHERE creatorId = 'system' AND roomId IN (SELECT roomId FROM dm_room_participants WHERE memberId = ?)`, [OTHER.id]);
        expect(existing.length).toBe(1);
        const roomId = existing[0].roomId;

        const joined = await emit(otherSocket, "joinDmRoom", auth(OTHER, { roomId }), 4000);
        expect(joined).toEqual({ error: null });

        const delivered = waitForEvent(otherSocket, "newDmMessage", data => data?.payload?.data?.roomId === roomId, 3000);
        const outsider = waitForEvent(userSocket, "newDmMessage", data => data?.payload?.data?.roomId === roomId, 600);
        const payload = await sendSystemMessage(OTHER.id, `${MARK} system two`);

        expect(payload.data.roomId).toBe(roomId);
        expect((await delivered).payload.data.message[OTHER.id]).toBe(`${MARK} system two`);
        expect(await outsider).toBe(NO_RESPONSE);

        const rows = await queryDatabase(`SELECT messageId FROM dms WHERE roomId = ?`, [roomId]);
        expect(rows.length).toBe(2);
    });

    test("sendSystemMessage needs a target and a text", async () => {
        await expect(sendSystemMessage(null, "text")).rejects.toThrow();
        await expect(sendSystemMessage(OTHER.id, "")).rejects.toThrow();
    });
});
