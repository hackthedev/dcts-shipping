import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { hasPermission } from "../../modules/functions/chat/main.mjs";
import { serverconfig } from "../../modules/functions/init/config.mjs";
import {
    ADMIN, CHANNEL_OPEN, CHANNEL_PRIVATE, DEFAULT_ROLE, MOD, NO_RESPONSE, ROLE_HELPER, ROLE_MOD, USER,
    auth, emit, openSocket, removeFixtures, seedFixtures, waitForEvent
} from "../security/helpers.mjs";
import {
    SILENCE, addCategory, addChannel, addGroup, channelsOf, removeGroups, settle
} from "./structure-helpers.mjs";

const GROUP = "7741";
const HIDDEN_GROUP = "7742";
const CATEGORY_A = "7751";
const CATEGORY_B = "7752";
const HIDDEN_CATEGORY = "7753";
const CHANNEL_ONE = "7761";
const CHANNEL_TWO = "7762";
const CHANNEL_THREE = "7763";
const CHANNEL_LOCKED = "7764";
const CHANNEL_HIDDEN = "7765";

let adminSocket;
let modSocket;
let userSocket;
let observer;
let savedDefaultChannel;

function seedStructure() {
    addGroup(GROUP, { name: "struct-channels" });
    addCategory(GROUP, CATEGORY_A, { sortId: 2 });
    addCategory(GROUP, CATEGORY_B, { sortId: 1 });
    addChannel(GROUP, CATEGORY_A, CHANNEL_ONE, { name: "struct-one", sortId: 3 });
    addChannel(GROUP, CATEGORY_A, CHANNEL_TWO, { name: "struct-two", sortId: 2 });
    addChannel(GROUP, CATEGORY_A, CHANNEL_LOCKED, {
        name: "struct-locked",
        sortId: 1,
        permissions: { [DEFAULT_ROLE]: { viewChannel: 0, sendMessages: 0, viewChannelHistory: 0 } }
    });
    addChannel(GROUP, CATEGORY_B, CHANNEL_THREE, { name: "struct-three", type: "voice" });

    addGroup(HIDDEN_GROUP, { name: "struct-hidden-channels", viewGroup: 0 });
    addCategory(HIDDEN_GROUP, HIDDEN_CATEGORY);
    addChannel(HIDDEN_GROUP, HIDDEN_CATEGORY, CHANNEL_HIDDEN, { name: "struct-hidden-channel", permissions: {} });
}

function allChannelIds() {
    return [
        ...Object.keys(channelsOf(GROUP, CATEGORY_A)),
        ...Object.keys(channelsOf(GROUP, CATEGORY_B))
    ];
}

beforeAll(async () => {
    seedFixtures();
    savedDefaultChannel = serverconfig.serverinfo.defaultChannel;
    adminSocket = await openSocket({ member: ADMIN });
    modSocket = await openSocket({ member: MOD });
    userSocket = await openSocket({ member: USER });
    observer = await openSocket();
});

beforeEach(() => {
    seedFixtures();
    seedStructure();
    serverconfig.serverinfo.defaultChannel = savedDefaultChannel;
});

afterEach(async () => {
    await settle();
});

afterAll(async () => {
    removeGroups(GROUP, HIDDEN_GROUP);
    serverconfig.serverinfo.defaultChannel = savedDefaultChannel;
    await removeFixtures();
});

