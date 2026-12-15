import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { serverconfig } from "../../modules/functions/init/config.mjs";
import {
    ADMIN, DEFAULT_ROLE, MOD, NO_RESPONSE, OTHER, ROLE_ADMIN, ROLE_HELPER, ROLE_MOD, USER,
    auth, emit, openSocket, removeFixtures, seedFixtures, waitForEvent
} from "../security/helpers.mjs";
import { modal } from "./members-helpers.mjs";

const TEMP_ROLE = "9101";
const LOCKED_ROLE = "9102";

let socket;
let observer;
let knownRoles;
let savedFlags;

function tempRole(id, deletable) {
    return {
        info: { id, name: `Temp ${id}`, icon: null, color: "#ffffff", deletable, sortId: 9000, displaySeperate: 0 },
        permissions: {},
        members: [],
        token: []
    };
}

function roleIds() {
    return Object.keys(serverconfig.serverroles);
}

beforeAll(async () => {
    seedFixtures();
    knownRoles = new Set(roleIds());
    savedFlags = Object.fromEntries(roleIds().map(id => [id, serverconfig.serverroles[id].info.hasRole]));
    socket = await openSocket();
    observer = await openSocket();
});

beforeEach(() => {
    seedFixtures();
    serverconfig.serverroles[TEMP_ROLE] = tempRole(TEMP_ROLE, 1);
    serverconfig.serverroles[LOCKED_ROLE] = tempRole(LOCKED_ROLE, 0);
});

afterEach(() => {
    for (const id of roleIds()) {
        if (!knownRoles.has(id)) delete serverconfig.serverroles[id];
    }
    for (const [id, flag] of Object.entries(savedFlags)) {
        if (flag === undefined) delete serverconfig.serverroles[id].info.hasRole;
        else serverconfig.serverroles[id].info.hasRole = flag;
    }
});

afterAll(async () => {
    await removeFixtures();
});

describe("createRole", () => {
    test("a member with manageRoles creates a new empty role", async () => {
        const before = roleIds();
        const res = await emit(socket, "createRole", auth(MOD));
        const created = roleIds().filter(id => !before.includes(id));

        expect(res).toEqual({ type: "success", msg: "The role has been successfully created" });
        expect(created.length).toBe(1);

        const role = serverconfig.serverroles[created[0]];
        expect(role.info.id).toBe(created[0]);
        expect(role.info.name).toBe("New Role");
        expect(role.info.deletable).toBe(1);
        expect(role.members).toEqual([]);
        expect(role.token).toEqual([]);
        expect(role.permissions).toEqual({ readMessages: 1, sendMessages: 1, uploadFiles: 1 });
    });

    test("without manageRoles no role is created", async () => {
        const before = roleIds();
        const res = await emit(socket, "createRole", auth(USER));

        expect(res).toEqual({ type: "error", permission: "denied" });
        expect(roleIds()).toEqual(before);
    });
});

describe("deleteRole", () => {
    test("a member with manageRoles deletes a deletable role", async () => {
        const res = await emit(socket, "deleteRole", auth(MOD, { roleId: TEMP_ROLE }));

        expect(res).toEqual({ type: "success", msg: "The role has been successfully deleted" });
        expect(serverconfig.serverroles[TEMP_ROLE]).toBeUndefined();
    });

    test("a role marked as not deletable stays", async () => {
        const res = await emit(socket, "deleteRole", auth(MOD, { roleId: LOCKED_ROLE }));

        expect(res).toEqual({ type: "error", msg: "This role cant be deleted" });
        expect(serverconfig.serverroles[LOCKED_ROLE]).toBeDefined();
    });

    test("without manageRoles the role stays", async () => {
        const res = await emit(socket, "deleteRole", auth(USER, { roleId: TEMP_ROLE }));

        expect(res).toEqual({ type: "error", msg: "denied" });
        expect(serverconfig.serverroles[TEMP_ROLE]).toBeDefined();
    });
});

describe("updateRoleAppearance", () => {
    const appearance = {
        info: { name: "Renamed Helper", color: "#123456", background: "linear-gradient(red, blue)", backgroundClip: "text", displaySeperate: 1 }
    };

    test("a member with manageRoles changes name, color and display options", async () => {
        const broadcast = waitForEvent(observer, "updateMemberList");
        const res = await emit(socket, "updateRoleAppearance", auth(MOD, { roleId: ROLE_HELPER, data: appearance }));

        expect(res).toEqual({ type: "success", msg: "Role was updated successfully" });
        expect(serverconfig.serverroles[ROLE_HELPER].info).toMatchObject(appearance.info);
        expect(serverconfig.serverroles[ROLE_HELPER].info.id).toBe(ROLE_HELPER);
        expect(await broadcast).not.toBe(NO_RESPONSE);
    });

    test("without manageRoles nothing changes", async () => {
        const res = await emit(socket, "updateRoleAppearance", auth(USER, { roleId: ROLE_HELPER, data: appearance }));

        expect(res).toEqual({ type: "error", msg: "denied" });
        expect(serverconfig.serverroles[ROLE_HELPER].info.name).toBe("Sec Helper");
        expect(serverconfig.serverroles[ROLE_HELPER].info.color).toBe("#ffffff");
    });
});

