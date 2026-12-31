import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { queryDatabase } from "../../modules/functions/mysql/mysql.mjs";
import {
    ADMIN, CHANNEL_OPEN, NO_RESPONSE, OTHER, USER,
    auth, emit, openSocket, removeFixtures, seedFixtures, waitForEvent
} from "../security/helpers.mjs";
import { joinRoom, sendMessage, sleep, unique } from "./messages-helpers.mjs";

const HASH = "a1".repeat(32);
const SECOND_HASH = "b2".repeat(32);

let adminSocket;
let userSocket;
let otherSocket;
let target;

async function reactions(messageId) {
    return await queryDatabase(`SELECT * FROM message_reactions WHERE messageId = ? ORDER BY reactionId`, [messageId]);
}

async function removeReactions() {
    await queryDatabase(`DELETE FROM message_reactions WHERE memberId IN (?, ?, ?)`, [ADMIN.id, USER.id, OTHER.id]);
}

async function freshMessage(prefix) {
    return await sendMessage(adminSocket, ADMIN, CHANNEL_OPEN, unique(prefix));
}

beforeAll(async () => {
    seedFixtures();
    adminSocket = await openSocket({ member: ADMIN });
    userSocket = await openSocket({ member: USER });
    otherSocket = await openSocket({ member: OTHER });
    await removeReactions();
    target = await freshMessage("reaction-target");
    expect(await joinRoom(otherSocket, OTHER, CHANNEL_OPEN)).toBe(true);
});

afterAll(async () => {
    await removeReactions();
    await removeFixtures();
});

describe("addMessageReaction", () => {
    test("a reaction is stored and announced to the room", async () => {
        const updated = waitForEvent(otherSocket, "updateReactions", data => data?.messageId === target.messageId, 4000);

        const res = await emit(userSocket, "addMessageReaction", auth(USER, { messageId: target.messageId, emojiHash: HASH }), 4000);
        expect(res).toEqual({ error: null });

        const event = await updated;
        expect(event).not.toBe(NO_RESPONSE);
        expect(event.room).toBe(CHANNEL_OPEN);

        const rows = await reactions(target.messageId);
        expect(rows).toHaveLength(1);
        expect(rows[0].memberId).toBe(USER.id);
        expect(rows[0].emojiHash).toBe(HASH);

        const resolved = await emit(otherSocket, "resolveMessage", auth(OTHER, { messageId: target.messageId }), 4000);
        expect(resolved.reactions).toEqual({ [HASH]: [USER.id] });
    });

    test("the same reaction is not stored twice", async () => {
        const res = await emit(userSocket, "addMessageReaction", auth(USER, { messageId: target.messageId, emojiHash: HASH }), 4000);
        expect(res).toEqual({ error: null });
        expect(await reactions(target.messageId)).toHaveLength(1);
    });

    test("several members and emojis are listed in the chat log", async () => {
        expect(await emit(otherSocket, "addMessageReaction", auth(OTHER, { messageId: target.messageId, emojiHash: HASH }), 4000)).toEqual({ error: null });
        expect(await emit(otherSocket, "addMessageReaction", auth(OTHER, { messageId: target.messageId, emojiHash: SECOND_HASH }), 4000)).toEqual({ error: null });

        const log = await emit(userSocket, "getChatlog", auth(USER, { channelId: CHANNEL_OPEN, index: -1 }), 4000);
        const entry = log.data.find(item => item.messageId === target.messageId);
        expect(entry.reactions[HASH].sort()).toEqual([USER.id, OTHER.id].sort());
        expect(entry.reactions[SECOND_HASH]).toEqual([OTHER.id]);
    });

    test("default emojis may use a short identifier", async () => {
        const created = await freshMessage("reaction-default");

        const res = await emit(userSocket, "addMessageReaction", auth(USER, { messageId: created.messageId, emojiHash: "1f600", default: true }), 4000);
        expect(res).toEqual({ error: null });

        const rows = await reactions(created.messageId);
        expect(rows).toHaveLength(1);
        expect(rows[0].emojiHash).toBe("1f600");
    });

    test("an invalid emoji hash is rejected", async () => {
        const created = await freshMessage("reaction-invalid");

        const res = await emit(userSocket, "addMessageReaction", auth(USER, { messageId: created.messageId, emojiHash: "short" }), 4000);
        expect(res?.error).toBe("Invalid emoji hash");
        expect(await reactions(created.messageId)).toHaveLength(0);
    });

    test("missing parameters are rejected", async () => {
        const created = await freshMessage("reaction-missing");

        expect((await emit(userSocket, "addMessageReaction", auth(USER, { emojiHash: HASH }), 4000))?.error).toBe("Missing message id");
        expect((await emit(userSocket, "addMessageReaction", auth(USER, { messageId: created.messageId }), 4000))?.error).toBe("Missing emoji id");
        expect(await reactions(created.messageId)).toHaveLength(0);
    });

    test("an unknown message is rejected", async () => {
        const res = await emit(userSocket, "addMessageReaction", auth(USER, { messageId: "100000000009", emojiHash: HASH }), 4000);
        expect(res?.error).toBe("Message 100000000009 not found");
        expect(await reactions("100000000009")).toHaveLength(0);
    });

    test("a wrong token gets no response and stores nothing", async () => {
        const created = await freshMessage("reaction-badtoken");

        const res = await emit(userSocket, "addMessageReaction", { id: USER.id, token: OTHER.token, messageId: created.messageId, emojiHash: HASH }, 500);
        expect(res).toBe(NO_RESPONSE);
        await sleep(100);
        expect(await reactions(created.messageId)).toHaveLength(0);
    });
});