describe("createChannel", () => {
    test("an admin creates a text channel that is locked for the default role", async () => {
        const before = allChannelIds();
        const treeUpdate = waitForEvent(observer, "receiveChannelTree");

        const res = await emit(adminSocket, "createChannel", auth(ADMIN, {
            group: GROUP, category: CATEGORY_B, value: "struct-created", type: "text"
        }));

        expect(res).toEqual({ error: null });
        expect(await treeUpdate).not.toBe(NO_RESPONSE);

        const created = Object.keys(channelsOf(GROUP, CATEGORY_B)).filter(id => !before.includes(id));
        expect(created).toHaveLength(1);

        const channel = channelsOf(GROUP, CATEGORY_B)[created[0]];
        expect(channel.id).toBe(created[0]);
        expect(channel.name).toBe("struct-created");
        expect(channel.type).toBe("text");
        expect(channel.permissions[DEFAULT_ROLE].sendMessages).toBe(0);
        expect(Object.keys(channelsOf(GROUP, CATEGORY_A)).sort()).toEqual([CHANNEL_ONE, CHANNEL_TWO, CHANNEL_LOCKED].sort());

        expect(await hasPermission(USER.id, "sendMessages", created[0])).toBe(false);
        expect(await hasPermission(ADMIN.id, "sendMessages", created[0])).toBe(true);
    });

    test("a member with manageChannels creates a voice channel", async () => {
        serverconfig.serverroles[ROLE_MOD].permissions.manageChannels = 1;
        const before = allChannelIds();

        const res = await emit(modSocket, "createChannel", auth(MOD, {
            group: GROUP, category: CATEGORY_A, value: "struct-voice", type: "voice"
        }));

        expect(res).toEqual({ error: null });
        const created = Object.keys(channelsOf(GROUP, CATEGORY_A)).filter(id => !before.includes(id));
        expect(created).toHaveLength(1);
        expect(channelsOf(GROUP, CATEGORY_A)[created[0]].type).toBe("voice");
        expect(channelsOf(GROUP, CATEGORY_A)[created[0]].name).toBe("struct-voice");
    });

    test("markup is stripped from the channel name", async () => {
        const before = allChannelIds();

        const res = await emit(adminSocket, "createChannel", auth(ADMIN, {
            group: GROUP, category: CATEGORY_B, value: "<b>struct</b>-markup", type: "text"
        }));

        expect(res).toEqual({ error: null });
        const created = Object.keys(channelsOf(GROUP, CATEGORY_B)).filter(id => !before.includes(id));
        expect(created).toHaveLength(1);
        expect(channelsOf(GROUP, CATEGORY_B)[created[0]].name).not.toContain("<");
        expect(channelsOf(GROUP, CATEGORY_B)[created[0]].name).toContain("struct");
    });

    test("invalid input is rejected without creating anything", async () => {
        const before = allChannelIds();

        const badGroup = await emit(adminSocket, "createChannel", auth(ADMIN, { group: "7799", category: CATEGORY_A, value: "x", type: "text" }));
        expect(badGroup).toEqual({ error: "Couldnt create channel: invalid group" });

        const badCategory = await emit(adminSocket, "createChannel", auth(ADMIN, { group: GROUP, category: "7799", value: "x", type: "text" }));
        expect(badCategory).toEqual({ error: "Couldnt create channel: missing category" });

        const noName = await emit(adminSocket, "createChannel", auth(ADMIN, { group: GROUP, category: CATEGORY_A, value: "   ", type: "text" }));
        expect(noName).toEqual({ error: "Couldnt create channel: missing channel name" });

        const badType = await emit(adminSocket, "createChannel", auth(ADMIN, { group: GROUP, category: CATEGORY_A, value: "x", type: "video" }));
        expect(badType).toEqual({ error: "Couldnt create channel: invalid channel type" });

        expect(allChannelIds()).toEqual(before);
        expect(serverconfig.groups["7799"]).toBeUndefined();
    });

    test("members without manageChannels cannot create a channel", async () => {
        const before = allChannelIds();
        const treeUpdate = waitForEvent(observer, "receiveChannelTree", () => true, SILENCE);

        const user = await emit(userSocket, "createChannel", auth(USER, { group: GROUP, category: CATEGORY_A, value: "struct-denied", type: "text" }));
        const mod = await emit(modSocket, "createChannel", auth(MOD, { group: GROUP, category: CATEGORY_A, value: "struct-denied", type: "text" }));

        expect(user).toEqual({ error: "Missing permissions to create channel" });
        expect(mod).toEqual({ error: "Missing permissions to create channel" });
        expect(await treeUpdate).toBe(NO_RESPONSE);
        expect(allChannelIds()).toEqual(before);
    });

    test("a wrong token creates nothing", async () => {
        const before = allChannelIds();

        const res = await emit(adminSocket, "createChannel", {
            id: ADMIN.id, token: "wrong-token", group: GROUP, category: CATEGORY_A, value: "struct-wrong-token", type: "text"
        }, SILENCE);

        expect(res).toBe(NO_RESPONSE);
        expect(allChannelIds()).toEqual(before);
    });
});

