import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { generateId, safeTokenCompare } from "../../modules/functions/main.mjs";
import { serverconfig } from "../../modules/functions/init/config.mjs";
import { ADMIN, MOD, NO_RESPONSE, USER, auth, emit, openSocket, removeFixtures, seedFixtures } from "./helpers.mjs";

let socket;
let unverifiedSocket;

beforeAll(async () => {
    seedFixtures();
    socket = await openSocket();
    unverifiedSocket = await openSocket({ verified: false });
});

afterAll(async () => {
    await removeFixtures();
});

describe("Token helpers", () => {
    test("safeTokenCompare only accepts equal non-empty strings", () => {
        expect(safeTokenCompare("abc", "abc")).toBe(true);
        expect(safeTokenCompare("abc", "abd")).toBe(false);
        expect(safeTokenCompare("abc", "abcd")).toBe(false);
        expect(safeTokenCompare("", "")).toBe(false);
        expect(safeTokenCompare(undefined, undefined)).toBe(false);
        expect(safeTokenCompare(null, "abc")).toBe(false);
        expect(safeTokenCompare(123, "123")).toBe(false);
    });

    test("generateId returns numeric ids of the requested length", () => {
        const ids = new Set();
        for (let i = 0; i < 500; i++) {
            const id = generateId(12);
            expect(id).toMatch(/^\d{12}$/);
            ids.add(id);
        }

        expect(ids.size).toBe(500);
        expect(generateId(48)).toMatch(/^\d{48}$/);
    });
});

describe("Member validation", () => {
    test("valid id and token are accepted", async () => {
        const res = await emit(socket, "getServerMembers", auth(USER));
        expect(res).not.toBe(NO_RESPONSE);
        expect(res[USER.id].name).toBe(USER.name);
    });

    test("missing token is rejected", async () => {
        expect(await emit(socket, "getServerMembers", { id: ADMIN.id }, 400)).toBe(NO_RESPONSE);
        expect(await emit(socket, "getServerMembers", { id: ADMIN.id, token: null }, 400)).toBe(NO_RESPONSE);
        expect(await emit(socket, "getServerMembers", { id: ADMIN.id, token: "" }, 400)).toBe(NO_RESPONSE);
    });

    test("wrong token is rejected", async () => {
        expect(await emit(socket, "getServerMembers", { id: ADMIN.id, token: USER.token }, 400)).toBe(NO_RESPONSE);
        expect(await emit(socket, "getServerMembers", { id: ADMIN.id, token: ADMIN.token.slice(0, -1) }, 400)).toBe(NO_RESPONSE);
    });

    test("unknown and prototype ids are rejected", async () => {
        expect(await emit(socket, "getServerMembers", { id: "299999999999", token: USER.token }, 400)).toBe(NO_RESPONSE);
        expect(await emit(socket, "getServerMembers", { id: "__proto__", token: USER.token }, 400)).toBe(NO_RESPONSE);
        expect(await emit(socket, "getServerMembers", { id: "constructor", token: USER.token }, 400)).toBe(NO_RESPONSE);
    });

    test("sockets without proof of work are rejected", async () => {
        expect(await emit(unverifiedSocket, "getServerMembers", auth(USER), 400)).toBe(NO_RESPONSE);
    });
});

describe("Member data exposure", () => {
    test("getServerMembers never returns secrets", async () => {
        for (const member of [USER, MOD, ADMIN]) {
            const res = await emit(socket, "getServerMembers", auth(member));
            expect(res).not.toBe(NO_RESPONSE);

            for (const entry of Object.values(res)) {
                expect(entry.token).toBeUndefined();
                expect(entry.password).toBeUndefined();
                expect(entry.loginName).toBeUndefined();
            }
        }
    });

    test("getServerMembers only returns members of the current server", async () => {
        const outsiderId = "299999999999";
        serverconfig.servermembers[outsiderId] = {
            id: outsiderId,
            token: "9".repeat(48),
            name: "Other Server Member",
            loginName: "other_server_member",
            onboarding: true,
        };

        try {
            const result = await emit(socket, "getServerMembers", auth(USER));
            expect(result[outsiderId]).toBeUndefined();
        } finally {
            delete serverconfig.servermembers[outsiderId];
        }
    });

    test("updateMember cannot change protected fields", async () => {
        const res = await emit(socket, "updateMember", auth(USER, {
            status: "updated status",
            isVerifiedKey: true,
            onboarding: false,
            password: "attacker-password",
            isBanned: 0,
            isMuted: 0,
            rowId: 1,
            pow: "x"
        }), 4000);

        expect(res).not.toBe(NO_RESPONSE);

        const stored = serverconfig.servermembers[USER.id];
        expect(stored.token).toBe(USER.token);
        expect(stored.isVerifiedKey).toBeFalsy();
        expect(stored.onboarding).toBe(true);
        expect(stored.password).toBe("stored-password-hash");
        expect(stored.rowId).toBeUndefined();
        expect(stored.pow).toBeUndefined();
    });

    test("updateMember with a wrong token changes nothing", async () => {
        const before = serverconfig.servermembers[USER.id].status;
        const res = await emit(socket, "updateMember", { id: USER.id, token: MOD.token, status: "hijacked" }, 4000);

        expect(res?.error).toBe("Member ID or Token invalid");
        expect(serverconfig.servermembers[USER.id].status).toBe(before);
    });
});
