import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import {
    ADMIN, CHANNEL_OPEN, CHANNEL_PRIVATE, NO_RESPONSE, OTHER, USER,
    auth, emit, openSocket, removeFixtures, seedFixtures, waitForEvent
} from "../security/helpers.mjs";
import { messageRow, sendMessage, sleep, unique } from "./messages-helpers.mjs";

let adminSocket;
let userSocket;
let otherSocket;

beforeAll(async () => {
    seedFixtures();
    adminSocket = await openSocket({ member: ADMIN });
    userSocket = await openSocket({ member: USER });
    otherSocket = await openSocket({ member: OTHER });
});

afterAll(async () => {
    await removeFixtures();
});

describe("deleteMessage", () => {
    test("the author can delete a message", async () => {
        const created = await sendMessage(userSocket, USER, CHANNEL_OPEN, unique("delete-own"));
        const otherGets = waitForEvent(otherSocket, "receiveDeleteMessage", id => id === created.messageId, 4000);

        const res = await emit(userSocket, "deleteMessage", auth(USER, { messageId: created.messageId }), 4000);
        expect(res).toEqual({ error: null });
        expect(await otherGets).toBe(created.messageId);
        expect(await messageRow(created.messageId)).toBeNull();

        const log = await emit(otherSocket, "getChatlog", auth(OTHER, { channelId: CHANNEL_OPEN, index: -1 }), 4000);
        expect(log.data.some(entry => entry.messageId === created.messageId)).toBe(false);
    });

    test("other members cannot delete a message", async () => {
        const created = await sendMessage(userSocket, USER, CHANNEL_OPEN, unique("delete-foreign"));
        const adminGets = waitForEvent(adminSocket, "receiveDeleteMessage", id => id === created.messageId, 500);

        const res = await emit(otherSocket, "deleteMessage", auth(OTHER, { messageId: created.messageId }), 4000);
        expect(res?.error).toBe("Unauthorized or not message author");
        expect(await adminGets).toBe(NO_RESPONSE);

        const row = await messageRow(created.messageId);
        expect(row).not.toBeNull();
        expect(row.authorId).toBe(USER.id);
    });

    test("members with manageMessages can delete any message", async () => {
        const created = await sendMessage(userSocket, USER, CHANNEL_OPEN, unique("delete-admin"));
        const userGets = waitForEvent(userSocket, "receiveDeleteMessage", id => id === created.messageId, 4000);

        const res = await emit(adminSocket, "deleteMessage", auth(ADMIN, { messageId: created.messageId }), 4000);
        expect(res).toEqual({ error: null });
        expect(await userGets).toBe(created.messageId);
        expect(await messageRow(created.messageId)).toBeNull();
    });

    test("messages in private channels cannot be deleted by outsiders", async () => {
        const created = await sendMessage(adminSocket, ADMIN, CHANNEL_PRIVATE, unique("delete-private"));

        const res = await emit(userSocket, "deleteMessage", auth(USER, { messageId: created.messageId }), 4000);
        expect(res?.error).toBe("Unauthorized or not message author");
        expect(await messageRow(created.messageId)).not.toBeNull();
    });

    test("a missing message id is rejected", async () => {
        const res = await emit(userSocket, "deleteMessage", auth(USER), 4000);
        expect(res?.error).toBe("Missing message id");
    });

    test("an unknown message id is rejected for regular members", async () => {
        const res = await emit(userSocket, "deleteMessage", auth(USER, { messageId: "100000000009" }), 4000);
        expect(res?.error).toBe("Unauthorized or not message author");
    });

    test("a wrong token gets no response and deletes nothing", async () => {
        const created = await sendMessage(userSocket, USER, CHANNEL_OPEN, unique("delete-badtoken"));

        const res = await emit(userSocket, "deleteMessage", { id: USER.id, token: OTHER.token, messageId: created.messageId }, 500);
        expect(res).toBe(NO_RESPONSE);
        await sleep(100);
        expect(await messageRow(created.messageId)).not.toBeNull();
    });
});