describe("deleteChannel", () => {
    test("an admin deletes a channel", async () => {
        const treeUpdate = waitForEvent(observer, "receiveChannelTree");

        const res = await emit(adminSocket, "deleteChannel", auth(ADMIN, { channelId: CHANNEL_TWO }));

        expect(res).toEqual({ msg: "Channel deleted", type: "success", error: null });
        expect(await treeUpdate).not.toBe(NO_RESPONSE);
        expect(channelsOf(GROUP, CATEGORY_A)[CHANNEL_TWO]).toBeUndefined();
        expect(Object.keys(channelsOf(GROUP, CATEGORY_A)).sort()).toEqual([CHANNEL_ONE, CHANNEL_LOCKED].sort());
        expect(Object.keys(channelsOf(GROUP, CATEGORY_B))).toEqual([CHANNEL_THREE]);
    });

    test("the channel- prefix used by the client is accepted", async () => {
        const res = await emit(adminSocket, "deleteChannel", auth(ADMIN, { channelId: `channel-${CHANNEL_THREE}` }));

        expect(res?.type).toBe("success");
        expect(channelsOf(GROUP, CATEGORY_B)[CHANNEL_THREE]).toBeUndefined();
    });

    test("the default channel cannot be deleted", async () => {
        serverconfig.serverinfo.defaultChannel = CHANNEL_ONE;
        const treeUpdate = waitForEvent(observer, "receiveChannelTree", () => true, SILENCE);

        const res = await emit(adminSocket, "deleteChannel", auth(ADMIN, { channelId: CHANNEL_ONE }));

        expect(res?.type).toBe("error");
        expect(res.error).toBe("Cant delete default channel");
        expect(await treeUpdate).toBe(NO_RESPONSE);
        expect(channelsOf(GROUP, CATEGORY_A)[CHANNEL_ONE].name).toBe("struct-one");
    });

    test("members without manageChannels cannot delete a channel", async () => {
        const treeUpdate = waitForEvent(observer, "receiveChannelTree", () => true, SILENCE);

        const res = await emit(userSocket, "deleteChannel", auth(USER, { channelId: CHANNEL_TWO }));

        expect(res?.type).toBe("error");
        expect(res.error).toBe("Missing Permissions: manageChannels");
        expect(await treeUpdate).toBe(NO_RESPONSE);
        expect(channelsOf(GROUP, CATEGORY_A)[CHANNEL_TWO].name).toBe("struct-two");
    });
});

