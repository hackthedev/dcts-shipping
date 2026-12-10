import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { usersocket } from "../../index.mjs";
import { io } from "../../modules/functions/init/sockets.mjs";
import { serverconfig } from "../../modules/functions/init/config.mjs";
import {
    ADMIN, DEFAULT_ROLE, USER,
    auth, baseUrl, emit, openSocket, removeFixtures, seedFixtures
} from "./helpers.mjs";

let socket;

beforeAll(async () => {
    seedFixtures();
    socket = await openSocket();
});

afterAll(async () => {
    await removeFixtures();
});

describe("Connecting with a wrong token", () => {
    test("does not take over an existing member", async () => {
        const attacker = await openSocket();
        const previousSocket = usersocket[ADMIN.id];

        await emit(attacker, "userConnected", {
            id: ADMIN.id, token: "9".repeat(48), name: "Attacker", onboarding: true, password: null, loginName: null,
            pow: { challenge: "invalid", solution: "invalid" }
        }, 2000);

        expect(io.sockets.sockets.get(attacker.id)?.data?.memberId).toBeUndefined();
        expect(usersocket[ADMIN.id]).toBe(previousSocket);
        expect(serverconfig.servermembers[ADMIN.id].token).toBe(ADMIN.token);
        expect(serverconfig.servermembers[ADMIN.id].name).toBe(ADMIN.name);
    });

    test("does not create state for an unknown member id", async () => {
        const attacker = await openSocket();
        const ghostId = "299999999998";

        await emit(attacker, "userConnected", { id: ghostId, token: "", name: "Ghost", pow: { challenge: "invalid", solution: "invalid" } }, 2000);

        expect(usersocket[ghostId]).toBeUndefined();
        expect(serverconfig.serverroles[DEFAULT_ROLE].members).not.toContain(ghostId);
        expect(io.sockets.sockets.get(attacker.id)?.data?.memberId).toBeUndefined();
    });
});

describe("File and path names", () => {
    test("getRoomCharts rejects path traversal in the room name", async () => {
        for (const room of ["../../public/x", "..", "a/b", "a\\b", "room name"]) {
            const res = await emit(socket, "getRoomCharts", auth(ADMIN, { room }), 4000);
            expect([room, res?.error]).toEqual([room, "Invalid room argument."]);
        }
    });

    test("getRoomCharts still needs the permission", async () => {
        const res = await emit(socket, "getRoomCharts", auth(USER, { room: "0-0-0" }), 4000);
        expect(res?.error).toBe("You're not allowed to manage reports");
    });

    test("theme download rejects path traversal in the theme name", async () => {
        for (const name of ["..%2F..%2Fconfigs", "%2E%2E", "..%5Cconfigs", ".hidden"]) {
            const res = await fetch(`${baseUrl()}/themes/download/${name}`);
            const body = await res.json().catch(() => ({}));
            expect([name, body?.css, body?.config]).toEqual([name, undefined, undefined]);
        }
    });
});
