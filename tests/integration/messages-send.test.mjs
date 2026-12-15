import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { queryDatabase } from "../../modules/functions/mysql/mysql.mjs";
import { getMentionIdsFromText } from "../../modules/sockets/messageSend.mjs";
import {
    ADMIN, CHANNEL_OPEN, CHANNEL_PRIVATE, NO_RESPONSE, OTHER, USER,
    auth, emit, openSocket, removeFixtures, seedFixtures, waitForEvent
} from "../security/helpers.mjs";
import { joinRoom, message, messageRow, rowsContaining, sendMessage, sleep, storedMessage, unique, until } from "./messages-helpers.mjs";

let adminSocket;
let userSocket;
let otherSocket;

async function removeLogs() {
    await queryDatabase(`DELETE FROM message_logs WHERE room IN (?, ?)`, [CHANNEL_OPEN, CHANNEL_PRIVATE]);
}

beforeAll(async () => {
    seedFixtures();
    await removeLogs();
    adminSocket = await openSocket({ member: ADMIN });
    userSocket = await openSocket({ member: USER });
    otherSocket = await openSocket({ member: OTHER });
});

afterAll(async () => {
    await removeLogs();
    await removeFixtures();
});

describe("messageSend", () => {
    test("a message is acknowledged, broadcast and stored", async () => {
        const marker = unique("send");
        const matches = data => String(data?.message).includes(marker);
        const otherGets = waitForEvent(otherSocket, "messageCreate", matches, 4000);
        const senderGets = waitForEvent(userSocket, "messageCreate", matches, 4000);

        const before = Date.now();
        const res = await emit(userSocket, "messageSend", message(USER, CHANNEL_OPEN, marker), 4000);
        expect(res).toEqual({ error: null });

        const created = await otherGets;
        expect(created).not.toBe(NO_RESPONSE);
        expect(await senderGets).not.toBe(NO_RESPONSE);
        expect(created.message).toContain(marker);
        expect(created.messageId).toMatch(/^\d{12}$/);
        expect(created.channel).toBe(CHANNEL_OPEN);
        expect(created.room).toBe(CHANNEL_OPEN);
        expect(created.author.id).toBe(USER.id);
        expect(created.author.name).toBe(USER.name);
        expect(created.timestamp).toBeGreaterThanOrEqual(before);
        expect(created.reply).toEqual({ messageId: null });
        expect(created.token).toBeUndefined();
        expect(created.author.token).toBeUndefined();
        expect(created.author.password).toBeUndefined();
        expect(JSON.stringify(created)).not.toContain(USER.token);

        expect(await until(async () => (await messageRow(created.messageId)) !== null)).toBe(true);
        const row = await messageRow(created.messageId);
        expect(row.authorId).toBe(USER.id);
        expect(row.room).toBe(CHANNEL_OPEN);
        expect(row.message).not.toContain(USER.token);

        const stored = JSON.parse(row.message);
        expect(stored.message).toContain(marker);
        expect(stored.author).toEqual({ id: USER.id });
        expect(stored.messageId).toBe(created.messageId);
    });

    test("group and category are derived from the channel", async () => {
        const marker = unique("derive");
        const created = await sendMessage(userSocket, USER, CHANNEL_OPEN, marker, { group: "4711", category: "4712" });
        expect(created.group).toBe("0");
        expect(created.category).toBe("0");

        const stored = await storedMessage(created.messageId);
        expect(stored.group).toBe("0");
        expect(stored.category).toBe("0");
    });

    test("script content is removed before storing", async () => {
        const marker = unique("xss");
        const created = await sendMessage(userSocket, USER, CHANNEL_OPEN, `<p>${marker}</p><script>alert(1)</script><img src="x" onerror="alert(2)">`, { marker });
        expect(created.message).toContain(marker);
        expect(created.message).not.toContain("<script");
        expect(created.message).not.toContain("onerror");

        const stored = await storedMessage(created.messageId);
        expect(stored.message).not.toContain("<script");
        expect(stored.message).not.toContain("onerror");
    });

    test("a wrong token is rejected and nothing is stored", async () => {
        const marker = unique("badtoken");
        const adminGets = waitForEvent(adminSocket, "messageCreate", data => String(data?.message).includes(marker), 500);

        const res = await emit(userSocket, "messageSend", message(USER, CHANNEL_OPEN, marker, { token: OTHER.token }), 4000);
        expect(res?.error).toBe("Member validation failed!");
        expect(await adminGets).toBe(NO_RESPONSE);
        expect(await rowsContaining(marker)).toHaveLength(0);
    });

    test("an unverified socket is rejected", async () => {
        const marker = unique("unverified");
        const socket = await openSocket({ verified: false });

        const res = await emit(socket, "messageSend", message(USER, CHANNEL_OPEN, marker), 4000);
        expect(res?.error).toBe("Member validation failed!");
        await sleep(300);
        expect(await rowsContaining(marker)).toHaveLength(0);
    });

    test("members without sendMessages are rejected", async () => {
        const marker = unique("denied");
        const adminGets = waitForEvent(adminSocket, "messageCreate", data => String(data?.message).includes(marker), 500);
        const modal = waitForEvent(userSocket, "modalMessage", data => data?.title === "You cant chat here", 2000);

        const res = await emit(userSocket, "messageSend", message(USER, CHANNEL_PRIVATE, marker), 4000);
        expect(res?.error).toBe("You cant chat here! Missing permissions");
        expect(await modal).not.toBe(NO_RESPONSE);
        expect(await adminGets).toBe(NO_RESPONSE);
        expect(await rowsContaining(marker)).toHaveLength(0);
    });

    test("an unknown channel is rejected", async () => {
        const marker = unique("nochannel");
        const res = await emit(adminSocket, "messageSend", message(ADMIN, "97531", marker), 4000);
        expect(res?.error).toBe("Unable to find channel");
        await sleep(300);
        expect(await rowsContaining(marker)).toHaveLength(0);
    });

    test("payloads with a type are ignored", async () => {
        const marker = unique("typed");
        const res = await emit(userSocket, "messageSend", message(USER, CHANNEL_OPEN, marker, { type: "plugin" }), 500);
        expect(res).toBe(NO_RESPONSE);
        expect(await rowsContaining(marker)).toHaveLength(0);
    });
});

