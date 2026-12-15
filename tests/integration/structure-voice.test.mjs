import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import {
    ADMIN, CHANNEL_PRIVATE, CHANNEL_VOICE, DEFAULT_ROLE, NO_RESPONSE, OTHER, USER,
    auth, emit, openSocket, removeFixtures, seedFixtures, waitForEvent
} from "../security/helpers.mjs";
import { SILENCE, addCategory, addChannel, addGroup, removeGroups } from "./structure-helpers.mjs";

const GROUP = "7771";
const CATEGORY = "7772";
const EMPTY_VOICE = "7773";
const MUTED_VOICE = "7774";

let adminSocket;
let userSocket;
let otherSocket;

function forChannel(member, channelId) {
    return data => data?.memberId === member.id && data?.channelId === channelId;
}

async function membersOf(channelId) {
    const res = await emit(adminSocket, "getVcChannelMembers", auth(ADMIN, { channelId }));
    return res?.members;
}

async function leave(socket, member, channelId) {
    const left = waitForEvent(adminSocket, "vcMemberLeft", forChannel(member, channelId));
    socket.emit("notifyVcMemberLeft", auth(member, { channelId, memberId: member.id }));
    return left;
}

beforeAll(async () => {
    seedFixtures();
    addGroup(GROUP);
    addCategory(GROUP, CATEGORY);
    addChannel(GROUP, CATEGORY, EMPTY_VOICE, { type: "voice", permissions: { [DEFAULT_ROLE]: { viewChannel: 1, useVOIP: 1 } } });
    addChannel(GROUP, CATEGORY, MUTED_VOICE, { type: "voice", permissions: { [DEFAULT_ROLE]: { viewChannel: 1, useVOIP: 0 } } });

    adminSocket = await openSocket({ member: ADMIN });
    userSocket = await openSocket({ member: USER });
    otherSocket = await openSocket({ member: OTHER });
});

afterAll(async () => {
    await leave(userSocket, USER, CHANNEL_VOICE);
    await leave(otherSocket, OTHER, CHANNEL_VOICE);
    removeGroups(GROUP);
    await removeFixtures();
});

describe("Voice channel presence", () => {
    test("joining is announced and the member shows up in the channel", async () => {
        const announced = waitForEvent(otherSocket, "vcMemberJoined", forChannel(USER, CHANNEL_VOICE));

        userSocket.emit("notifyVcMemberJoined", auth(USER, { channelId: CHANNEL_VOICE, memberId: USER.id }));

        expect(await announced).toEqual({ memberId: USER.id, channelId: CHANNEL_VOICE });
        expect(await membersOf(CHANNEL_VOICE)).toContain(USER.id);
    });

    test("joining twice lists the member once", async () => {
        const announced = waitForEvent(otherSocket, "vcMemberJoined", forChannel(USER, CHANNEL_VOICE));

        userSocket.emit("notifyVcMemberJoined", auth(USER, { channelId: CHANNEL_VOICE, memberId: USER.id }));

        expect(await announced).not.toBe(NO_RESPONSE);
        const members = await membersOf(CHANNEL_VOICE);
        expect(members.filter(id => id === USER.id)).toHaveLength(1);
    });

    test("a second member joins the same channel", async () => {
        const announced = waitForEvent(userSocket, "vcMemberJoined", forChannel(OTHER, CHANNEL_VOICE));

        otherSocket.emit("notifyVcMemberJoined", auth(OTHER, { channelId: CHANNEL_VOICE, memberId: OTHER.id }));

        expect(await announced).not.toBe(NO_RESPONSE);
        const members = await membersOf(CHANNEL_VOICE);
        expect(members).toContain(USER.id);
        expect(members).toContain(OTHER.id);
    });

    test("members of the channel can list the participants", async () => {
        const res = await emit(userSocket, "getVcChannelMembers", auth(USER, { channelId: CHANNEL_VOICE }));

        expect(res?.error).toBeNull();
        expect(res.members).toContain(USER.id);
        expect(res.members).toContain(OTHER.id);
    });

    test("leaving is announced and removes only that member", async () => {
        const announced = waitForEvent(otherSocket, "vcMemberLeft", forChannel(USER, CHANNEL_VOICE));

        userSocket.emit("notifyVcMemberLeft", auth(USER, { channelId: CHANNEL_VOICE, memberId: USER.id }));

        expect(await announced).toEqual({ memberId: USER.id, channelId: CHANNEL_VOICE });
        const members = await membersOf(CHANNEL_VOICE);
        expect(members).not.toContain(USER.id);
        expect(members).toContain(OTHER.id);
    });

    test("a wrong token neither joins nor leaves", async () => {
        const joined = waitForEvent(adminSocket, "vcMemberJoined", forChannel(USER, CHANNEL_VOICE), SILENCE);
        const left = waitForEvent(adminSocket, "vcMemberLeft", forChannel(OTHER, CHANNEL_VOICE), SILENCE);

        userSocket.emit("notifyVcMemberJoined", { id: USER.id, token: "wrong-token", channelId: CHANNEL_VOICE, memberId: USER.id });
        otherSocket.emit("notifyVcMemberLeft", { id: OTHER.id, token: "wrong-token", channelId: CHANNEL_VOICE, memberId: OTHER.id });

        expect(await joined).toBe(NO_RESPONSE);
        expect(await left).toBe(NO_RESPONSE);
        const members = await membersOf(CHANNEL_VOICE);
        expect(members).not.toContain(USER.id);
        expect(members).toContain(OTHER.id);
    });
});

describe("getVcChannelMembers", () => {
    test("a channel nobody joined yet has no member list", async () => {
        const res = await emit(userSocket, "getVcChannelMembers", auth(USER, { channelId: EMPTY_VOICE }));

        expect(res).toEqual({ error: null, members: null });
    });

    test("needs both viewChannel and useVOIP in the channel", async () => {
        const muted = await emit(userSocket, "getVcChannelMembers", auth(USER, { channelId: MUTED_VOICE }));
        const hidden = await emit(userSocket, "getVcChannelMembers", auth(USER, { channelId: CHANNEL_PRIVATE }));

        expect(muted?.error).toBeString();
        expect(muted.members).toBeUndefined();
        expect(hidden?.error).toBeString();
        expect(hidden.members).toBeUndefined();
    });

    test("participants stay hidden from members without access", async () => {
        const announced = waitForEvent(adminSocket, "vcMemberJoined", forChannel(ADMIN, MUTED_VOICE));
        adminSocket.emit("notifyVcMemberJoined", auth(ADMIN, { channelId: MUTED_VOICE, memberId: ADMIN.id }));
        expect(await announced).not.toBe(NO_RESPONSE);

        const user = await emit(userSocket, "getVcChannelMembers", auth(USER, { channelId: MUTED_VOICE }));
        const admin = await emit(adminSocket, "getVcChannelMembers", auth(ADMIN, { channelId: MUTED_VOICE }));

        expect(user?.error).toBeString();
        expect(user.members).toBeUndefined();
        expect(admin).toEqual({ error: null, members: [ADMIN.id] });

        expect(await leave(adminSocket, ADMIN, MUTED_VOICE)).not.toBe(NO_RESPONSE);
        expect(await membersOf(MUTED_VOICE)).toEqual([]);
    });

    test("a wrong token gets no answer", async () => {
        const res = await emit(userSocket, "getVcChannelMembers", { id: USER.id, token: "wrong-token", channelId: CHANNEL_VOICE }, SILENCE);

        expect(res).toBe(NO_RESPONSE);
    });
});