describe("updateChannel", () => {
    test("only voice channels accept a bitrate between 100 and 192 kbps", async () => {
        const update = (channelId, bitrate) => emit(adminSocket, "updateChannel", auth(ADMIN, {
            channelId, data: {bitrate}
        }));

        expect((await update(CHANNEL_THREE, 160)).type).toBe("success");
        expect((await update(CHANNEL_ONE, 160)).type).toBe("error");

        for (const bitrate of [99, 193, 124.5, "128"]) {
            expect((await update(CHANNEL_THREE, bitrate)).type).toBe("error");
        }

        const result = await emit(adminSocket, "getChannelInfo", auth(ADMIN, {channel: CHANNEL_THREE}));
        expect(result.data.bitrate).toBe(160);
    });

    test("an admin updates name, description, sorting and permissions", async () => {
        const treeUpdate = waitForEvent(observer, "receiveChannelTree");
        const permissions = { [DEFAULT_ROLE]: { viewChannel: 0 }, [ROLE_HELPER]: { viewChannel: 1, sendMessages: 1 } };

        const res = await emit(adminSocket, "updateChannel", auth(ADMIN, {
            channelId: CHANNEL_ONE,
            data: { name: "struct-updated", description: "updated description", sortId: "9", permissions }
        }));

        expect(res?.type).toBe("success");
        expect(res.data.id).toBe(CHANNEL_ONE);
        expect(res.data.name).toBe("struct-updated");
        expect(await treeUpdate).not.toBe(NO_RESPONSE);

        const channel = channelsOf(GROUP, CATEGORY_A)[CHANNEL_ONE];
        expect(channel.name).toBe("struct-updated");
        expect(channel.description).toBe("updated description");
        expect(channel.sortId).toBe(9);
        expect(channel.permissions).toEqual(permissions);
        expect(channel.id).toBe(CHANNEL_ONE);
        expect(channel.type).toBe("text");
        expect(channelsOf(GROUP, CATEGORY_A)[CHANNEL_TWO].name).toBe("struct-two");
        expect(await hasPermission(USER.id, "viewChannel", CHANNEL_ONE)).toBe(true);
    });

    test("fields that are not sent stay untouched", async () => {
        const res = await emit(adminSocket, "updateChannel", auth(ADMIN, {
            channelId: CHANNEL_TWO, data: { description: "only the description" }
        }));

        expect(res?.type).toBe("success");
        const channel = channelsOf(GROUP, CATEGORY_A)[CHANNEL_TWO];
        expect(channel.description).toBe("only the description");
        expect(channel.name).toBe("struct-two");
        expect(channel.sortId).toBe(2);
        expect(channel.permissions).toEqual({ [DEFAULT_ROLE]: { viewChannel: 1, sendMessages: 1, viewChannelHistory: 1 } });
    });

    test("missing data, missing channel id and unknown channels are rejected", async () => {
        const before = JSON.stringify(serverconfig.groups[GROUP]);

        const noData = await emit(adminSocket, "updateChannel", auth(ADMIN, { channelId: CHANNEL_ONE }));
        expect(noData).toEqual({ type: "error", msg: "No data provided" });

        const noChannel = await emit(adminSocket, "updateChannel", auth(ADMIN, { data: { name: "x" } }));
        expect(noChannel).toEqual({ type: "error", msg: "No channelId provided" });

        const unknown = await emit(adminSocket, "updateChannel", auth(ADMIN, { channelId: "7799", data: { name: "x" } }));
        expect(unknown).toEqual({ type: "error", msg: "Channel not found" });

        expect(JSON.stringify(serverconfig.groups[GROUP])).toBe(before);
    });

    test("members without manageChannels cannot update a channel", async () => {
        const treeUpdate = waitForEvent(observer, "receiveChannelTree", () => true, SILENCE);

        const res = await emit(userSocket, "updateChannel", auth(USER, {
            channelId: CHANNEL_LOCKED,
            data: { name: "struct-hijacked", permissions: { [DEFAULT_ROLE]: { viewChannel: 1, sendMessages: 1 } } }
        }));

        expect(res?.type).toBe("error");
        expect(res.data).toBeUndefined();
        expect(await treeUpdate).toBe(NO_RESPONSE);
        expect(channelsOf(GROUP, CATEGORY_A)[CHANNEL_LOCKED].name).toBe("struct-locked");
        expect(await hasPermission(USER.id, "viewChannel", CHANNEL_LOCKED)).toBe(false);
    });
});

describe("getChannelInfo", () => {
    test("an admin gets the channel including its permissions", async () => {
        const res = await emit(adminSocket, "getChannelInfo", auth(ADMIN, { channel: CHANNEL_LOCKED }));

        expect(res?.type).toBe("success");
        expect(res.data.id).toBe(CHANNEL_LOCKED);
        expect(res.data.name).toBe("struct-locked");
        expect(res.data.permissions[DEFAULT_ROLE].viewChannel).toBe(0);
    });

    test("members without manageChannels get an error and no data", async () => {
        const res = await emit(userSocket, "getChannelInfo", auth(USER, { channel: CHANNEL_ONE }));

        expect(res?.type).toBe("error");
        expect(res.data).toBeUndefined();
    });
});

