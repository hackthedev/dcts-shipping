import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { serverconfig } from "../../modules/functions/init/config.mjs";
import { queryDatabase } from "../../modules/functions/mysql/mysql.mjs";
import {
    ADMIN, CHANNEL_OPEN, CHANNEL_PRIVATE, DEFAULT_ROLE, NO_RESPONSE, OTHER, USER,
    auth, emit, openSocket, removeFixtures, seedFixtures
} from "../security/helpers.mjs";
import { message, sendMessage, storedMessage, unique, until } from "./messages-helpers.mjs";

const PAGE_MARKER = `page-${Date.now()}`;
const PAGE_BASE = Date.now() - 60 * 60 * 1000;
const PAGE_TOTAL = 55;

let adminSocket;
let userSocket;
let otherSocket;

const PAGE_PREFIX = `7${String(Date.now()).slice(-8)}`;
const pageIds = Array.from({ length: PAGE_TOTAL }, (_, index) => `${PAGE_PREFIX}${String(index).padStart(3, "0")}`);

async function removeRows() {
    await queryDatabase(`DELETE FROM messages WHERE room IN (?, ?)`, [CHANNEL_OPEN, CHANNEL_PRIVATE]);
    await queryDatabase(`DELETE FROM message_logs WHERE room IN (?, ?)`, [CHANNEL_OPEN, CHANNEL_PRIVATE]);
}

async function insertPageRows() {
    for (let index = 0; index < PAGE_TOTAL; index++) {
        const createdAt = PAGE_BASE + index;
        const body = {
            author: { id: USER.id }, message: `<p>${PAGE_MARKER}-${index}</p>`, group: "0", category: "0", channel: CHANNEL_OPEN,
            timestamp: createdAt, messageId: pageIds[index], reply: { messageId: null }
        };
        await queryDatabase(
            `INSERT INTO messages (createdAt, authorId, messageId, message, room) VALUES (?, ?, ?, ?, ?)`,
            [createdAt, USER.id, pageIds[index], JSON.stringify(body), CHANNEL_OPEN]
        );
    }
}

beforeAll(async () => {
    seedFixtures();
    await removeRows();
    await insertPageRows();
    adminSocket = await openSocket({ member: ADMIN });
    userSocket = await openSocket({ member: USER });
    otherSocket = await openSocket({ member: OTHER });
}, 20000);

afterAll(async () => {
    await removeRows();
    await removeFixtures();
});

describe("getChatlog paging", () => {
    test("index -1 returns the newest 50 messages", async () => {
        const res = await emit(userSocket, "getChatlog", auth(USER, { channelId: CHANNEL_OPEN, index: -1 }), 8000);
        expect(res?.error).toBeUndefined();
        expect(res.type).toBe("text");
        expect(res.data).toHaveLength(50);

        const ids = res.data.map(entry => entry.messageId).sort();
        expect(ids).toEqual(pageIds.slice(5).sort());
    }, 12000);

    test("an index returns only messages created before it", async () => {
        const res = await emit(userSocket, "getChatlog", auth(USER, { channelId: CHANNEL_OPEN, index: PAGE_BASE + 5 }), 8000);
        expect(res.data.map(entry => entry.messageId).sort()).toEqual(pageIds.slice(0, 5).sort());
        expect(res.data.every(entry => entry.timestamp < PAGE_BASE + 5)).toBe(true);
    }, 12000);

    test("an index before the first message returns nothing", async () => {
        const res = await emit(userSocket, "getChatlog", auth(USER, { channelId: CHANNEL_OPEN, index: PAGE_BASE }), 8000);
        expect(res.data).toEqual([]);
        expect(res.type).toBe("text");
    });
});

describe("getChatlog", () => {
    test("messages come back with a resolved author and without secrets", async () => {
        const marker = unique("chatlog");
        const created = await sendMessage(userSocket, USER, CHANNEL_OPEN, marker);

        const res = await emit(otherSocket, "getChatlog", auth(OTHER, { channelId: CHANNEL_OPEN, index: -1 }), 8000);
        const entry = res.data.find(item => item.messageId === created.messageId);
        expect(entry).toBeDefined();
        expect(entry.message).toContain(marker);
        expect(entry.room).toBe(CHANNEL_OPEN);
        expect(entry.author.id).toBe(USER.id);
        expect(entry.author.name).toBe(USER.name);
        expect(entry.reactions).toEqual({});

        const serialized = JSON.stringify(res.data);
        expect(serialized).not.toContain(USER.token);
        expect(serialized).not.toContain("stored-password-hash");
    }, 12000);

    test("private channels are only readable with access", async () => {
        const marker = unique("chatlog-private");
        const created = await sendMessage(adminSocket, ADMIN, CHANNEL_PRIVATE, marker);

        const denied = await emit(userSocket, "getChatlog", auth(USER, { channelId: CHANNEL_PRIVATE, index: -1 }), 4000);
        expect(denied).toEqual({ type: "error", error: "denied" });

        const allowed = await emit(adminSocket, "getChatlog", auth(ADMIN, { channelId: CHANNEL_PRIVATE, index: -1 }), 4000);
        expect(allowed.type).toBe("text");
        expect(allowed.data.map(entry => entry.messageId)).toContain(created.messageId);
    });

    test("viewChannel alone is not enough without viewChannelHistory", async () => {
        const permissions = serverconfig.groups["0"].channels.categories["0"].channel[CHANNEL_OPEN].permissions[DEFAULT_ROLE];
        permissions.viewChannelHistory = 0;

        try {
            const denied = await emit(userSocket, "getChatlog", auth(USER, { channelId: CHANNEL_OPEN, index: -1 }), 4000);
            expect(denied).toEqual({ type: "error", error: "denied" });

            const allowed = await emit(adminSocket, "getChatlog", auth(ADMIN, { channelId: CHANNEL_OPEN, index: -1 }), 8000);
            expect(allowed.data).toBeArray();
        } finally {
            permissions.viewChannelHistory = 1;
        }

        const restored = await emit(userSocket, "getChatlog", auth(USER, { channelId: CHANNEL_OPEN, index: -1 }), 8000);
        expect(restored.data).toBeArray();
    }, 20000);

    test("a wrong token gets no response", async () => {
        const res = await emit(userSocket, "getChatlog", { id: USER.id, token: OTHER.token, channelId: CHANNEL_OPEN, index: -1 }, 600);
        expect(res).toBe(NO_RESPONSE);
    });
});

