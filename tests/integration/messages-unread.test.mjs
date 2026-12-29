import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { generateKeyPairSync } from "node:crypto";
import dSyncAuth from "@hackthedev/dsync-auth";
import { auther } from "../../modules/functions/init/general.mjs";
import { serverconfig } from "../../modules/functions/init/config.mjs";
import { inbox } from "../../index.mjs";
import { request } from "./server-helpers.mjs";
import {
    ADMIN, CHANNEL_OPEN, MEMBERS, OTHER, ROLE_HELPER, USER,
    auth, emit, openSocket, removeFixtures, seedFixtures
} from "../security/helpers.mjs";
import { createDmRoom, removeDmData, sendDm, sendMessage, sleep, unique } from "./messages-helpers.mjs";

const MEMBER_IDS = MEMBERS.map(member => member.id);

let adminSocket;
let userSocket;
let otherSocket;
let firstRoom;
let secondRoom;

beforeAll(async () => {
    seedFixtures();
    await removeDmData(MEMBER_IDS);
    adminSocket = await openSocket({ member: ADMIN });
    userSocket = await openSocket({ member: USER });
    otherSocket = await openSocket({ member: OTHER });
});

afterAll(async () => {
    await removeDmData(MEMBER_IDS);
    await removeFixtures();
});

describe("getAllUnread", () => {
    test("a member without direct messages has nothing unread", async () => {
        const res = await emit(userSocket, "getAllUnread", auth(USER), 4000);
        expect(res).toEqual({ type: "success", unreads: {}, total: 0 });
    });

    test("messages from others count as unread per room", async () => {
        firstRoom = await createDmRoom(otherSocket, OTHER, [USER.id]);
        await sendDm(otherSocket, OTHER, firstRoom, unique("unread"));
        await sendDm(otherSocket, OTHER, firstRoom, unique("unread"));

        const res = await emit(userSocket, "getAllUnread", auth(USER), 4000);
        expect(res).toEqual({ type: "success", unreads: { [firstRoom]: 2 }, total: 2 });

        const header = await emit(userSocket, "getAllUnread", auth(USER, {inbox: true}));
        expect(header.rooms).toHaveLength(1);
        expect(header.rooms[0].roomId).toBe(firstRoom);
        expect(Number(header.rooms[0].unread)).toBe(2);
    });

    test("own messages and foreign rooms are not counted", async () => {
        const author = await emit(otherSocket, "getAllUnread", auth(OTHER), 4000);
        expect(author).toEqual({ type: "success", unreads: {}, total: 0 });

        const outsider = await emit(adminSocket, "getAllUnread", auth(ADMIN), 4000);
        expect(outsider).toEqual({ type: "success", unreads: {}, total: 0 });
    });

    test("the total adds up over several rooms", async () => {
        secondRoom = await createDmRoom(adminSocket, ADMIN, [USER.id]);
        await sendDm(adminSocket, ADMIN, secondRoom, unique("unread"));

        const res = await emit(userSocket, "getAllUnread", auth(USER), 4000);
        expect(res).toEqual({ type: "success", unreads: { [firstRoom]: 2, [secondRoom]: 1 }, total: 3 });
    });

    test("a room marked as read is no longer counted", async () => {
        await sleep(5);
        const marked = await emit(userSocket, "markDmAsRead", auth(USER, { roomId: firstRoom }), 4000);
        expect(marked).toEqual({ error: null });

        const res = await emit(userSocket, "getAllUnread", auth(USER), 4000);
        expect(res).toEqual({ type: "success", unreads: { [secondRoom]: 1 }, total: 1 });
    });

    test("a wrong token is rejected", async () => {
        const res = await emit(userSocket, "getAllUnread", { id: USER.id, token: OTHER.token }, 4000);
        expect(res).toEqual({ type: "error", msg: "unauthorized" });
    });
});

