import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { serverconfig } from "../../modules/functions/init/config.mjs";
import {
    ADMIN, MOD, NO_RESPONSE, ROLE_MOD, USER,
    auth, emit, openSocket, removeFixtures, seedFixtures, waitForEvent
} from "../security/helpers.mjs";
import {
    SILENCE, addCategory, addChannel, addGroup, categoriesOf, removeGroups, settle
} from "./structure-helpers.mjs";

const GROUP = "7731";
const CATEGORY = "7732";
const OTHER_CATEGORY = "7733";
const CHANNEL = "7734";

let adminSocket;
let modSocket;
let userSocket;
let observer;

beforeAll(async () => {
    seedFixtures();
    adminSocket = await openSocket({ member: ADMIN });
    modSocket = await openSocket({ member: MOD });
    userSocket = await openSocket({ member: USER });
    observer = await openSocket();
});

beforeEach(() => {
    seedFixtures();
    addGroup(GROUP);
    addCategory(GROUP, CATEGORY);
    addCategory(GROUP, OTHER_CATEGORY);
    addChannel(GROUP, CATEGORY, CHANNEL);
});

afterEach(async () => {
    await settle();
});

afterAll(async () => {
    removeGroups(GROUP);
    await removeFixtures();
});

function newCategories(before) {
    return Object.keys(categoriesOf(GROUP)).filter(id => !before.includes(id));
}

describe("createCategory", () => {
    test("an admin creates an empty category", async () => {
        const before = Object.keys(categoriesOf(GROUP));
        const treeUpdate = waitForEvent(observer, "receiveChannelTree");

        const res = await emit(adminSocket, "createCategory", auth(ADMIN, { group: GROUP, value: "struct-new-category" }));

        expect(res).toEqual({ error: null, msg: "Category created!", type: "success" });
        expect(await treeUpdate).not.toBe(NO_RESPONSE);

        const created = newCategories(before);
        expect(created).toHaveLength(1);
        expect(categoriesOf(GROUP)[created[0]]).toEqual({
            info: { id: created[0], name: "struct-new-category", sortId: 0 },
            channel: {}
        });
        expect(Object.keys(categoriesOf(GROUP)[CATEGORY].channel)).toEqual([CHANNEL]);
    });

    test("a member with manageChannels creates a category", async () => {
        serverconfig.serverroles[ROLE_MOD].permissions.manageChannels = 1;
        const before = Object.keys(categoriesOf(GROUP));

        const res = await emit(modSocket, "createCategory", auth(MOD, { group: GROUP, value: "struct-mod-category" }));

        expect(res?.error).toBeNull();
        const created = newCategories(before);
        expect(created).toHaveLength(1);
        expect(categoriesOf(GROUP)[created[0]].info.name).toBe("struct-mod-category");
    });

    test("markup in the category name is escaped", async () => {
        const before = Object.keys(categoriesOf(GROUP));

        const res = await emit(adminSocket, "createCategory", auth(ADMIN, { group: GROUP, value: "<img src=x onerror=alert(1)>" }));

        expect(res?.error).toBeNull();
        const created = newCategories(before);
        expect(created).toHaveLength(1);
        expect(categoriesOf(GROUP)[created[0]].info.name).not.toContain("<");
        expect(categoriesOf(GROUP)[created[0]].info.name).not.toContain(">");
    });

    test("members without manageChannels cannot create a category", async () => {
        const before = Object.keys(categoriesOf(GROUP));
        const treeUpdate = waitForEvent(observer, "receiveChannelTree", () => true, SILENCE);

        const user = await emit(userSocket, "createCategory", auth(USER, { group: GROUP, value: "struct-denied" }));
        const mod = await emit(modSocket, "createCategory", auth(MOD, { group: GROUP, value: "struct-denied" }));

        expect(user?.type).toBe("error");
        expect(user.error).toBe("Missing permissions: manageChannels");
        expect(mod?.type).toBe("error");
        expect(await treeUpdate).toBe(NO_RESPONSE);
        expect(Object.keys(categoriesOf(GROUP))).toEqual(before);
    });

    test("a wrong token creates nothing", async () => {
        const before = Object.keys(categoriesOf(GROUP));

        const res = await emit(adminSocket, "createCategory", { id: ADMIN.id, token: "wrong-token", group: GROUP, value: "struct-wrong-token" }, SILENCE);

        expect(res).toBe(NO_RESPONSE);
        expect(Object.keys(categoriesOf(GROUP))).toEqual(before);
    });
});

describe("deleteCategory", () => {
    test("an admin deletes a category together with its channels", async () => {
        const treeUpdate = waitForEvent(observer, "receiveChannelTree");

        const res = await emit(adminSocket, "deleteCategory", auth(ADMIN, { group: GROUP, category: CATEGORY }));

        expect(res).toEqual({ msg: "Category deleted", type: "success", error: null });
        expect(await treeUpdate).not.toBe(NO_RESPONSE);
        expect(categoriesOf(GROUP)[CATEGORY]).toBeUndefined();
        expect(Object.keys(categoriesOf(GROUP))).toEqual([OTHER_CATEGORY]);
    });

    test("the category- prefix used by the client is accepted", async () => {
        const res = await emit(adminSocket, "deleteCategory", auth(ADMIN, { group: GROUP, category: `category-${OTHER_CATEGORY}` }));

        expect(res?.type).toBe("success");
        expect(categoriesOf(GROUP)[OTHER_CATEGORY]).toBeUndefined();
        expect(categoriesOf(GROUP)[CATEGORY]).toBeDefined();
    });

    test("members without manageChannels cannot delete a category", async () => {
        const treeUpdate = waitForEvent(observer, "receiveChannelTree", () => true, SILENCE);

        const res = await emit(userSocket, "deleteCategory", auth(USER, { group: GROUP, category: CATEGORY }));

        expect(res?.type).toBe("error");
        expect(res.error).toBe("Cant delete category, missing permission manageChannels");
        expect(await treeUpdate).toBe(NO_RESPONSE);
        expect(Object.keys(categoriesOf(GROUP)).sort()).toEqual([CATEGORY, OTHER_CATEGORY]);
        expect(Object.keys(categoriesOf(GROUP)[CATEGORY].channel)).toEqual([CHANNEL]);
    });

    test("a wrong token deletes nothing", async () => {
        const res = await emit(adminSocket, "deleteCategory", { id: ADMIN.id, token: "wrong-token", group: GROUP, category: CATEGORY }, SILENCE);

        expect(res).toBe(NO_RESPONSE);
        expect(categoriesOf(GROUP)[CATEGORY]).toBeDefined();
    });
});