describe("resolveMessage", () => {
    test("a message is resolved with author, room and channel name", async () => {
        const marker = unique("resolve");
        const created = await sendMessage(userSocket, USER, CHANNEL_OPEN, marker);

        const res = await emit(otherSocket, "resolveMessage", auth(OTHER, { messageId: created.messageId }), 4000);
        expect(res.error).toBeUndefined();
        expect(res.messageId).toBe(created.messageId);
        expect(res.message).toContain(marker);
        expect(res.room).toBe(CHANNEL_OPEN);
        expect(res.channelName).toBe("sec-open");
        expect(res.author.id).toBe(USER.id);
        expect(res.author.name).toBe(USER.name);
        expect(res.reactions).toEqual({});
        expect(JSON.stringify(res)).not.toContain(USER.token);
    });

    test("the replied message is resolved too", async () => {
        const original = await sendMessage(adminSocket, ADMIN, CHANNEL_OPEN, unique("resolve-original"));
        const reply = await sendMessage(userSocket, USER, CHANNEL_OPEN, unique("resolve-reply"), { replyMsgId: original.messageId });

        const res = await emit(userSocket, "resolveMessage", auth(USER, { messageId: reply.messageId }), 4000);
        expect(res.messageId).toBe(reply.messageId);
        expect(res.reply.messageId).toBe(original.messageId);
        expect(res.reply.message).toBe(original.message);
        expect(res.reply.author.id).toBe(ADMIN.id);
    });

    test("messages in private channels are only resolved with access", async () => {
        const marker = unique("resolve-private");
        const created = await sendMessage(adminSocket, ADMIN, CHANNEL_PRIVATE, marker);

        const denied = await emit(userSocket, "resolveMessage", auth(USER, { messageId: created.messageId }), 4000);
        expect(denied).toEqual({ error: "You dont have permission to resolve the message", message: null });

        const allowed = await emit(adminSocket, "resolveMessage", auth(ADMIN, { messageId: created.messageId }), 4000);
        expect(allowed.message).toContain(marker);
    });

    test("a missing or malformed id is rejected", async () => {
        const expected = { error: "Message ID is required and needs to be a string or number", message: null };
        expect(await emit(userSocket, "resolveMessage", auth(USER), 4000)).toEqual(expected);
        expect(await emit(userSocket, "resolveMessage", auth(USER, { messageId: { id: "1" } }), 4000)).toEqual(expected);
    });

    test("an unknown id is reported as not found", async () => {
        const res = await emit(userSocket, "resolveMessage", auth(USER, { messageId: "100000000009" }), 4000);
        expect(res).toEqual({ error: "The message wasnt found", message: null });
    });

    test("a wrong token gets no response", async () => {
        const created = await sendMessage(userSocket, USER, CHANNEL_OPEN, unique("resolve-badtoken"));
        const res = await emit(userSocket, "resolveMessage", { id: USER.id, token: OTHER.token, messageId: created.messageId }, 600);
        expect(res).toBe(NO_RESPONSE);
    });
});

describe("getMessageLogs", () => {
    test("members with manageMessages see earlier versions of an edited message", async () => {
        const originalText = unique("logs-original");
        const editedText = unique("logs-edited");
        const created = await sendMessage(userSocket, USER, CHANNEL_OPEN, originalText);

        const edit = await emit(userSocket, "messageSend", message(USER, CHANNEL_OPEN, editedText, { editedMsgId: created.messageId }), 4000);
        expect(edit).toEqual({ error: null });
        expect(await until(async () => (await storedMessage(created.messageId))?.message.includes(editedText))).toBe(true);

        const res = await emit(adminSocket, "getMessageLogs", auth(ADMIN, { msgId: created.messageId }), 4000);
        expect(res.type).toBe("success");
        expect(res.error).toBeNull();
        expect(res.logs).toHaveLength(1);
        expect(res.logs[0].messageId).toBe(created.messageId);
        expect(res.logs[0].authorId).toBe(USER.id);
        expect(res.logs[0].room).toBe(CHANNEL_OPEN);
        expect(res.logs[0].message).toContain(originalText);
        expect(res.logs[0].message).not.toContain(editedText);

        const denied = await emit(userSocket, "getMessageLogs", auth(USER, { msgId: created.messageId }), 4000);
        expect(denied).toEqual({ type: "error", data: null, error: "Missing permissions: manageMessages" });
    });

    test("a message without edits has no logs", async () => {
        const created = await sendMessage(userSocket, USER, CHANNEL_OPEN, unique("logs-none"));
        const res = await emit(adminSocket, "getMessageLogs", auth(ADMIN, { msgId: created.messageId }), 4000);
        expect(res.type).toBe("success");
        expect(res.logs).toEqual([]);
    });

    test("a wrong token gets no response", async () => {
        const res = await emit(adminSocket, "getMessageLogs", { id: ADMIN.id, token: USER.token, msgId: "100000000009" }, 600);
        expect(res).toBe(NO_RESPONSE);
    });
});