describe("addUserToRole", () => {
    test("a moderator assigns a lower role", async () => {
        const broadcast = waitForEvent(observer, "updateMemberList");
        const res = await emit(socket, "addUserToRole", auth(MOD, { target: OTHER.id, role: ROLE_HELPER }));

        expect(res).toEqual({ type: "success", msg: "Role assigned" });
        expect(serverconfig.serverroles[ROLE_HELPER].members).toContain(OTHER.id);
        expect(await broadcast).not.toBe(NO_RESPONSE);
    });

    test("a moderator cannot assign a higher role", async () => {
        const notice = modal(socket, "Error!");
        const res = await emit(socket, "addUserToRole", auth(MOD, { target: OTHER.id, role: ROLE_ADMIN }), 500);

        expect(res).toBe(NO_RESPONSE);
        expect((await notice).message).toBe("You cant assign this role because the role is higher or equal yours");
        expect(serverconfig.serverroles[ROLE_ADMIN].members).toEqual([ADMIN.id]);
    });

    test("an administrator assigns any role", async () => {
        const res = await emit(socket, "addUserToRole", auth(ADMIN, { target: OTHER.id, role: ROLE_ADMIN }));

        expect(res).toEqual({ type: "success", msg: "Role assigned" });
        expect(serverconfig.serverroles[ROLE_ADMIN].members).toContain(OTHER.id);
    });

    test("without manageMembers nothing is assigned", async () => {
        const res = await emit(socket, "addUserToRole", auth(USER, { target: OTHER.id, role: ROLE_HELPER }));

        expect(res).toEqual({ type: "error", msg: "denied" });
        expect(serverconfig.serverroles[ROLE_HELPER].members).toEqual([USER.id]);
    });

    test("target and role are required", async () => {
        expect(await emit(socket, "addUserToRole", auth(MOD, { role: ROLE_HELPER }))).toEqual({ error: "Missing target user id" });
        expect(await emit(socket, "addUserToRole", auth(MOD, { target: OTHER.id }))).toEqual({ error: "Missing target role id" });
        expect(serverconfig.serverroles[ROLE_HELPER].members).toEqual([USER.id]);
    });
});

describe("getAllRoles", () => {
    test("a moderator gets the roles below the own one with the membership flag", async () => {
        const res = await emit(socket, "getAllRoles", auth(MOD, { group: "0", targetUser: USER.id }));
        expect(res?.type).toBe("success");

        const ids = res.data.map(entry => String(entry.info.id));
        expect(ids).toContain(ROLE_HELPER);
        expect(ids).toContain(DEFAULT_ROLE);
        expect(ids).not.toContain(ROLE_MOD);
        expect(ids).not.toContain(ROLE_ADMIN);

        const sortIds = res.data.map(entry => entry.info.sortId);
        expect(sortIds).toEqual([...sortIds].sort((a, b) => b - a));

        expect(res.data.find(entry => entry.info.id === ROLE_HELPER).info.hasRole).toBe(1);
        expect(res.data.find(entry => entry.info.id === TEMP_ROLE).info.hasRole).toBe(0);
    });

    test("an administrator gets every role", async () => {
        const res = await emit(socket, "getAllRoles", auth(ADMIN, { group: "0", targetUser: ADMIN.id }));
        const ids = res.data.map(entry => String(entry.info.id)).sort();

        expect(ids).toEqual(roleIds().sort());
        expect(res.data.find(entry => entry.info.id === ROLE_ADMIN).info.hasRole).toBe(1);
    });

    test("members without a management permission get no answer", async () => {
        expect(await emit(socket, "getAllRoles", auth(USER, { group: "0", targetUser: USER.id }), 500)).toBe(NO_RESPONSE);
    });
});

describe("getServerRoles", () => {
    test("a member with manageRoles gets the full role objects", async () => {
        const res = await emit(socket, "getServerRoles", auth(MOD));

        expect(Object.keys(res).sort()).toEqual(roleIds().sort());
        expect(res[ROLE_HELPER].members).toEqual([USER.id]);
        expect(res[ROLE_HELPER].token).toEqual(["KEY-A", "KEY-B"]);
        expect(res[ROLE_MOD].permissions).toEqual({ manageMembers: 1, manageRoles: 1 });
    });

    test("other members only get the role info", async () => {
        const res = await emit(socket, "getServerRoles", auth(USER));

        expect(Object.keys(res).sort()).toEqual(roleIds().sort());
        expect(res[ROLE_HELPER].info.name).toBe("Sec Helper");

        for (const entry of Object.values(res)) {
            expect(entry.token).toBeUndefined();
            expect(entry.members).toBeUndefined();
            expect(entry.permissions).toBeUndefined();
        }
    });
});

