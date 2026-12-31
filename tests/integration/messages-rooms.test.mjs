import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { usersocket } from "../../index.mjs";
import { serverconfig } from "../../modules/functions/init/config.mjs";
import {
    ADMIN, CHANNEL_OPEN, CHANNEL_PRIVATE, CHANNEL_VOICE, DEFAULT_ROLE, NO_RESPONSE, OTHER, USER,
    auth, emit, openSocket, removeFixtures, seedFixtures, waitForEvent
} from "../security/helpers.mjs";
import { joinRoom, serverSocket, sleep, unique, message } from "./messages-helpers.mjs";

let adminSocket;
let privateSocket;
let userSocket;
let otherSocket;
let savedUserSocket;

beforeAll(async () => {
    seedFixtures();
    adminSocket = await openSocket({ member: ADMIN });
    privateSocket = await openSocket({ member: ADMIN });
    userSocket = await openSocket({ member: USER });
    otherSocket = await openSocket({ member: OTHER });
    savedUserSocket = usersocket[USER.id];
});

afterAll(async () => {
    if (savedUserSocket === undefined) delete usersocket[USER.id];
    else usersocket[USER.id] = savedUserSocket;
    await removeFixtures();
});

describe("setRoom", () => {
    test("a member joins a text channel", async () => {
        expect(await joinRoom(userSocket, USER, CHANNEL_OPEN)).toBe(true);
        expect(serverSocket(userSocket).data.room).toBe(CHANNEL_OPEN);
    });

    test("joining another channel leaves the previous one", async () => {
        expect(await joinRoom(userSocket, USER, CHANNEL_OPEN)).toBe(true);
        expect(await joinRoom(userSocket, USER, CHANNEL_VOICE)).toBe(true);

        const rooms = serverSocket(userSocket).rooms;
        expect(rooms.has(CHANNEL_OPEN)).toBe(false);
        expect(rooms.has(userSocket.id)).toBe(true);
        expect(serverSocket(userSocket).data.room).toBe(CHANNEL_VOICE);
    });

    test("a text channel without viewChannel is refused", async () => {
        const modal = waitForEvent(userSocket, "modalMessage", data => data?.title === "Access denied", 2000);
        userSocket.emit("setRoom", auth(USER, { room: CHANNEL_PRIVATE }));

        const denied = await modal;
        expect(denied).not.toBe(NO_RESPONSE);
        expect(denied.type).toBe("error");
        expect(serverSocket(userSocket).rooms.has(CHANNEL_PRIVATE)).toBe(false);
    });

    test("a member with access joins the private channel", async () => {
        expect(await joinRoom(privateSocket, ADMIN, CHANNEL_PRIVATE)).toBe(true);
        expect(serverSocket(privateSocket).data.room).toBe(CHANNEL_PRIVATE);
    });

    test("a voice channel without useVOIP is refused", async () => {
        const permissions = serverconfig.groups["0"].channels.categories["0"].channel[CHANNEL_VOICE].permissions[DEFAULT_ROLE];
        permissions.useVOIP = 0;

        try {
            const modal = waitForEvent(otherSocket, "modalMessage", data => data?.title === "Access denied", 2000);
            otherSocket.emit("setRoom", auth(OTHER, { room: CHANNEL_VOICE }));

            expect(await modal).not.toBe(NO_RESPONSE);
            expect(serverSocket(otherSocket).rooms.has(CHANNEL_VOICE)).toBe(false);
        } finally {
            permissions.useVOIP = 1;
        }

        expect(await joinRoom(otherSocket, OTHER, CHANNEL_VOICE)).toBe(true);
    });

    test("an unknown channel is not joined", async () => {
        userSocket.emit("setRoom", auth(USER, { room: "97531" }));
        await sleep(400);
        expect(serverSocket(userSocket).rooms.has("97531")).toBe(false);
    });

    test("a wrong token is refused", async () => {
        const socket = await openSocket({ member: USER });
        const modal = waitForEvent(socket, "modalMessage", data => data?.title === "Couldnt process channel join request", 2000);
        socket.emit("setRoom", { id: USER.id, token: OTHER.token, room: CHANNEL_OPEN });

        expect(await modal).not.toBe(NO_RESPONSE);
        expect(serverSocket(socket).rooms.has(CHANNEL_OPEN)).toBe(false);
        expect(serverSocket(socket).data.room).toBeUndefined();
    });

    test("room events only reach sockets that joined the room", async () => {
        const insider = await openSocket({ member: OTHER });
        const outsider = await openSocket({ member: OTHER });
        expect(await joinRoom(insider, OTHER, CHANNEL_OPEN)).toBe(true);

        const marker = unique("room-edit");
        const sent = waitForEvent(adminSocket, "messageCreate", data => String(data?.message).includes(marker), 4000);
        expect(await emit(adminSocket, "messageSend", message(ADMIN, CHANNEL_OPEN, marker), 4000)).toEqual({ error: null });
        const created = await sent;
        expect(created).not.toBe(NO_RESPONSE);

        const insiderGets = waitForEvent(insider, "messageEdited", data => data?.messageId === created.messageId, 4000);
        const outsiderGets = waitForEvent(outsider, "messageEdited", data => data?.messageId === created.messageId, 600);

        const edit = await emit(adminSocket, "messageSend", message(ADMIN, CHANNEL_OPEN, `${marker}-changed`, { editedMsgId: created.messageId }), 4000);
        expect(edit).toEqual({ error: null });
        expect(await insiderGets).not.toBe(NO_RESPONSE);
        expect(await outsiderGets).toBe(NO_RESPONSE);
    });
});

