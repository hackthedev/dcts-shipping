import { afterAll, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { serverconfig } from "../../modules/functions/init/config.mjs";
import { saveMemberToDB } from "../../modules/functions/mysql/helper.mjs";
import { queryDatabase } from "../../modules/functions/mysql/mysql.mjs";
import {
    ADMIN, CHANNEL_OPEN, CHANNEL_PRIVATE, DEFAULT_ROLE, MEMBERS, MOD, NO_RESPONSE, OTHER, ROLE_ADMIN, ROLE_MOD, USER,
    auth, emit, openSocket, removeFixtures, seedFixtures, waitForEvent
} from "../security/helpers.mjs";
import { sleep, until } from "./members-helpers.mjs";

let socket;
let observer;

function stored(member) {
    return serverconfig.servermembers[member.id];
}

function expectNoSecrets(entry) {
    expect(entry.token).toBeUndefined();
    expect(entry.password).toBeUndefined();
    expect(entry.loginName).toBeUndefined();
}

beforeAll(async () => {
    seedFixtures();
    socket = await openSocket();
    observer = await openSocket();
});

beforeEach(() => {
    seedFixtures();
});

afterAll(async () => {
    await removeFixtures();
});

describe("getMemberList", () => {
    test("lists the members that can view the channel with their highest role", async () => {
        const res = await emit(socket, "getMemberList", auth(USER, { group: "0", channel: CHANNEL_OPEN }), 4000);

        expect(res.index).toBe(-1);
        for (const member of MEMBERS) {
            expect(res.members[member.id].name).toBe(member.name);
            expectNoSecrets(res.members[member.id]);
        }

        expect(res.members[MOD.id].highestRole.info.id).toBe(ROLE_MOD);
        expect(res.members[OTHER.id].highestRole.info.id).toBe(DEFAULT_ROLE);
        expect(res.members[MOD.id].highestRole.members).toBeUndefined();
        expect(res.members[MOD.id].highestRole.permissions).toBeUndefined();
    });

    test("leaves out members that cannot view the channel", async () => {
        const res = await emit(socket, "getMemberList", auth(ADMIN, { group: "0", channel: CHANNEL_PRIVATE }), 4000);

        expect(res.members[ADMIN.id].name).toBe(ADMIN.name);
        expect(res.members[USER.id]).toBeUndefined();
        expect(res.members[OTHER.id]).toBeUndefined();
    });

    test("needs a channel", async () => {
        const res = await emit(socket, "getMemberList", auth(USER, { group: "0" }));
        expect(res).toEqual({ error: "Missing channel id from memberlist" });
    });

    test("is denied without viewGroup", async () => {
        const permissions = serverconfig.groups["0"].permissions[DEFAULT_ROLE];
        const previous = permissions.viewGroup;
        permissions.viewGroup = 0;

        try {
            const res = await emit(socket, "getMemberList", auth(USER, { group: "0", channel: CHANNEL_OPEN }));
            expect(res).toEqual({ error: "You arent allowed to view this group", type: "error" });
        } finally {
            permissions.viewGroup = previous;
        }
    });
});

describe("getMemberProfile", () => {
    test("returns the member with roles and the requested position", async () => {
        const res = await emit(socket, "getMemberProfile", auth(USER, { target: MOD.id, posX: 12, posY: 34 }));

        expect(res.error).toBeNull();
        expect(res.left).toBe(12);
        expect(res.top).toBe(34);
        expect(res.member.id).toBe(MOD.id);
        expect(res.member.name).toBe(MOD.name);
        expect(res.member.roles.map(entry => entry.id)).toEqual([ROLE_MOD, DEFAULT_ROLE]);
        expectNoSecrets(res.member);
    });

    test("an unknown target has no profile", async () => {
        const res = await emit(socket, "getMemberProfile", auth(USER, { target: "299999999997", posX: 0, posY: 0 }));

        expect(res.error).toBeNull();
        expect(res.member).toBeNull();
    });

    test("a wrong token gets no answer", async () => {
        expect(await emit(socket, "getMemberProfile", { id: USER.id, token: MOD.token, target: MOD.id }, 500)).toBe(NO_RESPONSE);
    });
});

describe("getServerMembers", () => {
    test("returns every member with the color of the highest role", async () => {
        serverconfig.serverroles[ROLE_ADMIN].info.color = "#aa0000";
        const res = await emit(socket, "getServerMembers", auth(USER));

        for (const member of MEMBERS) expect(res[member.id].id).toBe(member.id);
        expect(res[ADMIN.id].color).toBe("#aa0000");
        expect(res[USER.id].color).toBe("#ffffff");
    });
});

describe("getUserFromId", () => {
    test("returns the target member without secrets", async () => {
        const res = await emit(socket, "getUserFromId", auth(USER, { target: MOD.id }));

        expect(res.type).toBe("success");
        expect(res.user.id).toBe(MOD.id);
        expect(res.user.name).toBe(MOD.name);
        expectNoSecrets(res.user);
    });

    test("a wrong token gets no answer", async () => {
        expect(await emit(socket, "getUserFromId", { id: USER.id, token: MOD.token, target: MOD.id }, 500)).toBe(NO_RESPONSE);
    });
});

describe("resolveMember", () => {
    test("returns the target member without secrets", async () => {
        const res = await emit(socket, "resolveMember", auth(USER, { target: ADMIN.id }));

        expect(res.type).toBe("success");
        expect(res.data.id).toBe(ADMIN.id);
        expect(res.data.name).toBe(ADMIN.name);
        expectNoSecrets(res.data);
    });

    test("needs a target", async () => {
        expect(await emit(socket, "resolveMember", auth(USER))).toEqual({ error: "No target member id provided" });
    });

    test("a wrong token gets no answer", async () => {
        expect(await emit(socket, "resolveMember", { id: USER.id, token: MOD.token, target: ADMIN.id }, 500)).toBe(NO_RESPONSE);
    });
});

describe("updateMember", () => {
    test("stores the new profile, answers with it and notifies everyone", async () => {
        const broadcast = waitForEvent(observer, "memberUpdated");
        const res = await emit(socket, "updateMember", auth(USER, { name: "Renamed User", status: "busy", aboutme: "about me" }), 4000);

        expect(res.id).toBe(USER.id);
        expect(res.name).toBe("Renamed User");
        expect(res.status).toBe("busy");
        expect(stored(USER).name).toBe("Renamed User");
        expect(stored(USER).status).toBe("busy");
        expect(stored(USER).aboutme).toBe("about me");
        expect(stored(USER).token).toBe(USER.token);
        expect(await broadcast).not.toBe(NO_RESPONSE);

        const saved = await until(async () => {
            const rows = await queryDatabase(`SELECT name, status FROM members WHERE id = ?`, [USER.id]);
            return rows[0]?.name === "Renamed User" && rows[0]?.status === "busy";
        });
        expect(saved).toBe(true);
    });

    test("keeps the existing name when cleanup turns the supplied name into null", async () => {
        await saveMemberToDB(USER.id, {id: USER.id, name: USER.name, status: "old"});
        for (const [index, name] of ["null", "undefined", null].entries()) {
            const status = "updated " + index;
            await saveMemberToDB(USER.id, {id: USER.id, name, status});
            const [row] = await queryDatabase("SELECT name, status FROM members WHERE id = ?", [USER.id]);
            expect(row).toEqual({name: USER.name, status});
        }
    });

    test("clears empty profile fields without changing the status", async () => {
        await emit(socket, "updateMember", auth(USER, {status: "busy", aboutme: "old", banner: "/old"}));
        const result = await emit(socket, "updateMember", auth(USER, {aboutme: null, banner: "  "}));
        expect(result).toMatchObject({status: "busy", aboutme: null, banner: null});

        await emit(socket, "updateMember", auth(USER, {status: "", aboutme: "  "}));
        const [row] = await queryDatabase("SELECT status, aboutme, banner FROM members WHERE id = ?", [USER.id]);
        expect(row).toEqual({status: null, aboutme: null, banner: null});
    });

    test("strips markup from name and status", async () => {
        await emit(socket, "updateMember", auth(USER, { name: "<b>Bold</b>", status: "<i>away</i>" }), 4000);

        expect(stored(USER).name).toBe("Bold");
        expect(stored(USER).status).toBe("away");
    });

    test("only changes the own member", async () => {
        await emit(socket, "updateMember", auth(USER, { status: "mine" }), 4000);

        expect(stored(USER).status).toBe("mine");
        expect(stored(OTHER).status).toBeUndefined();
        expect(stored(OTHER).name).toBe(OTHER.name);
    });
});

describe("getMemberPublicKey", () => {
    test("returns the public key of the target", async () => {
        stored(OTHER).publicKey = "members-test-public-key";
        const res = await emit(socket, "getMemberPublicKey", auth(USER, { target: OTHER.id }));

        expect(res).toEqual({ error: null, publicKey: "members-test-public-key" });
    });

    test("returns null for a member without key", async () => {
        const res = await emit(socket, "getMemberPublicKey", auth(USER, { target: MOD.id }));
        expect(res).toEqual({ error: null, publicKey: null });
    });

    test("needs a target", async () => {
        const res = await emit(socket, "getMemberPublicKey", auth(USER));
        expect(res).toEqual({ error: "No target member specified", publicKey: null });
    });

    test("a wrong token gets no answer", async () => {
        expect(await emit(socket, "getMemberPublicKey", { id: USER.id, token: MOD.token, target: OTHER.id }, 500)).toBe(NO_RESPONSE);
    });
});

describe("setPFP", () => {
    test("stores the icon and refreshes the member list", async () => {
        const broadcast = waitForEvent(observer, "updateMemberList");
        socket.emit("setPFP", auth(USER, { icon: "/uploads/members-test.png" }));

        expect(await until(() => stored(USER).icon === "/uploads/members-test.png")).toBe(true);
        expect(await broadcast).not.toBe(NO_RESPONSE);

        const res = await emit(socket, "resolveMember", auth(OTHER, { target: USER.id }));
        expect(res.data.icon).toBe("/uploads/members-test.png");
    });

    test("a wrong token changes nothing", async () => {
        socket.emit("setPFP", { id: USER.id, token: MOD.token, icon: "/uploads/hijacked.png" });
        await sleep(400);

        expect(stored(USER).icon).toBeUndefined();
    });
});

describe("setStatus", () => {
    test("stores the status and refreshes the member list", async () => {
        const broadcast = waitForEvent(observer, "updateMemberList");
        socket.emit("setStatus", auth(USER, { status: "in a meeting" }));

        expect(await until(() => stored(USER).status === "in a meeting")).toBe(true);
        expect(await broadcast).not.toBe(NO_RESPONSE);

        const res = await emit(socket, "resolveMember", auth(OTHER, { target: USER.id }));
        expect(res.data.status).toBe("in a meeting");
    });

    test("escapes markup", async () => {
        socket.emit("setStatus", auth(USER, { status: "<b>away</b>" }));

        expect(await until(() => stored(USER).status !== undefined)).toBe(true);
        expect(stored(USER).status).toBe("&lt;b&gt;away&lt;/b&gt;");
    });

    test("a wrong token changes nothing", async () => {
        socket.emit("setStatus", { id: USER.id, token: MOD.token, status: "hijacked" });
        await sleep(400);

        expect(stored(USER).status).toBeUndefined();
    });
});

describe("setUsername", () => {
    test("stores the display name and refreshes the member list", async () => {
        const broadcast = waitForEvent(observer, "updateMemberList");
        socket.emit("setUsername", auth(USER, { username: "Fresh Name" }));

        expect(await until(() => stored(USER).name === "Fresh Name")).toBe(true);
        expect(await broadcast).not.toBe(NO_RESPONSE);

        const res = await emit(socket, "resolveMember", auth(OTHER, { target: USER.id }));
        expect(res.data.name).toBe("Fresh Name");
    });

    test("escapes markup", async () => {
        socket.emit("setUsername", auth(USER, { username: "<Bob>" }));

        expect(await until(() => stored(USER).name !== USER.name)).toBe(true);
        expect(stored(USER).name).toBe("&lt;Bob&gt;");
    });

    test("a wrong token changes nothing", async () => {
        socket.emit("setUsername", { id: USER.id, token: MOD.token, username: "Hijacked" });
        await sleep(400);

        expect(stored(USER).name).toBe(USER.name);
    });
});

describe("exportAccount", () => {
    test("returns the own account including the credentials", async () => {
        const res = await emit(socket, "exportAccount", auth(USER));

        expect(res.account.id).toBe(USER.id);
        expect(res.account.token).toBe(USER.token);
        expect(res.account.loginName).toBe("sec_user");
        expect(res.account.name).toBe(USER.name);
    });

    test("a wrong token gets no answer", async () => {
        expect(await emit(socket, "exportAccount", { id: USER.id, token: MOD.token }, 500)).toBe(NO_RESPONSE);
    });
});

describe("importAccount", () => {
    test("accepts an exported account that matches the stored one", async () => {
        const exported = await emit(socket, "exportAccount", auth(USER));
        const res = await emit(socket, "importAccount", { account: exported.account });

        expect(res).toEqual({ error: null });
        expect(stored(USER).token).toBe(USER.token);
        expect(stored(USER).name).toBe(USER.name);
    });

    test("rejects an existing account with a different token", async () => {
        const exported = await emit(socket, "exportAccount", auth(USER));
        const res = await emit(socket, "importAccount", { account: { ...exported.account, token: "9".repeat(48) } });

        expect(res).toEqual({ error: "Account already exists and token doesnt match!" });
        expect(stored(USER).token).toBe(USER.token);
    });

    test("rejects an existing account with a different password", async () => {
        const exported = await emit(socket, "exportAccount", auth(USER));
        const res = await emit(socket, "importAccount", { account: { ...exported.account, password: "other-hash" } });

        expect(res).toEqual({ error: "Account already exists and password doesnt match!" });
        expect(stored(USER).password).toBe("stored-password-hash");
    });
});
