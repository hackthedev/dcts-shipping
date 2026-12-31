import { afterAll, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { serverconfig } from "../../modules/functions/init/config.mjs";
import { queryDatabase } from "../../modules/functions/mysql/mysql.mjs";
import {
    ADMIN, MOD, NO_RESPONSE, USER,
    auth, emit, openSocket, removeFixtures, seedFixtures
} from "../security/helpers.mjs";
import { SILENCE, settle } from "./structure-helpers.mjs";

const CODE = "STRUCT-INVITE";
const SECOND_CODE = "STRUCT-SECOND";
const EXPIRED_CODE = "STRUCT-EXPIRED";
const USED_CODE = "STRUCT-USED";
const CODES = [CODE, SECOND_CODE, EXPIRED_CODE, USED_CODE];

let adminSocket;
let modSocket;
let userSocket;

function codes() {
    return serverconfig.serverinfo.registration.accessCodes;
}

function clearCodes() {
    for (const code of CODES) delete codes()[code];
}

function inOneHour() {
    return Date.now() + 60 * 60 * 1000;
}

beforeAll(async () => {
    seedFixtures();
    adminSocket = await openSocket({ member: ADMIN });
    modSocket = await openSocket({ member: MOD });
    userSocket = await openSocket({ member: USER });
});

beforeEach(() => {
    clearCodes();
});

afterAll(async () => {
    clearCodes();
    await settle();
    await queryDatabase(`DELETE FROM auditlog WHERE text LIKE ?`, ["%STRUCT-%"]);
    await removeFixtures();
});

describe("createInvite", () => {
    test("an admin creates an invite", async () => {
        const expires = inOneHour();

        const res = await emit(adminSocket, "createInvite", auth(ADMIN, { code: CODE, expires, maxUses: 3 }));

        expect(res).toEqual({ error: null });
        expect(codes()[CODE]).toEqual({ maxUses: 3, expires, createdBy: ADMIN.id });
    });

    test("an unlimited invite that never expires can be created", async () => {
        const res = await emit(adminSocket, "createInvite", auth(ADMIN, { code: CODE, expires: -1, maxUses: -1 }));

        expect(res).toEqual({ error: null });
        expect(codes()[CODE]).toEqual({ maxUses: -1, expires: -1, createdBy: ADMIN.id });
    });

    test("creating an existing code overwrites it", async () => {
        codes()[CODE] = { maxUses: 1, expires: -1, createdBy: MOD.id };
        const expires = inOneHour();

        const res = await emit(adminSocket, "createInvite", auth(ADMIN, { code: CODE, expires, maxUses: 9 }));

        expect(res).toEqual({ error: null });
        expect(codes()[CODE]).toEqual({ maxUses: 9, expires, createdBy: ADMIN.id });
    });

    test("code, expires and maxUses are required", async () => {
        const noCode = await emit(adminSocket, "createInvite", auth(ADMIN, { expires: -1, maxUses: 3 }));
        const noExpires = await emit(adminSocket, "createInvite", auth(ADMIN, { code: CODE, maxUses: 3 }));
        const noMaxUses = await emit(adminSocket, "createInvite", auth(ADMIN, { code: CODE, expires: -1 }));

        expect(noCode).toEqual({ error: "No code supplied" });
        expect(noExpires).toEqual({ error: "No expires supplied" });
        expect(noMaxUses).toEqual({ error: "No maxUses supplied" });
        expect(codes()[CODE]).toBeUndefined();
    });

    test("members without manageInvites cannot create an invite", async () => {
        const user = await emit(userSocket, "createInvite", auth(USER, { code: CODE, expires: -1, maxUses: -1 }));
        const mod = await emit(modSocket, "createInvite", auth(MOD, { code: SECOND_CODE, expires: -1, maxUses: -1 }));

        expect(user?.error).toBeString();
        expect(mod?.error).toBeString();
        expect(codes()[CODE]).toBeUndefined();
        expect(codes()[SECOND_CODE]).toBeUndefined();
    });

    test("a wrong token creates nothing", async () => {
        const res = await emit(adminSocket, "createInvite", { id: ADMIN.id, token: "wrong-token", code: CODE, expires: -1, maxUses: -1 }, SILENCE);

        expect(res).toBe(NO_RESPONSE);
        expect(codes()[CODE]).toBeUndefined();
    });
});

describe("getInvites", () => {
    test("an admin gets the invites without member secrets", async () => {
        const expires = inOneHour();
        await emit(adminSocket, "createInvite", auth(ADMIN, { code: CODE, expires, maxUses: 3 }));
        await emit(adminSocket, "createInvite", auth(ADMIN, { code: SECOND_CODE, expires: -1, maxUses: -1 }));

        const res = await emit(adminSocket, "getInvites", auth(ADMIN));

        expect(res?.error).toBeNull();
        expect(res.invites[CODE].maxUses).toBe(3);
        expect(res.invites[CODE].expires).toBe(expires);
        expect(res.invites[SECOND_CODE].maxUses).toBe(-1);
        expect(res.invites[SECOND_CODE].expires).toBe(-1);
        expect(JSON.stringify(res)).not.toContain(ADMIN.token);
        expect(JSON.stringify(res)).not.toContain("stored-password-hash");
    });

    test("expired invites are removed when the list is requested", async () => {
        codes()[EXPIRED_CODE] = { maxUses: 5, expires: Date.now() - 1000, createdBy: ADMIN.id };
        codes()[CODE] = { maxUses: 5, expires: inOneHour(), createdBy: ADMIN.id };

        const res = await emit(adminSocket, "getInvites", auth(ADMIN));

        expect(res?.error).toBeNull();
        expect(res.invites[EXPIRED_CODE]).toBeUndefined();
        expect(res.invites[CODE]).toBeDefined();
        expect(codes()[EXPIRED_CODE]).toBeUndefined();
        expect(codes()[CODE]).toBeDefined();

        await settle();
        const logged = await queryDatabase(`SELECT text FROM auditlog WHERE text LIKE ?`, [`%${EXPIRED_CODE}%`]);
        expect(logged.length).toBeGreaterThan(0);
    });

    test("used up invites are removed when the list is requested", async () => {
        codes()[USED_CODE] = { maxUses: 0, expires: -1, createdBy: ADMIN.id };
        codes()[CODE] = { maxUses: 1, expires: -1, createdBy: ADMIN.id };

        const res = await emit(adminSocket, "getInvites", auth(ADMIN));

        expect(res?.error).toBeNull();
        expect(res.invites[USED_CODE]).toBeUndefined();
        expect(res.invites[CODE]).toBeDefined();
        expect(codes()[USED_CODE]).toBeUndefined();

        await settle();
        const logged = await queryDatabase(`SELECT text FROM auditlog WHERE text LIKE ?`, [`%${USED_CODE}%`]);
        expect(logged.length).toBeGreaterThan(0);
    });

    test("members without manageInvites get no invites", async () => {
        codes()[CODE] = { maxUses: 5, expires: -1, createdBy: ADMIN.id };
        codes()[EXPIRED_CODE] = { maxUses: 5, expires: Date.now() - 1000, createdBy: ADMIN.id };

        const user = await emit(userSocket, "getInvites", auth(USER));
        const mod = await emit(modSocket, "getInvites", auth(MOD));

        expect(user?.error).toBeString();
        expect(user.invites).toBeUndefined();
        expect(mod?.error).toBeString();
        expect(mod.invites).toBeUndefined();
        expect(codes()[EXPIRED_CODE]).toBeDefined();
    });
});

describe("deleteInvite", () => {
    test("an admin deletes an invite", async () => {
        codes()[CODE] = { maxUses: 5, expires: -1, createdBy: ADMIN.id };
        codes()[SECOND_CODE] = { maxUses: 5, expires: -1, createdBy: ADMIN.id };

        const res = await emit(adminSocket, "deleteInvite", auth(ADMIN, { code: CODE }));

        expect(res).toEqual({ error: null });
        expect(codes()[CODE]).toBeUndefined();
        expect(codes()[SECOND_CODE]).toBeDefined();

        const list = await emit(adminSocket, "getInvites", auth(ADMIN));
        expect(list.invites[CODE]).toBeUndefined();
        expect(list.invites[SECOND_CODE]).toBeDefined();
    });

    test("the code is required", async () => {
        codes()[CODE] = { maxUses: 5, expires: -1, createdBy: ADMIN.id };

        const res = await emit(adminSocket, "deleteInvite", auth(ADMIN));

        expect(res).toEqual({ error: "No code supplied" });
        expect(codes()[CODE]).toBeDefined();
    });

    test("members without manageInvites cannot delete an invite", async () => {
        codes()[CODE] = { maxUses: 5, expires: -1, createdBy: ADMIN.id };

        const user = await emit(userSocket, "deleteInvite", auth(USER, { code: CODE }));
        const mod = await emit(modSocket, "deleteInvite", auth(MOD, { code: CODE }));

        expect(user?.error).toBeString();
        expect(mod?.error).toBeString();
        expect(codes()[CODE]).toEqual({ maxUses: 5, expires: -1, createdBy: ADMIN.id });
    });

    test("a wrong token deletes nothing", async () => {
        codes()[CODE] = { maxUses: 5, expires: -1, createdBy: ADMIN.id };

        const res = await emit(adminSocket, "deleteInvite", { id: ADMIN.id, token: "wrong-token", code: CODE }, SILENCE);

        expect(res).toBe(NO_RESPONSE);
        expect(codes()[CODE]).toBeDefined();
    });
});