describe("header inbox", () => {
    test("a reply with a role and a direct mention only appears once", async () => {
        const original = await sendMessage(userSocket, USER, CHANNEL_OPEN, unique("original"));
        const marker = unique("reply");
        const reply = await sendMessage(otherSocket, OTHER, CHANNEL_OPEN,
            `${marker} &lt;@${USER.id}&gt; &lt;!@${ROLE_HELPER}&gt;`,
            {marker, replyMsgId: original.messageId}
        );

        const result = await emit(userSocket, "getAllUnread", auth(USER, {inbox: true}));
        expect(result.mentions).toHaveLength(1);
        expect(result.mentions[0].messageId).toBe(reply.messageId);
        expect(result.mentions[0].reply).toBe(true);
        expect(result.mentions[0].channelName).toBe("sec-open");
        expect(result.mentions[0].author.name).toBe(OTHER.name);

        const messageIds = [reply.messageId];
        await emit(otherSocket, "markMentionsAsRead", auth(OTHER, {messageIds}));
        expect((await emit(userSocket, "getAllUnread", auth(USER, {inbox: true}))).mentions).toHaveLength(1);

        await emit(userSocket, "markMentionsAsRead", auth(USER, {messageIds}));
        expect((await emit(userSocket, "getAllUnread", auth(USER, {inbox: true}))).mentions).toHaveLength(0);
    });

    test("the desktop session can fetch a mention while it has access to the channel", async () => {
        const marker = unique("mention");
        const sent = await sendMessage(otherSocket, OTHER, CHANNEL_OPEN, `${marker} &lt;@${USER.id}&gt;`, {marker});
        const foreignId = `mention:other-server:${USER.id}:${sent.messageId}`;

        await inbox.setInboxEntry({
            type: "mention",
            targetId: USER.id,
            customId: foreignId,
            data: {serverId: "other-server", messageId: sent.messageId}
        });

        const header = await emit(userSocket, "getAllUnread", auth(USER, {inbox: true}));
        expect(header.mentions).toHaveLength(1);
        expect(header.mentions[0].messageId).toBe(sent.messageId);

        const {publicKey} = generateKeyPairSync("rsa", {
            modulusLength: 2048,
            publicKeyEncoding: {type: "spki", format: "pem"}
        });

        const member = serverconfig.servermembers[USER.id];
        const permissions = serverconfig.groups["0"].channels.categories["0"].channel[CHANNEL_OPEN].permissions["0"];
        const {sessionId} = dSyncAuth.createSession(auther.authSessions, publicKey);
        member.publicKey = publicKey;
        member.isVerifiedKey = true;

        async function fetchMention() {
            const res = await request("/messenger/fetch", {
                method: "POST",
                headers: {"Content-Type": "application/json"},
                body: JSON.stringify({publicKey, sessionId})
            });

            expect(res.status).toBe(200);
            const entries = (await res.json()).inbox;
            expect(entries.some(item => item.customId === foreignId)).toBe(false);
            return entries.find(item => item.data?.message?.messageId === sent.messageId);
        }

        try {
            const entry = await fetchMention();
            expect(entry.type).toBe("mention");
            expect(entry.isRead).toBeNull();
            expect(entry.data.message.author.name).toBe(OTHER.name);
            expect(entry.data.message.message).toContain(marker);
            expect(entry.data.message.timestamp).toBe(sent.timestamp);

            await emit(userSocket, "markMentionsAsRead", auth(USER, {messageIds: [sent.messageId]}));
            expect((await fetchMention()).isRead).not.toBeNull();

            permissions.viewChannelHistory = 0;
            expect(await fetchMention()).toBeUndefined();
            permissions.viewChannelHistory = 1;
            permissions.viewChannel = 0;
            expect(await fetchMention()).toBeUndefined();
        } finally {
            permissions.viewChannelHistory = 1;
            permissions.viewChannel = 1;
            auther.authSessions.delete(sessionId);
            delete member.publicKey;
            member.isVerifiedKey = false;
        }
    });
});
