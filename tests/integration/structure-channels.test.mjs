import { getSetting, setSetting } from "../../modules/functions/servers.mjs";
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

const testGroupId = "7741";
const hiddenGroup = "7742";
const categoryA = "7751";
const categoryB = "7752";
const hiddenCategory = "7753";
const channelOne = "7761";
const channelTwo = "7762";
const channelThree = "7763";
const channelLocked = "7764";
const channelHidden = "7765";

let adminSocket;
let modSocket;
let userSocket;
let observer;
let savedDefaultChannel;

function seedStructure() {
    addGroup(testGroupId, { name: "struct-channels" });
    addCategory(testGroupId, categoryA, { sortId: 2 });
    addCategory(testGroupId, categoryB, { sortId: 1 });
    addChannel(testGroupId, categoryA, channelOne, { name: "struct-one", sortId: 3 });
    addChannel(testGroupId, categoryA, channelTwo, { name: "struct-two", sortId: 2 });
    addChannel(testGroupId, categoryA, channelLocked, {
        name: "struct-locked",
        sortId: 1,
        permissions: { [DEFAULT_ROLE]: { viewChannel: 0, sendMessages: 0, viewChannelHistory: 0 } }
    });
    addChannel(testGroupId, categoryB, channelThree, { name: "struct-three", type: "voice" });

    addGroup(hiddenGroup, { name: "struct-hidden-channels", viewGroup: 0 });
    addCategory(hiddenGroup, hiddenCategory);
    addChannel(hiddenGroup, hiddenCategory, channelHidden, { name: "struct-hidden-channel", permissions: {} });
}

function allChannelIds() {
    return [
        ...Object.keys(channelsOf(testGroupId, categoryA)),
        ...Object.keys(channelsOf(testGroupId, categoryB))
    ];
}

beforeAll(async () => {
    seedFixtures();
    savedDefaultChannel = getSetting("defaultChannel");
    adminSocket = await openSocket({ member: ADMIN });
    modSocket = await openSocket({ member: MOD });
    userSocket = await openSocket({ member: USER });
    observer = await openSocket();
});

beforeEach(async () => {
    seedFixtures();
    seedStructure();
    await setSetting("defaultChannel", savedDefaultChannel);
});

afterEach(async () => {
    await settle();
});

afterAll(async () => {
    removeGroups(testGroupId, hiddenGroup);
    await setSetting("defaultChannel", savedDefaultChannel);
    await removeFixtures();
});