describe("resolveChannel", () => {
    test("returns the channel with its group and category but without permissions", async () => {
        const res = await emit(userSocket, "resolveChannel", auth(USER, { channelId: CHANNEL_THREE }));

        expect(res?.type).toBe("success");
        expect(res.channel.id).toBe(CHANNEL_THREE);
        expect(res.channel.name).toBe("struct-three");
        expect(res.channel.type).toBe("voice");
        expect(res.channel.permissions).toBeUndefined();
        expect(res.groupId).toBe(GROUP);
        expect(res.categoryId).toBe(CATEGORY_B);
    });

    test("a missing channel id is rejected", async () => {
        const res = await emit(userSocket, "resolveChannel", auth(USER));

        expect(res).toEqual({ type: "error", msg: "Channel ID is missing" });
    });

    test("a wrong token gets no answer", async () => {
        const res = await emit(userSocket, "resolveChannel", { id: USER.id, token: "wrong-token", channelId: CHANNEL_ONE }, SILENCE);

        expect(res).toBe(NO_RESPONSE);
    });
});

describe("setDefaultChannel", () => {
    test("an admin sets the default channel", async () => {
        const res = await emit(adminSocket, "setDefaultChannel", auth(ADMIN, { value: CHANNEL_ONE }));

        expect(res).toEqual({ type: "success", msg: "Default Channel was successfully set" });
        expect(serverconfig.serverinfo.defaultChannel).toBe(CHANNEL_ONE);

        const blocked = await emit(adminSocket, "deleteChannel", auth(ADMIN, { channelId: CHANNEL_ONE }));
        expect(blocked?.type).toBe("error");
        expect(channelsOf(GROUP, CATEGORY_A)[CHANNEL_ONE]).toBeDefined();
    });

    test("members without manageServer cannot set the default channel", async () => {
        serverconfig.serverroles[ROLE_MOD].permissions.manageChannels = 1;

        const user = await emit(userSocket, "setDefaultChannel", auth(USER, { value: CHANNEL_ONE }));
        const mod = await emit(modSocket, "setDefaultChannel", auth(MOD, { value: CHANNEL_ONE }));

        expect(user?.type).toBe("error");
        expect(mod?.type).toBe("error");
        expect(serverconfig.serverinfo.defaultChannel).toBe(savedDefaultChannel);
    });
});

describe("checkChannelPermission", () => {
    test("grants a permission the member has in the channel", async () => {
        const res = await emit(userSocket, "checkChannelPermission", auth(USER, { permission: "viewChannel", channel: CHANNEL_OPEN }));

        expect(res?.type).toBe("success");
        expect(res.permission).toBe("granted");
        expect(res.user.id).toBe(USER.id);
        expect(res.user.token).toBeUndefined();
        expect(res.user.password).toBeUndefined();
        expect(res.user.loginName).toBeUndefined();
    });

    test("denies a permission the channel takes away", async () => {
        const fixture = await emit(userSocket, "checkChannelPermission", auth(USER, { permission: "viewChannel", channel: CHANNEL_PRIVATE }));
        const locked = await emit(userSocket, "checkChannelPermission", auth(USER, { permission: "sendMessages", channel: CHANNEL_LOCKED }));
        const manage = await emit(userSocket, "checkChannelPermission", auth(USER, { permission: "manageChannels", channel: CHANNEL_OPEN }));

        expect(fixture?.permission).toBe("denied");
        expect(locked?.permission).toBe("denied");
        expect(manage?.permission).toBe("denied");
    });

    test("administrators are granted everything", async () => {
        const res = await emit(adminSocket, "checkChannelPermission", auth(ADMIN, { permission: "viewChannel", channel: CHANNEL_PRIVATE }));

        expect(res?.permission).toBe("granted");
        expect(res.user.id).toBe(ADMIN.id);
    });

    test("a wrong token gets no answer", async () => {
        const res = await emit(userSocket, "checkChannelPermission", {
            id: USER.id, token: "wrong-token", permission: "viewChannel", channel: CHANNEL_OPEN
        }, SILENCE);

        expect(res).toBe(NO_RESPONSE);
    });
});