describe("resolveRole", () => {
    test("returns the role info without keys, members and permissions", async () => {
        const res = await emit(socket, "resolveRole", auth(USER, { target: ROLE_HELPER }));

        expect(res?.type).toBe("success");
        expect(res.data).toEqual({ info: serverconfig.serverroles[ROLE_HELPER].info });
    });

    test("a wrong token gets no answer", async () => {
        expect(await emit(socket, "resolveRole", { id: USER.id, token: MOD.token, target: ROLE_HELPER }, 500)).toBe(NO_RESPONSE);
    });
});

describe("resolveMemberRoles", () => {
    test("lists the role ids of the target member", async () => {
        const user = await emit(socket, "resolveMemberRoles", auth(OTHER, { target: USER.id }));
        const admin = await emit(socket, "resolveMemberRoles", auth(OTHER, { target: ADMIN.id }));

        expect([...user].sort()).toEqual([DEFAULT_ROLE, ROLE_HELPER]);
        expect([...admin].sort()).toEqual([DEFAULT_ROLE, ROLE_ADMIN]);
    });

    test("follows role changes", async () => {
        await emit(socket, "addUserToRole", auth(MOD, { target: OTHER.id, role: ROLE_HELPER }));
        const res = await emit(socket, "resolveMemberRoles", auth(USER, { target: OTHER.id }));

        expect([...res].sort()).toEqual([DEFAULT_ROLE, ROLE_HELPER]);
    });

    test("needs a target", async () => {
        expect(await emit(socket, "resolveMemberRoles", auth(USER))).toEqual({ error: "Member not found" });
    });
});

describe("checkPermission", () => {
    test("a single permission is granted or denied by role", async () => {
        const admin = await emit(socket, "checkPermission", auth(ADMIN, { permission: "manageRoles" }));
        const mod = await emit(socket, "checkPermission", auth(MOD, { permission: "manageRoles" }));
        const modBan = await emit(socket, "checkPermission", auth(MOD, { permission: "banMember" }));
        const user = await emit(socket, "checkPermission", auth(USER, { permission: "manageRoles" }));

        expect(admin.permission).toBe("granted");
        expect(mod.permission).toBe("granted");
        expect(modBan.permission).toBe("denied");
        expect(user.permission).toBe("denied");
    });

    test("the answer carries the own member object without secrets", async () => {
        const res = await emit(socket, "checkPermission", auth(MOD, { permission: "manageRoles" }));

        expect(res.user.id).toBe(MOD.id);
        expect(res.user.name).toBe(MOD.name);
        expect(res.user.token).toBeUndefined();
        expect(res.user.password).toBeUndefined();
        expect(res.user.loginName).toBeUndefined();
    });

    test("an unknown permission is denied with an error", async () => {
        const res = await emit(socket, "checkPermission", auth(ADMIN, { permission: "doesNotExist" }));

        expect(res.permission).toBe("denied");
        expect(res.error).toBe("Permission not found");
    });

    test("a list needs every permission by default", async () => {
        const both = await emit(socket, "checkPermission", auth(MOD, { permission: ["manageRoles", "manageMembers"] }));
        const partial = await emit(socket, "checkPermission", auth(MOD, { permission: ["manageRoles", "banMember"] }));

        expect(both.permission).toBe("granted");
        expect(partial.permission).toBe("denied");
    });

    test("a list with any needs one permission", async () => {
        const partial = await emit(socket, "checkPermission", auth(MOD, { permission: ["banMember", "manageRoles"], any: true }));
        const none = await emit(socket, "checkPermission", auth(MOD, { permission: ["banMember", "kickUsers"], any: true }));

        expect(partial.permission).toBe("granted");
        expect(none.permission).toBe("denied");
    });
});

describe("getPermissions", () => {
    test("returns the full permission list", async () => {
        const res = await emit(socket, "getPermissions", auth(USER));

        expect(res.error).toBeNull();
        expect(res.permissions.administrator.name).toBe("Administrator");
        expect(res.permissions.sendMessages.category).toContain("channelPerms");
        expect(Object.keys(res.permissions).length).toBeGreaterThan(20);
    });

    test("filters by category", async () => {
        const all = await emit(socket, "getPermissions", auth(USER));
        const res = await emit(socket, "getPermissions", auth(USER, { categories: ["channelPerms"] }));

        expect(res.permissions.sendMessages).toBeDefined();
        expect(res.permissions.administrator).toBeUndefined();
        expect(Object.keys(res.permissions).length).toBeLessThan(Object.keys(all.permissions).length);

        for (const entry of Object.values(res.permissions)) {
            expect(entry.category).toContain("channelPerms");
        }
    });

    test("a wrong token gets no answer", async () => {
        expect(await emit(socket, "getPermissions", { id: USER.id, token: MOD.token }, 500)).toBe(NO_RESPONSE);
    });
});