describe("createChannel", () => {
    test("an admin creates a text channel that is locked for the default role", async () => {
        const before = allChannelIds();
        const treeUpdate = waitForEvent(observer, "receiveChannelTree");

        const res = await emit(adminSocket, "createChannel", auth(ADMIN, {
            group: testGroupId, category: categoryB, value: "struct-created", type: "text"
        }));

        expect(res).toEqual({ error: null });
        expect(await treeUpdate).not.toBe(NO_RESPONSE);

        const created = Object.keys(channelsOf(testGroupId, categoryB)).filter(id => !before.includes(id));
        expect(created).toHaveLength(1);

        const channel = channelsOf(testGroupId, categoryB)[created[0]];
        expect(channel.id).toBe(created[0]);
        expect(channel.name).toBe("struct-created");
        expect(channel.type).toBe("text");
        expect(channel.permissions[DEFAULT_ROLE].sendMessages).toBe(0);
        expect(Object.keys(channelsOf(testGroupId, categoryA)).sort()).toEqual([channelOne, channelTwo, channelLocked].sort());

        expect(await hasPermission(USER.id, "sendMessages", created[0])).toBe(false);
        expect(await hasPermission(ADMIN.id, "sendMessages", created[0])).toBe(true);
    });

    test("a member with manageChannels creates a voice channel", async () => {
        serverconfig.serverroles[ROLE_MOD].permissions.manageChannels = 1;
        const before = allChannelIds();

        const res = await emit(modSocket, "createChannel", auth(MOD, {
            group: testGroupId, category: categoryA, value: "struct-voice", type: "voice"
        }));

        expect(res).toEqual({ error: null });
        const created = Object.keys(channelsOf(testGroupId, categoryA)).filter(id => !before.includes(id));
        expect(created).toHaveLength(1);
        expect(channelsOf(testGroupId, categoryA)[created[0]].type).toBe("voice");
        expect(channelsOf(testGroupId, categoryA)[created[0]].name).toBe("struct-voice");
    });

    test("markup is stripped from the channel name", async () => {
        const before = allChannelIds();

        const res = await emit(adminSocket, "createChannel", auth(ADMIN, {
            group: testGroupId, category: categoryB, value: "<b>struct</b>-markup", type: "text"
        }));

        expect(res).toEqual({ error: null });
        const created = Object.keys(channelsOf(testGroupId, categoryB)).filter(id => !before.includes(id));
        expect(created).toHaveLength(1);
        expect(channelsOf(testGroupId, categoryB)[created[0]].name).not.toContain("<");
        expect(channelsOf(testGroupId, categoryB)[created[0]].name).toContain("struct");
    });

    test("invalid input is rejected without creating anything", async () => {
        const before = allChannelIds();

        const badGroup = await emit(adminSocket, "createChannel", auth(ADMIN, { group: "7799", category: categoryA, value: "x", type: "text" }));
        expect(badGroup).toEqual({ error: "Couldnt create channel: invalid group" });

        const badCategory = await emit(adminSocket, "createChannel", auth(ADMIN, { group: testGroupId, category: "7799", value: "x", type: "text" }));
        expect(badCategory).toEqual({ error: "Couldnt create channel: missing category" });

        const noName = await emit(adminSocket, "createChannel", auth(ADMIN, { group: testGroupId, category: categoryA, value: "   ", type: "text" }));
        expect(noName).toEqual({ error: "Couldnt create channel: missing channel name" });

        const badType = await emit(adminSocket, "createChannel", auth(ADMIN, { group: testGroupId, category: categoryA, value: "x", type: "video" }));
        expect(badType).toEqual({ error: "Couldnt create channel: invalid channel type" });

        expect(allChannelIds()).toEqual(before);
        expect(serverconfig.groups["7799"]).toBeUndefined();
    });

    test("members without manageChannels cannot create a channel", async () => {
        const before = allChannelIds();
        const treeUpdate = waitForEvent(observer, "receiveChannelTree", () => true, SILENCE);

        const user = await emit(userSocket, "createChannel", auth(USER, { group: testGroupId, category: categoryA, value: "struct-denied", type: "text" }));
        const mod = await emit(modSocket, "createChannel", auth(MOD, { group: testGroupId, category: categoryA, value: "struct-denied", type: "text" }));

        expect(user).toEqual({ error: "Missing permissions to create channel" });
        expect(mod).toEqual({ error: "Missing permissions to create channel" });
        expect(await treeUpdate).toBe(NO_RESPONSE);
        expect(allChannelIds()).toEqual(before);
    });

    test("a wrong token creates nothing", async () => {
        const before = allChannelIds();

        const res = await emit(adminSocket, "createChannel", {
            id: ADMIN.id, token: "wrong-token", group: testGroupId, category: categoryA, value: "struct-wrong-token", type: "text"
        }, SILENCE);

        expect(res).toBe(NO_RESPONSE);
        expect(allChannelIds()).toEqual(before);
    });
});