describe("messageSend validation", () => {
    test("an empty message is rejected", async () => {
        const res = await emit(userSocket, "messageSend", message(USER, CHANNEL_OPEN, ""), 4000);
        expect(res?.error).toBe("No message provided");
    });

    test("a whitespace message is rejected", async () => {
        const before = (await queryDatabase(`SELECT COUNT(*) AS total FROM messages WHERE room = ?`, [CHANNEL_OPEN]))[0].total;
        const created = waitForEvent(adminSocket, "messageCreate", data => data?.author?.id === OTHER.id, 500);

        const res = await emit(otherSocket, "messageSend", message(OTHER, CHANNEL_OPEN, "   "), 4000);
        expect(res?.error).toBe("Message was empty");
        expect(await created).toBe(NO_RESPONSE);

        const after = (await queryDatabase(`SELECT COUNT(*) AS total FROM messages WHERE room = ?`, [CHANNEL_OPEN]))[0].total;
        expect(Number(after)).toBe(Number(before));
    });

    test("markup without content is rejected", async () => {
        const res = await emit(userSocket, "messageSend", message(USER, CHANNEL_OPEN, "<p><br></p><p> </p><span></span>"), 4000);
        expect(res?.error).toBe("Message was empty");
    });

    test("an empty channel is rejected", async () => {
        const marker = unique("emptychannel");
        const res = await emit(userSocket, "messageSend", message(USER, "", marker), 4000);
        expect(res?.error).toBe("No channel provided");
        expect(await rowsContaining(marker)).toHaveLength(0);
    });

    test("too long messages are cut to 8000 characters", async () => {
        const marker = unique("long");
        const created = await sendMessage(userSocket, USER, CHANNEL_OPEN, marker + "a".repeat(9000), { marker });
        expect(created.message).toHaveLength(8000);
        expect(created.message.startsWith(marker)).toBe(true);

        const stored = await storedMessage(created.messageId);
        expect(stored.message).toHaveLength(8000);
    });
});

describe("messageSend mentions", () => {
    test("mention ids are extracted from sanitized text", () => {
        const ids = getMentionIdsFromText(`&lt;@${OTHER.id}&gt; &lt;!@9001&gt; &lt;#@${CHANNEL_OPEN}&gt; &lt;@${ADMIN.id}&gt;`);
        expect(ids).toEqual({ userIds: [OTHER.id, ADMIN.id], roleIds: ["9001"], channelIds: [CHANNEL_OPEN] });
        expect(getMentionIdsFromText("no mentions here")).toEqual({ userIds: [], roleIds: [], channelIds: [] });
    });

    test("a mention survives sanitizing and reaches the mentioned member", async () => {
        const marker = unique("mention");
        const otherGets = waitForEvent(otherSocket, "messageCreate", data => String(data?.message).includes(marker), 4000);

        const created = await sendMessage(userSocket, USER, CHANNEL_OPEN, `<p>${marker} &lt;@${OTHER.id}&gt; &lt;!@9002&gt; &lt;#@${CHANNEL_OPEN}&gt;</p>`, { marker });
        const received = await otherGets;
        expect(received).not.toBe(NO_RESPONSE);
        expect(received.messageId).toBe(created.messageId);

        const stored = await storedMessage(created.messageId);
        expect(getMentionIdsFromText(stored.message)).toEqual({ userIds: [OTHER.id], roleIds: ["9002"], channelIds: [CHANNEL_OPEN] });
        expect(getMentionIdsFromText(received.message).userIds).toEqual([OTHER.id]);
    });
});

