import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { hasPermission } from "../../modules/functions/chat/main.mjs";
import {
    ADMIN, CHANNEL_OPEN, CHANNEL_PRIVATE, NO_RESPONSE, USER,
    auth, emit, openSocket, removeFixtures, seedFixtures, waitForEvent
} from "./helpers.mjs";

let adminSocket;
let userSocket;
let guestSocket;

function message(member, channel, text, extra = {}) {
    return { author: { id: member.id }, token: member.token, message: text, group: "0", category: "0", channel, ...extra };
}

beforeAll(async () => {
    seedFixtures();
    adminSocket = await openSocket({ member: ADMIN });
    userSocket = await openSocket({ member: USER });
    guestSocket = await openSocket();
});

afterAll(async () => {
    await removeFixtures();
});

describe("hasPermission with permission lists", () => {
    test("a single permission still works", async () => {
        expect(await hasPermission(USER.id, "viewChannel", CHANNEL_OPEN)).toBe(true);
        expect(await hasPermission(USER.id, "viewChannel", CHANNEL_PRIVATE)).toBe(false);
        expect(await hasPermission(USER.id, "administrator")).toBe(false);
        expect(await hasPermission(ADMIN.id, "administrator")).toBe(true);
    });

    test("default mode needs at least one permission", async () => {
        expect(await hasPermission(USER.id, ["administrator", "viewChannel"], CHANNEL_OPEN)).toBe(true);
        expect(await hasPermission(USER.id, ["administrator", "manageRoles"], CHANNEL_OPEN)).toBe(false);
        expect(await hasPermission(USER.id, ["viewChannel", "viewChannelHistory"], CHANNEL_PRIVATE)).toBe(false);
    });

    test("mode all needs every permission", async () => {
        expect(await hasPermission(USER.id, ["viewChannel", "viewChannelHistory"], CHANNEL_OPEN, "all")).toBe(true);
        expect(await hasPermission(USER.id, ["viewChannel", "manageRoles"], CHANNEL_OPEN, "all")).toBe(false);
        expect(await hasPermission(USER.id, ["viewChannel", "viewChannelHistory"], CHANNEL_PRIVATE, "all")).toBe(false);
        expect(await hasPermission(ADMIN.id, ["viewChannel", "viewChannelHistory"], CHANNEL_PRIVATE, "all")).toBe(true);
    });
});

describe("Private channels", () => {
    test("members without access cannot read the chat log", async () => {
        const res = await emit(userSocket, "getChatlog", auth(USER, { channelId: CHANNEL_PRIVATE, index: -1 }), 4000);
        expect(res?.error).toBe("denied");
        expect(res?.data).toBeUndefined();
    });

    test("members with access can read the chat log", async () => {
        const res = await emit(adminSocket, "getChatlog", auth(ADMIN, { channelId: CHANNEL_PRIVATE, index: -1 }), 4000);
        expect(res?.error).toBeUndefined();
        expect(res?.data).toBeArray();
    });

    test("members without access cannot write", async () => {
        const res = await emit(userSocket, "messageSend", message(USER, CHANNEL_PRIVATE, "should not arrive"), 4000);
        expect(res?.error).toBe("You cant chat here! Missing permissions");
    });

    test("new messages only reach sockets that may view the channel", async () => {
        const marker = `private-${Date.now()}`;
        const matches = data => String(data?.message).includes(marker);

        const adminGets = waitForEvent(adminSocket, "messageCreate", matches);
        const userGets = waitForEvent(userSocket, "messageCreate", matches);
        const guestGets = waitForEvent(guestSocket, "messageCreate", matches);

        const res = await emit(adminSocket, "messageSend", message(ADMIN, CHANNEL_PRIVATE, marker), 4000);
        expect(res?.error).toBeNull();

        expect(await adminGets).not.toBe(NO_RESPONSE);
        expect(await userGets).toBe(NO_RESPONSE);
        expect(await guestGets).toBe(NO_RESPONSE);
    });

    test("messages in open channels reach members but not anonymous sockets", async () => {
        const marker = `open-${Date.now()}`;
        const matches = data => String(data?.message).includes(marker);

        const userGets = waitForEvent(userSocket, "messageCreate", matches);
        const guestGets = waitForEvent(guestSocket, "messageCreate", matches);

        const res = await emit(adminSocket, "messageSend", message(ADMIN, CHANNEL_OPEN, marker), 4000);
        expect(res?.error).toBeNull();

        expect(await userGets).not.toBe(NO_RESPONSE);
        expect(await guestGets).toBe(NO_RESPONSE);
    });
});

describe("Anonymous messages", () => {
    test("the anon flag is dropped without sendAnonymousMessages", async () => {
        const marker = `anon-${Date.now()}`;
        const received = waitForEvent(adminSocket, "messageCreate", data => String(data?.message).includes(marker));

        const res = await emit(userSocket, "messageSend", message(USER, CHANNEL_OPEN, marker, { anon: true }), 4000);
        expect(res?.error).toBeNull();

        const created = await received;
        expect(created).not.toBe(NO_RESPONSE);
        expect(created.anon).toBeUndefined();
        expect(created.author.id).toBe(USER.id);
    });

    test("the anon flag is kept for members with the permission", async () => {
        const marker = `anon-admin-${Date.now()}`;
        const received = waitForEvent(adminSocket, "messageCreate", data => String(data?.message).includes(marker));

        const res = await emit(adminSocket, "messageSend", message(ADMIN, CHANNEL_OPEN, marker, { anon: true }), 4000);
        expect(res?.error).toBeNull();

        const created = await received;
        expect(created).not.toBe(NO_RESPONSE);
        expect(created.anon).toBe(true);
    });
});