describe("deleteChannel", () => {
    test("an admin deletes a channel", async () => {
        const treeUpdate = waitForEvent(observer, "receiveChannelTree");

        const res = await emit(adminSocket, "deleteChannel", auth(ADMIN, { channelId: channelTwo }));

        expect(res).toEqual({ msg: "Channel deleted", type: "success", error: null });
        expect(await treeUpdate).not.toBe(NO_RESPONSE);
        expect(channelsOf(testGroupId, categoryA)[channelTwo]).toBeUndefined();
        expect(Object.keys(channelsOf(testGroupId, categoryA)).sort()).toEqual([channelOne, channelLocked].sort());
        expect(Object.keys(channelsOf(testGroupId, categoryB))).toEqual([channelThree]);
    });

    test("the channel- prefix used by the client is accepted", async () => {
        const res = await emit(adminSocket, "deleteChannel", auth(ADMIN, { channelId: `channel-${channelThree}` }));

        expect(res?.type).toBe("success");
        expect(channelsOf(testGroupId, categoryB)[channelThree]).toBeUndefined();
    });

    test("the default channel cannot be deleted", async () => {
        await setSetting("defaultChannel", channelOne);
        const treeUpdate = waitForEvent(observer, "receiveChannelTree", () => true, SILENCE);

        const res = await emit(adminSocket, "deleteChannel", auth(ADMIN, { channelId: channelOne }));

        expect(res?.type).toBe("error");
        expect(res.error).toBe("Cant delete default channel");
        expect(await treeUpdate).toBe(NO_RESPONSE);
        expect(channelsOf(testGroupId, categoryA)[channelOne].name).toBe("struct-one");
    });

    test("members without manageChannels cannot delete a channel", async () => {
        const treeUpdate = waitForEvent(observer, "receiveChannelTree", () => true, SILENCE);

        const res = await emit(userSocket, "deleteChannel", auth(USER, { channelId: channelTwo }));

        expect(res?.type).toBe("error");
        expect(res.error).toBe("Missing Permissions: manageChannels");
        expect(await treeUpdate).toBe(NO_RESPONSE);
        expect(channelsOf(testGroupId, categoryA)[channelTwo].name).toBe("struct-two");
    });
});

describe("updateChannel", () => {
    test("only voice channels accept a bitrate between 100 and 192 kbps", async () => {
        const update = (channelId, bitrate) => emit(adminSocket, "updateChannel", auth(ADMIN, {
            channelId, data: {bitrate}
        }));

        expect((await update(channelThree, 160)).type).toBe("success");
        expect((await update(channelOne, 160)).type).toBe("error");

        for (const bitrate of [99, 193, 124.5, "128"]) {
            expect((await update(channelThree, bitrate)).type).toBe("error");
        }

        const result = await emit(adminSocket, "getChannelInfo", auth(ADMIN, {channel: channelThree}));
        expect(result.data.bitrate).toBe(160);
    });

    test("an admin updates name, description, sorting and permissions", async () => {
        const treeUpdate = waitForEvent(observer, "receiveChannelTree");
        const permissions = { [DEFAULT_ROLE]: { viewChannel: 0 }, [ROLE_HELPER]: { viewChannel: 1, sendMessages: 1 } };

        const res = await emit(adminSocket, "updateChannel", auth(ADMIN, {
            channelId: channelOne,
            data: { name: "struct-updated", description: "updated description", sortId: "9", permissions }
        }));

        expect(res?.type).toBe("success");
        expect(res.data.id).toBe(channelOne);
        expect(res.data.name).toBe("struct-updated");
        expect(await treeUpdate).not.toBe(NO_RESPONSE);

        const channel = channelsOf(testGroupId, categoryA)[channelOne];
        expect(channel.name).toBe("struct-updated");
        expect(channel.description).toBe("updated description");
        expect(channel.sortId).toBe(9);
        expect(channel.permissions).toEqual(permissions);
        expect(channel.id).toBe(channelOne);
        expect(channel.type).toBe("text");
        expect(channelsOf(testGroupId, categoryA)[channelTwo].name).toBe("struct-two");
        expect(await hasPermission(USER.id, "viewChannel", channelOne)).toBe(true);
    });

    test("fields that are not sent stay untouched", async () => {
        const res = await emit(adminSocket, "updateChannel", auth(ADMIN, {
            channelId: channelTwo, data: { description: "only the description" }
        }));

        expect(res?.type).toBe("success");
        const channel = channelsOf(testGroupId, categoryA)[channelTwo];
        expect(channel.description).toBe("only the description");
        expect(channel.name).toBe("struct-two");
        expect(channel.sortId).toBe(2);
        expect(channel.permissions).toEqual({ [DEFAULT_ROLE]: { viewChannel: 1, sendMessages: 1, viewChannelHistory: 1 } });
    });

    test("missing data, missing channel id and unknown channels are rejected", async () => {
        const before = JSON.stringify(serverconfig.groups[testGroupId]);

        const noData = await emit(adminSocket, "updateChannel", auth(ADMIN, { channelId: channelOne }));
        expect(noData).toEqual({ type: "error", msg: "No data provided" });

        const noChannel = await emit(adminSocket, "updateChannel", auth(ADMIN, { data: { name: "x" } }));
        expect(noChannel).toEqual({ type: "error", msg: "No channelId provided" });

        const unknown = await emit(adminSocket, "updateChannel", auth(ADMIN, { channelId: "7799", data: { name: "x" } }));
        expect(unknown).toEqual({ type: "error", msg: "Channel not found" });

        expect(JSON.stringify(serverconfig.groups[testGroupId])).toBe(before);
    });

    test("members without manageChannels cannot update a channel", async () => {
        const treeUpdate = waitForEvent(observer, "receiveChannelTree", () => true, SILENCE);

        const res = await emit(userSocket, "updateChannel", auth(USER, {
            channelId: channelLocked,
            data: { name: "struct-hijacked", permissions: { [DEFAULT_ROLE]: { viewChannel: 1, sendMessages: 1 } } }
        }));

        expect(res?.type).toBe("error");
        expect(res.data).toBeUndefined();
        expect(await treeUpdate).toBe(NO_RESPONSE);
        expect(channelsOf(testGroupId, categoryA)[channelLocked].name).toBe("struct-locked");
        expect(await hasPermission(USER.id, "viewChannel", channelLocked)).toBe(false);
    });
});