describe("messageSend replies", () => {
    test("a reply references the original message", async () => {
        const original = await sendMessage(otherSocket, OTHER, CHANNEL_OPEN, unique("reply-original"));
        const marker = unique("reply");
        const reply = await sendMessage(userSocket, USER, CHANNEL_OPEN, marker, { replyMsgId: original.messageId });

        expect(reply.reply.messageId).toBe(original.messageId);
        expect(reply.reply.message).toBe(original.message);
        expect(reply.reply.author.id).toBe(OTHER.id);

        const stored = await storedMessage(reply.messageId);
        expect(stored.reply).toEqual({ messageId: original.messageId });

        const log = await emit(userSocket, "getChatlog", auth(USER, { channelId: CHANNEL_OPEN, index: -1 }), 4000);
        const entry = log.data.find(item => item.messageId === reply.messageId);
        expect(entry.reply.messageId).toBe(original.messageId);
        expect(entry.reply.message).toBe(original.message);
    });

    test("a reply to an unknown message is rejected", async () => {
        const marker = unique("reply-missing");
        const res = await emit(userSocket, "messageSend", message(USER, CHANNEL_OPEN, marker, { replyMsgId: "100000000009" }), 4000);
        expect(res?.error).toBe("Original message wasnt found!");
        await sleep(300);
        expect(await rowsContaining(marker)).toHaveLength(0);
    });
});

describe("messageSend edits", () => {
    test("the author can edit a message", async () => {
        const originalText = unique("edit-original");
        const editedText = unique("edit-changed");
        const original = await sendMessage(userSocket, USER, CHANNEL_OPEN, originalText);

        expect(await joinRoom(otherSocket, OTHER, CHANNEL_OPEN)).toBe(true);
        const edited = waitForEvent(otherSocket, "messageEdited", data => data?.messageId === original.messageId, 4000);
        const createdAgain = waitForEvent(otherSocket, "messageCreate", data => String(data?.message).includes(editedText), 600);

        const res = await emit(userSocket, "messageSend", message(USER, CHANNEL_OPEN, editedText, { editedMsgId: original.messageId }), 4000);
        expect(res).toEqual({ error: null });

        const event = await edited;
        expect(event).not.toBe(NO_RESPONSE);
        expect(event.message).toContain(editedText);
        expect(event.timestamp).toBe(original.timestamp);
        expect(event.lastEdited).toBeGreaterThanOrEqual(original.timestamp);
        expect(event.author.id).toBe(USER.id);
        expect(event.token).toBeUndefined();
        expect(await createdAgain).toBe(NO_RESPONSE);

        expect(await until(async () => (await storedMessage(original.messageId))?.message.includes(editedText))).toBe(true);
        const stored = await storedMessage(original.messageId);
        expect(stored.timestamp).toBe(original.timestamp);
        expect(stored.message).not.toContain(originalText);
        expect(await rowsContaining(editedText)).toHaveLength(1);
        expect(await rowsContaining(originalText)).toHaveLength(0);

        const logs = await queryDatabase(`SELECT * FROM message_logs WHERE messageId = ?`, [original.messageId]);
        expect(logs).toHaveLength(1);
        expect(logs[0].authorId).toBe(USER.id);
        expect(logs[0].message).toContain(originalText);
    });

    test("other members cannot edit a message", async () => {
        const originalText = unique("edit-foreign");
        const editedText = unique("edit-attack");
        const original = await sendMessage(userSocket, USER, CHANNEL_OPEN, originalText);

        expect(await joinRoom(adminSocket, ADMIN, CHANNEL_OPEN)).toBe(true);
        const edited = waitForEvent(adminSocket, "messageEdited", data => data?.messageId === original.messageId, 500);

        const res = await emit(otherSocket, "messageSend", message(OTHER, CHANNEL_OPEN, editedText, { editedMsgId: original.messageId }), 4000);
        expect(res?.error).toBe("You cant edit others messages!");
        expect(await edited).toBe(NO_RESPONSE);

        const stored = await storedMessage(original.messageId);
        expect(stored.message).toContain(originalText);
        expect(stored.author.id).toBe(USER.id);
        expect(await rowsContaining(editedText)).toHaveLength(0);
        expect(await queryDatabase(`SELECT * FROM message_logs WHERE messageId = ?`, [original.messageId])).toHaveLength(0);
    });

    test("an edit keeps the reply reference", async () => {
        const original = await sendMessage(otherSocket, OTHER, CHANNEL_OPEN, unique("edit-reply-original"));
        const reply = await sendMessage(userSocket, USER, CHANNEL_OPEN, unique("edit-reply"), { replyMsgId: original.messageId });
        const editedText = unique("edit-reply-changed");

        const res = await emit(userSocket, "messageSend", message(USER, CHANNEL_OPEN, editedText, { editedMsgId: reply.messageId }), 4000);
        expect(res).toEqual({ error: null });

        expect(await until(async () => (await storedMessage(reply.messageId))?.message.includes(editedText))).toBe(true);
        const stored = await storedMessage(reply.messageId);
        expect(stored.reply).toEqual({ messageId: original.messageId });
    });
});
