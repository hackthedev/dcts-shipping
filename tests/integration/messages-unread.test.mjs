import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import {
    ADMIN, MEMBERS, OTHER, USER,
    auth, emit, openSocket, removeFixtures, seedFixtures
} from "../security/helpers.mjs";
import { createDmRoom, removeDmData, sendDm, sleep, unique } from "./messages-helpers.mjs";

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