describe("getChannelInfo", () => {
    test("an admin gets the channel including its permissions", async () => {
        const res = await emit(adminSocket, "getChannelInfo", auth(ADMIN, { channel: channelLocked }));

        expect(res?.type).toBe("success");
        expect(res.data.id).toBe(channelLocked);
        expect(res.data.name).toBe("struct-locked");
        expect(res.data.permissions[DEFAULT_ROLE].viewChannel).toBe(0);
    });

    test("members without manageChannels get an error and no data", async () => {
        const res = await emit(userSocket, "getChannelInfo", auth(USER, { channel: channelOne }));

        expect(res?.type).toBe("error");
        expect(res.data).toBeUndefined();
    });
});

describe("resolveChannel", () => {
    test("returns the channel with its group and category but without permissions", async () => {
        const res = await emit(userSocket, "resolveChannel", auth(USER, { channelId: channelThree }));

        expect(res?.type).toBe("success");
        expect(res.channel.id).toBe(channelThree);
        expect(res.channel.name).toBe("struct-three");
        expect(res.channel.type).toBe("voice");
        expect(res.channel.permissions).toBeUndefined();
        expect(res.groupId).toBe(testGroupId);
        expect(res.categoryId).toBe(categoryB);
    });

    test("a missing channel id is rejected", async () => {
        const res = await emit(userSocket, "resolveChannel", auth(USER));

        expect(res).toEqual({ type: "error", msg: "Channel ID is missing" });
    });

    test("a wrong token gets no answer", async () => {
        const res = await emit(userSocket, "resolveChannel", { id: USER.id, token: "wrong-token", channelId: channelOne }, SILENCE);

        expect(res).toBe(NO_RESPONSE);
    });
});