describe("getCurrentChannel", () => {
    test("the channel is sent to the socket registered for the member", async () => {
        usersocket[USER.id] = userSocket.id;
        const received = waitForEvent(userSocket, "receiveCurrentChannel", data => data?.id === CHANNEL_OPEN, 4000);
        const otherGets = waitForEvent(otherSocket, "receiveCurrentChannel", () => true, 600);

        userSocket.emit("getCurrentChannel", auth(USER, { channel: CHANNEL_OPEN }));

        const channel = await received;
        expect(channel).not.toBe(NO_RESPONSE);
        expect(channel.name).toBe("sec-open");
        expect(channel.type).toBe("text");
        expect(await otherGets).toBe(NO_RESPONSE);
    });

    test("a channel without viewChannel is not sent", async () => {
        usersocket[USER.id] = userSocket.id;
        const received = waitForEvent(userSocket, "receiveCurrentChannel", () => true, 600);

        userSocket.emit("getCurrentChannel", auth(USER, { channel: CHANNEL_PRIVATE }));
        expect(await received).toBe(NO_RESPONSE);
    });

    test("a missing channel id is rejected", async () => {
        const res = await emit(userSocket, "getCurrentChannel", auth(USER), 4000);
        expect(res).toEqual({ error: "Missing channel id" });
    });

    test("a wrong token gets nothing", async () => {
        usersocket[USER.id] = userSocket.id;
        const received = waitForEvent(userSocket, "receiveCurrentChannel", () => true, 600);

        userSocket.emit("getCurrentChannel", { id: USER.id, token: OTHER.token, channel: CHANNEL_OPEN });
        expect(await received).toBe(NO_RESPONSE);
    });
});

describe("isTyping and stoppedTyping", () => {
    test("typing in a channel without access is not announced", async () => {
        expect(await joinRoom(privateSocket, ADMIN, CHANNEL_PRIVATE)).toBe(true);
        const received = waitForEvent(privateSocket, "memberTyping", () => true, 600);

        userSocket.emit("isTyping", auth(USER, { room: CHANNEL_PRIVATE }));
        expect(await received).toBe(NO_RESPONSE);
    });

    test("typing with a wrong token is not announced", async () => {
        expect(await joinRoom(adminSocket, ADMIN, CHANNEL_OPEN)).toBe(true);
        const received = waitForEvent(adminSocket, "memberTyping", () => true, 600);

        userSocket.emit("isTyping", { id: USER.id, token: OTHER.token, room: CHANNEL_OPEN });
        expect(await received).toBe(NO_RESPONSE);
    });

    test("stoppedTyping with a wrong token is not announced", async () => {
        expect(await joinRoom(adminSocket, ADMIN, CHANNEL_OPEN)).toBe(true);
        const received = waitForEvent(adminSocket, "memberTyping", () => true, 600);

        userSocket.emit("stoppedTyping", { id: USER.id, token: OTHER.token, room: CHANNEL_OPEN });
        expect(await received).toBe(NO_RESPONSE);
    });

    test("stoppedTyping announces a list without the member", async () => {
        expect(await joinRoom(adminSocket, ADMIN, CHANNEL_OPEN)).toBe(true);
        const received = waitForEvent(adminSocket, "memberTyping", () => true, 4000);

        userSocket.emit("stoppedTyping", auth(USER, { room: CHANNEL_OPEN }));

        const list = await received;
        expect(list).toBeArray();
        expect(list).not.toContain(USER.name);
    });

    test("typing is announced to the room and expires on its own", async () => {
        expect(await joinRoom(adminSocket, ADMIN, CHANNEL_OPEN)).toBe(true);
        const outsider = await openSocket({ member: OTHER });
        const received = waitForEvent(adminSocket, "memberTyping", list => list.includes(USER.name), 4000);
        const outsiderGets = waitForEvent(outsider, "memberTyping", () => true, 600);

        userSocket.emit("isTyping", auth(USER, { room: CHANNEL_OPEN }));

        expect(await received).toEqual([USER.name]);
        expect(await outsiderGets).toBe(NO_RESPONSE);

        const expired = await waitForEvent(adminSocket, "memberTyping", list => !list.includes(USER.name), 6000);
        expect(expired).toEqual([]);
    }, 10000);
});
