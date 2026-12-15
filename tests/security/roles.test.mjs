import { afterAll, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { serverconfig } from "../../modules/functions/init/config.mjs";
import {
    ADMIN, MOD, OTHER, ROLE_ADMIN, ROLE_HELPER, ROLE_MOD, USER,
    auth, emit, openSocket, removeFixtures, seedFixtures
} from "./helpers.mjs";

let socket;

function roleOrder() {
    return Object.keys(serverconfig.serverroles)
        .sort((a, b) => serverconfig.serverroles[b].info.sortId - serverconfig.serverroles[a].info.sortId);
}

function normalizeSortIds() {
    const order = roleOrder().reverse();
    order.forEach((id, index) => serverconfig.serverroles[id].info.sortId = index);
}

beforeAll(async () => {
    seedFixtures();
    socket = await openSocket();
});

beforeEach(() => {
    seedFixtures();
    normalizeSortIds();
});

afterAll(async () => {
    await removeFixtures();
});

describe("Removing roles from members", () => {
    test("needs manageMembers", async () => {
        const res = await emit(socket, "removeUserFromRole", auth(USER, { target: ADMIN.id, role: ROLE_ADMIN }));
        expect(res).toEqual({ type: "error", msg: "denied" });
        expect(serverconfig.serverroles[ROLE_ADMIN].members).toContain(ADMIN.id);
    });

    test("a moderator cannot take the admin role from an admin", async () => {
        const res = await emit(socket, "removeUserFromRole", auth(MOD, { target: ADMIN.id, role: ROLE_ADMIN }));
        expect(res?.type).toBe("error");
        expect(serverconfig.serverroles[ROLE_ADMIN].members).toContain(ADMIN.id);
    });

    test("a moderator cannot take a role from a higher ranked member", async () => {
        serverconfig.serverroles[ROLE_HELPER].members.push(ADMIN.id);
        const res = await emit(socket, "removeUserFromRole", auth(MOD, { target: ADMIN.id, role: ROLE_HELPER }));

        expect(res?.type).toBe("error");
        expect(serverconfig.serverroles[ROLE_HELPER].members).toContain(ADMIN.id);
    });

    test("a moderator can remove a lower role from a lower ranked member", async () => {
        const res = await emit(socket, "removeUserFromRole", auth(MOD, { target: USER.id, role: ROLE_HELPER }));
        expect(res).toEqual({ type: "success", msg: "Role removed" });
        expect(serverconfig.serverroles[ROLE_HELPER].members).not.toContain(USER.id);
    });
});

describe("Editing role permissions", () => {
    test("needs manageRoles", async () => {
        const res = await emit(socket, "saveRolePermissions", auth(USER, { role: ROLE_HELPER, permissions: { administrator: 1 } }));
        expect(res).toEqual({ type: "error", msg: "denied" });
        expect(serverconfig.serverroles[ROLE_HELPER].permissions.administrator).toBeUndefined();
    });

    test("a moderator cannot grant administrator", async () => {
        const res = await emit(socket, "saveRolePermissions", auth(MOD, { role: ROLE_HELPER, permissions: { administrator: 1 } }));
        expect(res?.type).toBe("error");
        expect(serverconfig.serverroles[ROLE_HELPER].permissions.administrator).toBeUndefined();
    });

    test("a moderator cannot edit the own or a higher role", async () => {
        const own = await emit(socket, "saveRolePermissions", auth(MOD, { role: ROLE_MOD, permissions: { manageServer: 1 } }));
        const higher = await emit(socket, "saveRolePermissions", auth(MOD, { role: ROLE_ADMIN, permissions: {} }));

        expect(own?.type).toBe("error");
        expect(higher?.type).toBe("error");
        expect(serverconfig.serverroles[ROLE_MOD].permissions.manageServer).toBeUndefined();
        expect(serverconfig.serverroles[ROLE_ADMIN].permissions.administrator).toBe(1);
    });

    test("a moderator can edit a lower role", async () => {
        const res = await emit(socket, "saveRolePermissions", auth(MOD, { role: ROLE_HELPER, permissions: { sendMessages: 1 } }));
        expect(res?.type).toBe("success");
        expect(serverconfig.serverroles[ROLE_HELPER].permissions).toEqual({ sendMessages: 1 });
    });

    test("an administrator can grant administrator", async () => {
        const res = await emit(socket, "saveRolePermissions", auth(ADMIN, { role: ROLE_HELPER, permissions: { administrator: 1 } }));
        expect(res?.type).toBe("success");
        expect(serverconfig.serverroles[ROLE_HELPER].permissions.administrator).toBe(1);
    });
});

describe("Role hierarchy", () => {
    test("a moderator cannot move the own role to the top", async () => {
        const before = Object.fromEntries(roleOrder().map(id => [id, serverconfig.serverroles[id].info.sortId]));
        const sorted = [ROLE_MOD, ...roleOrder().filter(id => id !== ROLE_MOD)];

        const res = await emit(socket, "updateRoleHierarchy", auth(MOD, { sorted }));
        const after = Object.fromEntries(roleOrder().map(id => [id, serverconfig.serverroles[id].info.sortId]));

        expect(res?.type).toBe("error");
        expect(after).toEqual(before);
    });

    test("a moderator can reorder roles below the own one", async () => {
        const order = roleOrder();
        const below = order.slice(order.indexOf(ROLE_MOD) + 1);
        expect(below.length).toBeGreaterThanOrEqual(2);

        const swapped = [...below];
        [swapped[0], swapped[1]] = [swapped[1], swapped[0]];
        const sorted = [...order.slice(0, order.indexOf(ROLE_MOD) + 1), ...swapped];

        const res = await emit(socket, "updateRoleHierarchy", auth(MOD, { sorted }));
        expect(res?.type).toBe("success");
        expect(roleOrder()).toEqual(sorted);
    });

    test("without manageRoles nothing changes", async () => {
        const before = roleOrder();
        const res = await emit(socket, "updateRoleHierarchy", auth(USER, { sorted: [...before].reverse() }));

        expect(res).toEqual({ type: "error", msg: "denied" });
        expect(roleOrder()).toEqual(before);
    });
});

describe("Role keys", () => {
    test("redeeming removes exactly the used key", async () => {
        const res = await emit(socket, "redeemKey", auth(OTHER, { key: "KEY-A" }));
        expect(res?.error).toBeNull();
        expect(serverconfig.serverroles[ROLE_HELPER].members).toContain(OTHER.id);
        expect(serverconfig.serverroles[ROLE_HELPER].token).toEqual(["KEY-B"]);

        const again = await emit(socket, "redeemKey", auth(MOD, { key: "KEY-A" }));
        expect(again?.error).toBe("Key not found!");
        expect(serverconfig.serverroles[ROLE_HELPER].members).not.toContain(MOD.id);
    });
});