describe("Channel roles", () => {
    test("addRoleToChannel lets the role read and write", async () => {
        expect(await hasPermission(USER.id, "sendMessages", CHANNEL_LOCKED)).toBe(false);

        const res = await emit(adminSocket, "addRoleToChannel", auth(ADMIN, { channel: `channel-${CHANNEL_LOCKED}`, role: ROLE_HELPER }));

        expect(res?.type).toBe("success");
        expect(channelsOf(GROUP, CATEGORY_A)[CHANNEL_LOCKED].permissions[ROLE_HELPER]).toEqual({ readMessages: 1, sendMessages: 1 });
        expect(channelsOf(GROUP, CATEGORY_A)[CHANNEL_LOCKED].permissions[DEFAULT_ROLE].sendMessages).toBe(0);
        expect(await hasPermission(USER.id, "sendMessages", CHANNEL_LOCKED)).toBe(true);
    });

    test("addRoleToChannel needs manageChannels", async () => {
        const res = await emit(userSocket, "addRoleToChannel", auth(USER, { channel: CHANNEL_LOCKED, role: ROLE_HELPER }));

        expect(res).toEqual({ type: "error", msg: "denied" });
        expect(channelsOf(GROUP, CATEGORY_A)[CHANNEL_LOCKED].permissions[ROLE_HELPER]).toBeUndefined();
        expect(await hasPermission(USER.id, "sendMessages", CHANNEL_LOCKED)).toBe(false);
    });

    test("removeRoleFromChannel removes the role entry", async () => {
        channelsOf(GROUP, CATEGORY_A)[CHANNEL_LOCKED].permissions[ROLE_HELPER] = { readMessages: 1, sendMessages: 1 };
        expect(await hasPermission(USER.id, "sendMessages", CHANNEL_LOCKED)).toBe(true);

        const res = await emit(adminSocket, "removeRoleFromChannel", auth(ADMIN, { channel: CHANNEL_LOCKED, role: ROLE_HELPER }));

        expect(res).toEqual({ type: "success", msg: "Role was successfully removed from the channel" });
        expect(channelsOf(GROUP, CATEGORY_A)[CHANNEL_LOCKED].permissions[ROLE_HELPER]).toBeUndefined();
        expect(await hasPermission(USER.id, "sendMessages", CHANNEL_LOCKED)).toBe(false);
    });

    test("removeRoleFromChannel needs manageChannels", async () => {
        channelsOf(GROUP, CATEGORY_A)[CHANNEL_LOCKED].permissions[ROLE_HELPER] = { readMessages: 1, sendMessages: 1 };

        const res = await emit(userSocket, "removeRoleFromChannel", auth(USER, { channel: CHANNEL_LOCKED, role: ROLE_HELPER }));

        expect(res).toEqual({ type: "error", msg: "denied" });
        expect(channelsOf(GROUP, CATEGORY_A)[CHANNEL_LOCKED].permissions[ROLE_HELPER]).toEqual({ readMessages: 1, sendMessages: 1 });
    });
});

describe("getChannelTree", () => {
    test("an admin gets every category and channel of the group", async () => {
        const res = await emit(adminSocket, "getChannelTree", auth(ADMIN, { group: GROUP }), 4000);

        expect(res?.type).toBe("success");
        const tree = res.data.groups[GROUP];
        expect(tree.info.name).toBe("struct-channels");
        expect(Object.keys(tree.categories).sort()).toEqual([CATEGORY_A, CATEGORY_B]);
        expect(Object.keys(tree.categories[CATEGORY_A].channel).sort()).toEqual([CHANNEL_ONE, CHANNEL_TWO, CHANNEL_LOCKED].sort());
        expect(Object.keys(tree.categories[CATEGORY_B].channel)).toEqual([CHANNEL_THREE]);
        expect(tree.categories[CATEGORY_A].channel[CHANNEL_ONE].name).toBe("struct-one");
        expect(tree.categories[CATEGORY_A].channel[CHANNEL_ONE].permissions).toBeUndefined();
        expect(Object.keys(res.data.groups)).toEqual([GROUP]);
    });

    test("a member only gets the channels they may view", async () => {
        const res = await emit(userSocket, "getChannelTree", auth(USER, { group: GROUP }), 4000);

        expect(res?.type).toBe("success");
        const tree = res.data.groups[GROUP];
        expect(Object.keys(tree.categories[CATEGORY_A].channel).sort()).toEqual([CHANNEL_ONE, CHANNEL_TWO]);
        expect(tree.categories[CATEGORY_A].channel[CHANNEL_LOCKED]).toBeUndefined();
        expect(Object.keys(tree.categories[CATEGORY_B].channel)).toEqual([CHANNEL_THREE]);
    });

    test("a group the member cannot view is denied", async () => {
        const user = await emit(userSocket, "getChannelTree", auth(USER, { group: HIDDEN_GROUP }), 4000);
        const admin = await emit(adminSocket, "getChannelTree", auth(ADMIN, { group: HIDDEN_GROUP }), 4000);

        expect(user).toEqual({ type: "error", error: "Your access to this group was denied" });
        expect(admin?.type).toBe("success");
        expect(Object.keys(admin.data.groups[HIDDEN_GROUP].categories[HIDDEN_CATEGORY].channel)).toEqual([CHANNEL_HIDDEN]);
    });

    test("a missing group id is rejected", async () => {
        const res = await emit(userSocket, "getChannelTree", auth(USER));

        expect(res).toEqual({ error: "Missing group id" });
    });
});