describe("removeMessageReaction", () => {
    test("a member cannot remove the reaction of someone else", async () => {
        const created = await freshMessage("reaction-foreign");
        expect(await emit(userSocket, "addMessageReaction", auth(USER, { messageId: created.messageId, emojiHash: HASH }), 4000)).toEqual({ error: null });

        await emit(otherSocket, "removeMessageReaction", auth(OTHER, { messageId: created.messageId, emojiHash: HASH }), 4000);

        const rows = await reactions(created.messageId);
        expect(rows).toHaveLength(1);
        expect(rows[0].memberId).toBe(USER.id);
    });

    test("a member can remove the own reaction", async () => {
        const created = await freshMessage("reaction-remove");
        expect(await emit(userSocket, "addMessageReaction", auth(USER, { messageId: created.messageId, emojiHash: HASH }), 4000)).toEqual({ error: null });
        expect(await emit(otherSocket, "addMessageReaction", auth(OTHER, { messageId: created.messageId, emojiHash: HASH }), 4000)).toEqual({ error: null });

        const updated = waitForEvent(otherSocket, "updateReactions", data => data?.messageId === created.messageId, 4000);
        const res = await emit(userSocket, "removeMessageReaction", auth(USER, { messageId: created.messageId, emojiHash: HASH }), 4000);
        expect(res).toEqual({ error: null });
        expect(await updated).not.toBe(NO_RESPONSE);

        const rows = await reactions(created.messageId);
        expect(rows).toHaveLength(1);
        expect(rows[0].memberId).toBe(OTHER.id);

        const resolved = await emit(otherSocket, "resolveMessage", auth(OTHER, { messageId: created.messageId }), 4000);
        expect(resolved.reactions).toEqual({ [HASH]: [OTHER.id] });
    });

    test("missing parameters are rejected", async () => {
        expect((await emit(userSocket, "removeMessageReaction", auth(USER, { emojiHash: HASH }), 4000))?.error).toBe("Missing message id");
        expect((await emit(userSocket, "removeMessageReaction", auth(USER, { messageId: target.messageId }), 4000))?.error).toBe("Missing emoji id");
    });

    test("an unknown message is rejected", async () => {
        const res = await emit(userSocket, "removeMessageReaction", auth(USER, { messageId: "100000000009", emojiHash: HASH }), 4000);
        expect(res?.error).toBe("Message 100000000009 not found");
    });

    test("a wrong token gets no response and removes nothing", async () => {
        const before = await reactions(target.messageId);
        expect(before.length).toBeGreaterThan(0);

        const res = await emit(userSocket, "removeMessageReaction", { id: USER.id, token: OTHER.token, messageId: target.messageId, emojiHash: HASH }, 500);
        expect(res).toBe(NO_RESPONSE);
        await sleep(100);
        expect(await reactions(target.messageId)).toHaveLength(before.length);
    });
});
