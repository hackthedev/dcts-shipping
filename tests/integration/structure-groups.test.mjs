import { afterAll, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { usersocket } from "../../index.mjs";
import { hasPermission } from "../../modules/functions/chat/main.mjs";
import { serverconfig } from "../../modules/functions/init/config.mjs";
import {
    ADMIN, DEFAULT_ROLE, NO_RESPONSE, ROLE_HELPER, USER,
    auth, emit, openSocket, removeFixtures, seedFixtures, waitForEvent
} from "../security/helpers.mjs";
import {
    SILENCE, addCategory, addChannel, addGroup, removeGroups, removeGroupsExcept, waitForModal
} from "./structure-helpers.mjs";

const GROUP = "7701";
const HIDDEN_GROUP = "7702";
const LOCKED_GROUP = "7703";
const CATEGORY = "7711";
const CHANNEL_A = "7721";
const CHANNEL_B = "7722";

let adminSocket;
let userSocket;
let observer;
let knownGroups;
let savedUserSockets;

function seedGroups() {
    addGroup(GROUP, { name: "struct-visible" });
    addCategory(GROUP, CATEGORY);
    addChannel(GROUP, CATEGORY, CHANNEL_A);
    addChannel(GROUP, CATEGORY, CHANNEL_B, { type: "voice" });
    addGroup(HIDDEN_GROUP, { name: "struct-hidden", viewGroup: 0 });
    addGroup(LOCKED_GROUP, { name: "struct-locked", isDeletable: 0 });
}

beforeAll(async () => {
    seedFixtures();
    knownGroups = Object.keys(serverconfig.groups);
    adminSocket = await openSocket({ member: ADMIN });
    userSocket = await openSocket({ member: USER });
    observer = await openSocket();

    savedUserSockets = { [ADMIN.id]: usersocket[ADMIN.id], [USER.id]: usersocket[USER.id] };
    usersocket[ADMIN.id] = adminSocket.id;
    usersocket[USER.id] = userSocket.id;
});

beforeEach(() => {
    seedGroups();
});

afterAll(async () => {
    removeGroups(GROUP, HIDDEN_GROUP, LOCKED_GROUP);
    removeGroupsExcept(knownGroups);
    for (const [id, value] of Object.entries(savedUserSockets)) {
        if (value === undefined) delete usersocket[id];
        else usersocket[id] = value;
    }
    await removeFixtures();
});

describe("createGroup", () => {
    test("an admin creates a group with a default category and channel", async () => {
        const before = Object.keys(serverconfig.groups);
        const listUpdate = waitForEvent(observer, "updateGroupList");

        adminSocket.emit("createGroup", auth(ADMIN, { value: "struct-created" }));
        expect(await listUpdate).not.toBe(NO_RESPONSE);

        const created = Object.keys(serverconfig.groups).filter(id => !before.includes(id));
        expect(created).toHaveLength(1);

        const group = serverconfig.groups[created[0]];
        expect(group.info.id).toBe(created[0]);
        expect(group.info.name).toBe("struct-created");
        expect(group.info.isDeletable).toBe(1);
        expect(group.permissions[DEFAULT_ROLE].viewGroup).toBe(0);

        const categories = Object.values(group.channels.categories);
        expect(categories).toHaveLength(1);
        expect(categories[0].info.name).toBe("General");

        const channels = Object.values(categories[0].channel);
        expect(channels).toHaveLength(1);
        expect(channels[0].type).toBe("text");
        expect(channels[0].name).toBe("chat");

        expect(await hasPermission(USER.id, "viewGroup", created[0])).toBe(false);
        expect(await hasPermission(ADMIN.id, "viewGroup", created[0])).toBe(true);

        removeGroups(created[0]);
    });

    test("members without manageGroups get an error modal and no group", async () => {
        const before = Object.keys(serverconfig.groups);
        const modal = waitForModal(userSocket, "Missing permissions!");
        const listUpdate = waitForEvent(observer, "updateGroupList", () => true, SILENCE);

        userSocket.emit("createGroup", auth(USER, { value: "struct-denied" }));

        const shown = await modal;
        expect(shown).not.toBe(NO_RESPONSE);
        expect(shown.type).toBe("error");
        expect(await listUpdate).toBe(NO_RESPONSE);
        expect(Object.keys(serverconfig.groups)).toEqual(before);
    });

    test("a wrong token creates nothing", async () => {
        const before = Object.keys(serverconfig.groups);
        const listUpdate = waitForEvent(observer, "updateGroupList", () => true, SILENCE);

        adminSocket.emit("createGroup", { id: ADMIN.id, token: "wrong-token", value: "struct-wrong-token" });

        expect(await listUpdate).toBe(NO_RESPONSE);
        expect(Object.keys(serverconfig.groups)).toEqual(before);
    });
});

describe("deleteGroup", () => {
    test("an admin deletes a group", async () => {
        const listUpdate = waitForEvent(observer, "updateGroupList");

        adminSocket.emit("deleteGroup", auth(ADMIN, { group: GROUP }));

        expect(await listUpdate).not.toBe(NO_RESPONSE);
        expect(serverconfig.groups[GROUP]).toBeUndefined();
    });

    test("members without manageGroups cannot delete a group", async () => {
        const modal = waitForModal(userSocket, "Missing permissions!");
        const listUpdate = waitForEvent(observer, "updateGroupList", () => true, SILENCE);

        userSocket.emit("deleteGroup", auth(USER, { group: GROUP }));

        expect(await modal).not.toBe(NO_RESPONSE);
        expect(await listUpdate).toBe(NO_RESPONSE);
        expect(serverconfig.groups[GROUP].info.name).toBe("struct-visible");
    });

    test("a group marked as not deletable stays", async () => {
        const modal = waitForModal(adminSocket, "Error!");
        const listUpdate = waitForEvent(observer, "updateGroupList", () => true, SILENCE);

        adminSocket.emit("deleteGroup", auth(ADMIN, { group: LOCKED_GROUP }));

        const shown = await modal;
        expect(shown).not.toBe(NO_RESPONSE);
        expect(shown.message).toBe("This group cant be deleted.");
        expect(await listUpdate).toBe(NO_RESPONSE);
        expect(serverconfig.groups[LOCKED_GROUP]).toBeDefined();
    });
});

describe("updateGroupName", () => {
    test("an admin renames a group and sets its description", async () => {
        const listUpdate = waitForEvent(observer, "updateGroupList");
        const res = await emit(adminSocket, "updateGroupName", auth(ADMIN, {
            groupId: GROUP, groupName: "struct-renamed", groupDescription: "struct description"
        }));

        expect(res).toEqual({ type: "success", msg: "Group Name Updated" });
        expect(await listUpdate).not.toBe(NO_RESPONSE);
        expect(serverconfig.groups[GROUP].info.name).toBe("struct-renamed");
        expect(serverconfig.groups[GROUP].info.description).toBe("struct description");
    });

    test("an empty description is stored as null", async () => {
        serverconfig.groups[GROUP].info.description = "old description";
        const res = await emit(adminSocket, "updateGroupName", auth(ADMIN, {
            groupId: GROUP, groupName: "struct-renamed-again", groupDescription: ""
        }));

        expect(res?.type).toBe("success");
        expect(serverconfig.groups[GROUP].info.name).toBe("struct-renamed-again");
        expect(serverconfig.groups[GROUP].info.description).toBeNull();
    });

    test("markup in the name is escaped", async () => {
        const res = await emit(adminSocket, "updateGroupName", auth(ADMIN, {
            groupId: GROUP, groupName: "<img src=x onerror=alert(1)>", groupDescription: "<script>alert(1)</script>"
        }));

        expect(res?.type).toBe("success");
        expect(serverconfig.groups[GROUP].info.name).not.toContain("<");
        expect(serverconfig.groups[GROUP].info.name).toContain("&lt;img");
        expect(serverconfig.groups[GROUP].info.description).not.toContain("<");
    });

    test("members without manageGroups cannot rename a group", async () => {
        const modal = waitForModal(userSocket, "Missing permissions!");
        const res = await emit(userSocket, "updateGroupName", auth(USER, {
            groupId: GROUP, groupName: "struct-hijacked", groupDescription: "hijacked"
        }), SILENCE);

        expect(res).toBe(NO_RESPONSE);
        expect(await modal).not.toBe(NO_RESPONSE);
        expect(serverconfig.groups[GROUP].info.name).toBe("struct-visible");
        expect(serverconfig.groups[GROUP].info.description).toBeUndefined();
    });
});

describe("updateGroupIcon", () => {
    test("an admin sets the icon", async () => {
        const listUpdate = waitForEvent(observer, "updateGroupList");

        adminSocket.emit("updateGroupIcon", auth(ADMIN, { group: GROUP, value: "/uploads/struct-icon.png" }));

        expect(await listUpdate).not.toBe(NO_RESPONSE);
        expect(serverconfig.groups[GROUP].info.icon).toBe("/uploads/struct-icon.png");
    });

    test("an empty value falls back to the default picture", async () => {
        serverconfig.groups[GROUP].info.icon = "/uploads/struct-icon.png";
        const listUpdate = waitForEvent(observer, "updateGroupList");

        adminSocket.emit("updateGroupIcon", auth(ADMIN, { group: GROUP, value: "" }));

        expect(await listUpdate).not.toBe(NO_RESPONSE);
        expect(serverconfig.groups[GROUP].info.icon).toBe("/img/default_pfp.png");
    });

    test("markup in the icon value is neutralised", async () => {
        const listUpdate = waitForEvent(observer, "updateGroupList");

        adminSocket.emit("updateGroupIcon", auth(ADMIN, { group: GROUP, value: "\"><script>alert(1)</script>" }));

        expect(await listUpdate).not.toBe(NO_RESPONSE);
        expect(serverconfig.groups[GROUP].info.icon).not.toContain("<script");
    });

    test("members without manageGroups cannot change the icon", async () => {
        const modal = waitForModal(userSocket, "Missing permissions!");
        const listUpdate = waitForEvent(observer, "updateGroupList", () => true, SILENCE);

        userSocket.emit("updateGroupIcon", auth(USER, { group: GROUP, value: "/uploads/struct-hijacked.png" }));

        expect(await modal).not.toBe(NO_RESPONSE);
        expect(await listUpdate).toBe(NO_RESPONSE);
        expect(serverconfig.groups[GROUP].info.icon).toBe("/img/default_icon.png");
    });
});

describe("Group banner", () => {
    test("an admin sets the banner", async () => {
        const listUpdate = waitForEvent(observer, "updateGroupList");

        adminSocket.emit("updateGroupBanner", auth(ADMIN, { group: GROUP, value: "/uploads/struct-banner.png" }));

        expect(await listUpdate).not.toBe(NO_RESPONSE);
        expect(serverconfig.groups[GROUP].info.banner).toBe("/uploads/struct-banner.png");
    });

    test("markup in the banner value is escaped", async () => {
        const listUpdate = waitForEvent(observer, "updateGroupList");

        adminSocket.emit("updateGroupBanner", auth(ADMIN, { group: GROUP, value: "\"><script>alert(1)</script>" }));

        expect(await listUpdate).not.toBe(NO_RESPONSE);
        expect(serverconfig.groups[GROUP].info.banner).not.toContain("<");
        expect(serverconfig.groups[GROUP].info.banner).not.toContain("\"");
    });

    test("members without manageGroups cannot change the banner", async () => {
        const modal = waitForModal(userSocket, "Missing permissions!");
        const listUpdate = waitForEvent(observer, "updateGroupList", () => true, SILENCE);

        userSocket.emit("updateGroupBanner", auth(USER, { group: GROUP, value: "/uploads/struct-hijacked.png" }));

        expect(await modal).not.toBe(NO_RESPONSE);
        expect(await listUpdate).toBe(NO_RESPONSE);
        expect(serverconfig.groups[GROUP].info.banner).toBe("/img/default_banner.png");
    });

    test("getGroupBanner sends the banner to the requesting member only", async () => {
        serverconfig.groups[GROUP].info.banner = "/uploads/struct-current-banner.png";
        const userGets = waitForEvent(userSocket, "receiveGroupBanner");
        const observerGets = waitForEvent(observer, "receiveGroupBanner", () => true, SILENCE);

        userSocket.emit("getGroupBanner", auth(USER, { group: GROUP }));

        expect(await userGets).toBe("/uploads/struct-current-banner.png");
        expect(await observerGets).toBe(NO_RESPONSE);
    });

    test("getGroupBanner stays silent for a group the member cannot view", async () => {
        const userGets = waitForEvent(userSocket, "receiveGroupBanner", () => true, SILENCE);
        const adminGets = waitForEvent(adminSocket, "receiveGroupBanner");

        userSocket.emit("getGroupBanner", auth(USER, { group: HIDDEN_GROUP }));
        adminSocket.emit("getGroupBanner", auth(ADMIN, { group: HIDDEN_GROUP }));

        expect(await userGets).toBe(NO_RESPONSE);
        expect(await adminGets).toBe("/img/default_banner.png");
    });
});

describe("updateGroupPermissions", () => {
    test("an admin sets the permissions of a role in a group", async () => {
        const listUpdate = waitForEvent(observer, "updateGroupList");
        const treeUpdate = waitForEvent(observer, "receiveChannelTree");
        expect(await hasPermission(USER.id, "viewGroup", HIDDEN_GROUP)).toBe(false);

        const res = await emit(adminSocket, "updateGroupPermissions", auth(ADMIN, {
            groupId: HIDDEN_GROUP, roleId: ROLE_HELPER, perms: { viewGroup: 1, sendMessages: 0 }
        }));

        expect(res).toEqual({ type: "success", msg: "Group Permissions Updated" });
        expect(await listUpdate).not.toBe(NO_RESPONSE);
        expect(await treeUpdate).not.toBe(NO_RESPONSE);
        expect(serverconfig.groups[HIDDEN_GROUP].permissions[ROLE_HELPER]).toEqual({ viewGroup: 1, sendMessages: 0 });
        expect(serverconfig.groups[HIDDEN_GROUP].permissions[DEFAULT_ROLE]).toEqual({ viewGroup: 0 });
        expect(await hasPermission(USER.id, "viewGroup", HIDDEN_GROUP)).toBe(true);
    });

    test("members without manageGroups cannot change group permissions", async () => {
        const modal = waitForModal(userSocket, "Missing permissions!");
        const res = await emit(userSocket, "updateGroupPermissions", auth(USER, {
            groupId: HIDDEN_GROUP, roleId: DEFAULT_ROLE, perms: { viewGroup: 1 }
        }), SILENCE);

        expect(res).toBe(NO_RESPONSE);
        expect(await modal).not.toBe(NO_RESPONSE);
        expect(serverconfig.groups[HIDDEN_GROUP].permissions).toEqual({ [DEFAULT_ROLE]: { viewGroup: 0 } });
        expect(await hasPermission(USER.id, "viewGroup", HIDDEN_GROUP)).toBe(false);
    });
});

describe("Group roles", () => {
    test("addRoleToGroup grants the role access to the group", async () => {
        expect(await hasPermission(USER.id, "viewGroup", HIDDEN_GROUP)).toBe(false);

        const res = await emit(adminSocket, "addRoleToGroup", auth(ADMIN, { group: HIDDEN_GROUP, role: ROLE_HELPER }));

        expect(res).toEqual({ type: "success", msg: "Role was successfully added to the group" });
        expect(serverconfig.groups[HIDDEN_GROUP].permissions[ROLE_HELPER]).toEqual({ viewGroup: 1 });
        expect(await hasPermission(USER.id, "viewGroup", HIDDEN_GROUP)).toBe(true);
    });

    test("addRoleToGroup needs manageGroups", async () => {
        const res = await emit(userSocket, "addRoleToGroup", auth(USER, { group: HIDDEN_GROUP, role: ROLE_HELPER }));

        expect(res).toEqual({ type: "error", msg: "denied" });
        expect(serverconfig.groups[HIDDEN_GROUP].permissions[ROLE_HELPER]).toBeUndefined();
        expect(await hasPermission(USER.id, "viewGroup", HIDDEN_GROUP)).toBe(false);
    });

    test("removeRoleFromGroup removes the role entry", async () => {
        serverconfig.groups[HIDDEN_GROUP].permissions[ROLE_HELPER] = { viewGroup: 1 };
        expect(await hasPermission(USER.id, "viewGroup", HIDDEN_GROUP)).toBe(true);

        const res = await emit(adminSocket, "removeRoleFromGroup", auth(ADMIN, { group: HIDDEN_GROUP, role: ROLE_HELPER }));

        expect(res).toEqual({ type: "success", msg: "Role was successfully removed from the group" });
        expect(serverconfig.groups[HIDDEN_GROUP].permissions[ROLE_HELPER]).toBeUndefined();
        expect(await hasPermission(USER.id, "viewGroup", HIDDEN_GROUP)).toBe(false);
    });

    test("removeRoleFromGroup needs manageGroups", async () => {
        serverconfig.groups[HIDDEN_GROUP].permissions[ROLE_HELPER] = { viewGroup: 1 };

        const res = await emit(userSocket, "removeRoleFromGroup", auth(USER, { group: HIDDEN_GROUP, role: ROLE_HELPER }));

        expect(res).toEqual({ type: "error", msg: "denied" });
        expect(serverconfig.groups[HIDDEN_GROUP].permissions[ROLE_HELPER]).toEqual({ viewGroup: 1 });
    });
});

describe("getGroupList", () => {
    test("an admin sees every group", async () => {
        const list = waitForEvent(adminSocket, "receiveGroupList");

        adminSocket.emit("getGroupList", auth(ADMIN));

        const html = await list;
        expect(html).toBeString();
        expect(html).toContain(`data-group-id="${GROUP}"`);
        expect(html).toContain(`data-group-id="${HIDDEN_GROUP}"`);
        expect(html).toContain("struct-hidden");
    });

    test("a member only sees groups the default role may view", async () => {
        const list = waitForEvent(userSocket, "receiveGroupList");
        const observerGets = waitForEvent(observer, "receiveGroupList", () => true, SILENCE);

        userSocket.emit("getGroupList", auth(USER));

        const html = await list;
        expect(html).toBeString();
        expect(html).toContain(`data-group-id="${GROUP}"`);
        expect(html).toContain("struct-visible");
        expect(html).not.toContain(`data-group-id="${HIDDEN_GROUP}"`);
        expect(html).not.toContain("struct-hidden");
        expect(await observerGets).toBe(NO_RESPONSE);
    });

    test("a wrong token gets no list", async () => {
        const list = waitForEvent(userSocket, "receiveGroupList", () => true, SILENCE);

        userSocket.emit("getGroupList", { id: USER.id, token: "wrong-token" });

        expect(await list).toBe(NO_RESPONSE);
    });
});

describe("getGroupInfo", () => {
    test("an admin gets the group object", async () => {
        const res = await emit(adminSocket, "getGroupInfo", auth(ADMIN, { group: GROUP }));

        expect(res?.type).toBe("success");
        expect(res.data.info.id).toBe(GROUP);
        expect(res.data.info.name).toBe("struct-visible");
        expect(Object.keys(res.data.channels.categories[CATEGORY].channel).sort()).toEqual([CHANNEL_A, CHANNEL_B]);
        expect(res.data.permissions).toEqual({ [DEFAULT_ROLE]: { viewGroup: 1 } });
    });

    test("members without manageGroups get an error and no data", async () => {
        const res = await emit(userSocket, "getGroupInfo", auth(USER, { group: GROUP }));

        expect(res?.type).toBe("error");
        expect(res.data).toBeUndefined();
    });
});

describe("getGroupChannels", () => {
    test("an admin gets the full group structure", async () => {
        const res = await emit(adminSocket, "getGroupChannels", auth(ADMIN));

        expect(res?.type).toBeUndefined();
        expect(Object.keys(res).sort()).toEqual(Object.keys(serverconfig.groups).sort());
        expect(res[GROUP].channels.categories[CATEGORY].channel[CHANNEL_A].name).toBe(`struct-channel-${CHANNEL_A}`);
        expect(res[HIDDEN_GROUP].info.name).toBe("struct-hidden");
    });

    test("members without manageChannels or manageGroups get an error", async () => {
        const res = await emit(userSocket, "getGroupChannels", auth(USER));

        expect(res?.type).toBe("error");
        expect(res[GROUP]).toBeUndefined();
        expect(res[HIDDEN_GROUP]).toBeUndefined();
    });
});

describe("getGroupStats", () => {
    test("returns the channel count without permissions or channels", async () => {
        const res = await emit(adminSocket, "getGroupStats", auth(ADMIN, { group: GROUP }), 4000);

        expect(res?.type).toBe("success");
        expect(res.group.info.id).toBe(GROUP);
        expect(res.group.info.name).toBe("struct-visible");
        expect(res.group.channelCount).toBe(2);
        expect(res.group.permissions).toBeNull();
        expect(res.group.channels).toBeNull();
        expect(res.mostActiveUsers).toBeArray();
    });

    test("a missing group id is rejected", async () => {
        const res = await emit(adminSocket, "getGroupStats", auth(ADMIN));

        expect(res).toEqual({ type: "error", msg: "No group id passed." });
    });

    test("a wrong token gets no answer", async () => {
        const res = await emit(userSocket, "getGroupStats", { id: USER.id, token: "wrong-token", group: GROUP }, SILENCE);

        expect(res).toBe(NO_RESPONSE);
    });
});

describe("updateGroup", () => {
    test("an admin updates info and permissions in one call", async () => {
        const listUpdate = waitForEvent(observer, "updateGroupList");
        const treeUpdate = waitForEvent(observer, "receiveChannelTree");

        const res = await emit(adminSocket, "updateGroup", auth(ADMIN, {
            groupId: GROUP,
            data: {
                info: {
                    name: "struct-updated",
                    icon: "/uploads/struct-updated-icon.png",
                    banner: "/uploads/struct-updated-banner.png",
                    description: "updated description",
                    sortId: 7
                },
                permissions: { [DEFAULT_ROLE]: { viewGroup: 0 }, [ROLE_HELPER]: { viewGroup: 1 } }
            }
        }));

        expect(res).toEqual({ error: null });
        expect(await listUpdate).not.toBe(NO_RESPONSE);
        expect(await treeUpdate).not.toBe(NO_RESPONSE);

        const group = serverconfig.groups[GROUP];
        expect(group.info.name).toBe("struct-updated");
        expect(group.info.icon).toBe("/uploads/struct-updated-icon.png");
        expect(group.info.banner).toBe("/uploads/struct-updated-banner.png");
        expect(group.info.description).toBe("updated description");
        expect(group.info.sortId).toBe(7);
        expect(group.info.id).toBe(GROUP);
        expect(group.permissions).toEqual({ [DEFAULT_ROLE]: { viewGroup: 0 }, [ROLE_HELPER]: { viewGroup: 1 } });
        expect(Object.keys(group.channels.categories[CATEGORY].channel).sort()).toEqual([CHANNEL_A, CHANNEL_B]);
    });

    test("fields that are not sent stay untouched", async () => {
        const res = await emit(adminSocket, "updateGroup", auth(ADMIN, {
            groupId: GROUP, data: { info: { name: "struct-only-name" } }
        }));

        expect(res).toEqual({ error: null });
        expect(serverconfig.groups[GROUP].info.name).toBe("struct-only-name");
        expect(serverconfig.groups[GROUP].info.icon).toBe("/img/default_icon.png");
        expect(serverconfig.groups[GROUP].permissions).toEqual({ [DEFAULT_ROLE]: { viewGroup: 1 } });
    });

    test("missing data, missing group id and unknown groups are rejected", async () => {
        const before = JSON.stringify(serverconfig.groups[GROUP]);

        const noData = await emit(adminSocket, "updateGroup", auth(ADMIN, { groupId: GROUP }));
        expect(noData).toEqual({ type: "error", msg: "No data provided" });

        const noGroup = await emit(adminSocket, "updateGroup", auth(ADMIN, { data: { info: { name: "x" } } }));
        expect(noGroup).toEqual({ type: "error", msg: "No groupId provided" });

        const unknown = await emit(adminSocket, "updateGroup", auth(ADMIN, { groupId: "7799", data: { info: { name: "x" } } }));
        expect(unknown).toEqual({ type: "error", msg: "Group not found" });

        expect(serverconfig.groups["7799"]).toBeUndefined();
        expect(JSON.stringify(serverconfig.groups[GROUP])).toBe(before);
    });

    test("members without permission cannot update a group", async () => {
        const res = await emit(userSocket, "updateGroup", auth(USER, {
            groupId: HIDDEN_GROUP,
            data: { info: { name: "struct-hijacked" }, permissions: { [DEFAULT_ROLE]: { viewGroup: 1 } } }
        }));

        expect(res?.type).toBe("error");
        expect(serverconfig.groups[HIDDEN_GROUP].info.name).toBe("struct-hidden");
        expect(serverconfig.groups[HIDDEN_GROUP].permissions).toEqual({ [DEFAULT_ROLE]: { viewGroup: 0 } });
    });
});