describe("updateChannelTreeSorting", () => {
    function sorting() {
        return JSON.stringify({
            [CATEGORY_A]: { info: { sortId: 4 }, channels: [CHANNEL_LOCKED, CHANNEL_TWO] },
            [CATEGORY_B]: { info: { sortId: 8 }, channels: [CHANNEL_THREE, CHANNEL_ONE] }
        });
    }

    test("an admin reorders categories and moves a channel to another category", async () => {
        const treeUpdate = waitForEvent(observer, "receiveChannelTree");

        const res = await emit(adminSocket, "updateChannelTreeSorting", auth(ADMIN, { group: GROUP, data: sorting() }));

        expect(res?.type).toBe("success");
        expect(res.error).toBeNull();
        expect(await treeUpdate).not.toBe(NO_RESPONSE);

        const categories = serverconfig.groups[GROUP].channels.categories;
        expect(categories[CATEGORY_A].info.sortId).toBe(4);
        expect(categories[CATEGORY_B].info.sortId).toBe(8);

        expect(Object.keys(categories[CATEGORY_A].channel).sort()).toEqual([CHANNEL_TWO, CHANNEL_LOCKED].sort());
        expect(Object.keys(categories[CATEGORY_B].channel).sort()).toEqual([CHANNEL_ONE, CHANNEL_THREE]);

        expect(categories[CATEGORY_A].channel[CHANNEL_LOCKED].sortId).toBe(1);
        expect(categories[CATEGORY_A].channel[CHANNEL_TWO].sortId).toBe(0);
        expect(categories[CATEGORY_B].channel[CHANNEL_THREE].sortId).toBe(1);
        expect(categories[CATEGORY_B].channel[CHANNEL_ONE].sortId).toBe(0);
        expect(categories[CATEGORY_B].channel[CHANNEL_ONE].name).toBe("struct-one");
        expect(categories[CATEGORY_A].channel[CHANNEL_LOCKED].permissions[DEFAULT_ROLE].viewChannel).toBe(0);
    });

    test("the new order shows up in the channel tree", async () => {
        await emit(adminSocket, "updateChannelTreeSorting", auth(ADMIN, { group: GROUP, data: sorting() }));

        const res = await emit(adminSocket, "getChannelTree", auth(ADMIN, { group: GROUP }), 4000);

        const tree = res.data.groups[GROUP];
        expect(Object.keys(tree.categories[CATEGORY_B].channel).sort()).toEqual([CHANNEL_ONE, CHANNEL_THREE]);
        expect(tree.categories[CATEGORY_A].channel[CHANNEL_ONE]).toBeUndefined();
        expect(tree.categories[CATEGORY_B].info.sortId).toBe(8);
    });

    test("members without manageChannels change nothing and get no answer", async () => {
        const before = JSON.stringify(serverconfig.groups[GROUP]);
        const treeUpdate = waitForEvent(observer, "receiveChannelTree", () => true, SILENCE);

        const res = await emit(userSocket, "updateChannelTreeSorting", auth(USER, { group: GROUP, data: sorting() }), SILENCE);

        expect(res).toBe(NO_RESPONSE);
        expect(await treeUpdate).toBe(NO_RESPONSE);
        expect(JSON.stringify(serverconfig.groups[GROUP])).toBe(before);
    });
});