describe("setDefaultChannel", () => {
    test("an admin sets the default channel", async () => {
        const res = await emit(adminSocket, "setDefaultChannel", auth(ADMIN, { value: channelOne }));

        expect(res).toEqual({ type: "success", msg: "Default Channel was successfully set" });
        expect(getSetting("defaultChannel")).toBe(channelOne);

        const blocked = await emit(adminSocket, "deleteChannel", auth(ADMIN, { channelId: channelOne }));
        expect(blocked?.type).toBe("error");
        expect(channelsOf(testGroupId, categoryA)[channelOne]).toBeDefined();
    });

    test("members without manageServer cannot set the default channel", async () => {
        serverconfig.serverroles[ROLE_MOD].permissions.manageChannels = 1;

        const user = await emit(userSocket, "setDefaultChannel", auth(USER, { value: channelOne }));
        const mod = await emit(modSocket, "setDefaultChannel", auth(MOD, { value: channelOne }));

        expect(user?.type).toBe("error");
        expect(mod?.type).toBe("error");
        expect(getSetting("defaultChannel")).toBe(savedDefaultChannel);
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
        const locked = await emit(userSocket, "checkChannelPermission", auth(USER, { permission: "sendMessages", channel: channelLocked }));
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
        expect(await hasPermission(USER.id, "sendMessages", channelLocked)).toBe(false);

        const res = await emit(adminSocket, "addRoleToChannel", auth(ADMIN, { channel: `channel-${channelLocked}`, role: ROLE_HELPER }));

        expect(res?.type).toBe("success");
        expect(channelsOf(testGroupId, categoryA)[channelLocked].permissions[ROLE_HELPER]).toEqual({ readMessages: 1, sendMessages: 1 });
        expect(channelsOf(testGroupId, categoryA)[channelLocked].permissions[DEFAULT_ROLE].sendMessages).toBe(0);
        expect(await hasPermission(USER.id, "sendMessages", channelLocked)).toBe(true);
    });

    test("addRoleToChannel needs manageChannels", async () => {
        const res = await emit(userSocket, "addRoleToChannel", auth(USER, { channel: channelLocked, role: ROLE_HELPER }));

        expect(res).toEqual({ type: "error", msg: "denied" });
        expect(channelsOf(testGroupId, categoryA)[channelLocked].permissions[ROLE_HELPER]).toBeUndefined();
        expect(await hasPermission(USER.id, "sendMessages", channelLocked)).toBe(false);
    });

    test("removeRoleFromChannel removes the role entry", async () => {
        channelsOf(testGroupId, categoryA)[channelLocked].permissions[ROLE_HELPER] = { readMessages: 1, sendMessages: 1 };
        expect(await hasPermission(USER.id, "sendMessages", channelLocked)).toBe(true);

        const res = await emit(adminSocket, "removeRoleFromChannel", auth(ADMIN, { channel: channelLocked, role: ROLE_HELPER }));

        expect(res).toEqual({ type: "success", msg: "Role was successfully removed from the channel" });
        expect(channelsOf(testGroupId, categoryA)[channelLocked].permissions[ROLE_HELPER]).toBeUndefined();
        expect(await hasPermission(USER.id, "sendMessages", channelLocked)).toBe(false);
    });

    test("removeRoleFromChannel needs manageChannels", async () => {
        channelsOf(testGroupId, categoryA)[channelLocked].permissions[ROLE_HELPER] = { readMessages: 1, sendMessages: 1 };

        const res = await emit(userSocket, "removeRoleFromChannel", auth(USER, { channel: channelLocked, role: ROLE_HELPER }));

        expect(res).toEqual({ type: "error", msg: "denied" });
        expect(channelsOf(testGroupId, categoryA)[channelLocked].permissions[ROLE_HELPER]).toEqual({ readMessages: 1, sendMessages: 1 });
    });
});

describe("getChannelTree", () => {
    test("an admin gets every category and channel of the group", async () => {
        const res = await emit(adminSocket, "getChannelTree", auth(ADMIN, { group: testGroupId }), 4000);

        expect(res?.type).toBe("success");
        const tree = res.data.groups[testGroupId];
        expect(tree.info.name).toBe("struct-channels");
        expect(Object.keys(tree.categories).sort()).toEqual([categoryA, categoryB]);
        expect(Object.keys(tree.categories[categoryA].channel).sort()).toEqual([channelOne, channelTwo, channelLocked].sort());
        expect(Object.keys(tree.categories[categoryB].channel)).toEqual([channelThree]);
        expect(tree.categories[categoryA].channel[channelOne].name).toBe("struct-one");
        expect(tree.categories[categoryA].channel[channelOne].permissions).toBeUndefined();
        expect(Object.keys(res.data.groups)).toEqual([testGroupId]);
    });

    test("a member only gets the channels they may view", async () => {
        const res = await emit(userSocket, "getChannelTree", auth(USER, { group: testGroupId }), 4000);

        expect(res?.type).toBe("success");
        const tree = res.data.groups[testGroupId];
        expect(Object.keys(tree.categories[categoryA].channel).sort()).toEqual([channelOne, channelTwo]);
        expect(tree.categories[categoryA].channel[channelLocked]).toBeUndefined();
        expect(Object.keys(tree.categories[categoryB].channel)).toEqual([channelThree]);
    });

    test("a group the member cannot view is denied", async () => {
        const user = await emit(userSocket, "getChannelTree", auth(USER, { group: hiddenGroup }), 4000);
        const admin = await emit(adminSocket, "getChannelTree", auth(ADMIN, { group: hiddenGroup }), 4000);

        expect(user).toEqual({ type: "error", error: "Your access to this group was denied" });
        expect(admin?.type).toBe("success");
        expect(Object.keys(admin.data.groups[hiddenGroup].categories[hiddenCategory].channel)).toEqual([channelHidden]);
    });

    test("a missing group id is rejected", async () => {
        const res = await emit(userSocket, "getChannelTree", auth(USER));

        expect(res).toEqual({ error: "Missing group id" });
    });
});

describe("updateChannelTreeSorting", () => {
    function sorting() {
        return JSON.stringify({
            [categoryA]: { info: { sortId: 4 }, channels: [channelLocked, channelTwo] },
            [categoryB]: { info: { sortId: 8 }, channels: [channelThree, channelOne] }
        });
    }

    test("an admin reorders categories and moves a channel to another category", async () => {
        const treeUpdate = waitForEvent(observer, "receiveChannelTree");

        const res = await emit(adminSocket, "updateChannelTreeSorting", auth(ADMIN, { group: testGroupId, data: sorting() }));

        expect(res?.type).toBe("success");
        expect(res.error).toBeNull();
        expect(await treeUpdate).not.toBe(NO_RESPONSE);

        const categories = serverconfig.groups[testGroupId].channels.categories;
        expect(categories[categoryA].info.sortId).toBe(4);
        expect(categories[categoryB].info.sortId).toBe(8);

        expect(Object.keys(categories[categoryA].channel).sort()).toEqual([channelTwo, channelLocked].sort());
        expect(Object.keys(categories[categoryB].channel).sort()).toEqual([channelOne, channelThree]);

        expect(categories[categoryA].channel[channelLocked].sortId).toBe(1);
        expect(categories[categoryA].channel[channelTwo].sortId).toBe(0);
        expect(categories[categoryB].channel[channelThree].sortId).toBe(1);
        expect(categories[categoryB].channel[channelOne].sortId).toBe(0);
        expect(categories[categoryB].channel[channelOne].name).toBe("struct-one");
        expect(categories[categoryA].channel[channelLocked].permissions[DEFAULT_ROLE].viewChannel).toBe(0);
    });

    test("the new order shows up in the channel tree", async () => {
        await emit(adminSocket, "updateChannelTreeSorting", auth(ADMIN, { group: testGroupId, data: sorting() }));

        const res = await emit(adminSocket, "getChannelTree", auth(ADMIN, { group: testGroupId }), 4000);

        const tree = res.data.groups[testGroupId];
        expect(Object.keys(tree.categories[categoryB].channel).sort()).toEqual([channelOne, channelThree]);
        expect(tree.categories[categoryA].channel[channelOne]).toBeUndefined();
        expect(tree.categories[categoryB].info.sortId).toBe(8);
    });

    test("members without manageChannels change nothing and get no answer", async () => {
        const before = JSON.stringify(serverconfig.groups[testGroupId]);
        const treeUpdate = waitForEvent(observer, "receiveChannelTree", () => true, SILENCE);

        const res = await emit(userSocket, "updateChannelTreeSorting", auth(USER, { group: testGroupId, data: sorting() }), SILENCE);

        expect(res).toBe(NO_RESPONSE);
        expect(await treeUpdate).toBe(NO_RESPONSE);
        expect(JSON.stringify(serverconfig.groups[testGroupId])).toBe(before);
    });
});
