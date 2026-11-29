import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import fs from "fs";
import { serverconfig } from "../../modules/functions/init/config.mjs";
import { debugmode } from "../../modules/functions/init/general.mjs";
import {
    ADMIN, MOD, NO_RESPONSE, USER,
    auth, emit, openSocket, removeFixtures, seedFixtures
} from "../security/helpers.mjs";
import { waitUntil } from "./server-helpers.mjs";

const MEDIA_KEYS = ["maxUploadStorage", "useCloudflareImageCDN", "cfAccountId", "cfAccountToken", "cfHash"];

let socket;
let saved;

function info() {
    return serverconfig.serverinfo;
}

function restoreKeys(target, snapshot, keys) {
    for (const key of keys) {
        if (snapshot[key] === undefined) delete target[key];
        else target[key] = structuredClone(snapshot[key]);
    }
}

beforeAll(async () => {
    seedFixtures();
    socket = await openSocket();

    saved = {
        name: info().name,
        description: info().description,
        countryCode: info().countryCode,
        rateLimit: info().rateLimit,
        dropInterval: info().dropInterval,
        registration: info().registration.enabled,
        contact: structuredClone(info().instance.contact),
        ratelimit: structuredClone(info().moderation.ratelimit),
        ip: structuredClone(info().moderation.ip),
        media: Object.fromEntries(MEDIA_KEYS.map(key => [key, info()[key]]))
    };
});

afterAll(async () => {
    await emit(socket, "saveIpInfoSettings", auth(ADMIN, { ip: saved.ip }), 3000);

    info().name = saved.name;
    info().description = saved.description;
    info().countryCode = saved.countryCode;
    info().rateLimit = saved.rateLimit;
    info().dropInterval = saved.dropInterval;
    info().registration.enabled = saved.registration;
    info().instance.contact = saved.contact;
    info().moderation.ratelimit = saved.ratelimit;
    info().moderation.ip = saved.ip;
    restoreKeys(info(), saved.media, MEDIA_KEYS);

    await removeFixtures();
});

describe("getServerInfo", () => {
    test("members get the public server info", async () => {
        const res = await emit(socket, "getServerInfo", auth(USER));

        expect(res.serverinfo.name).toBe(info().name);
        expect(res.serverinfo.defaultChannel).toBe(info().defaultChannel);
        expect(res.serverinfo.registration).toBe(info().registration.enabled);
        expect(res.serverinfo.slots.limit).toBe(info().slots.limit);
        expect(res.serverinfo.uploadFileTypes).toEqual(info().uploadFileTypes);
        expect(typeof res.serverinfo.public_key).toBe("string");
    });

    test("members do not get the management fields", async () => {
        const res = await emit(socket, "getServerInfo", auth(USER));

        for (const key of ["rateLimit", "dropInterval", "maxUploadStorage", "moderation", "login", "discovery", "sql", "livekit"]) {
            expect([key, key in res.serverinfo]).toEqual([key, false]);
        }
    });

    test("server managers also get the management fields", async () => {
        const res = await emit(socket, "getServerInfo", auth(ADMIN));

        expect(res.serverinfo.rateLimit).toBe(info().rateLimit);
        expect(res.serverinfo.dropInterval).toBe(info().dropInterval);
        expect(res.serverinfo.maxUploadStorage).toBe(info().maxUploadStorage);
        expect(res.serverinfo.moderation).toEqual(info().moderation);
        expect(res.serverinfo.registration).toEqual(info().registration);
        expect(res.serverinfo.discovery).toEqual(info().discovery);
        expect("sql" in res.serverinfo).toBe(false);
    });

    test("a wrong token gets no answer", async () => {
        const res = await emit(socket, "getServerInfo", { id: USER.id, token: ADMIN.token }, 500);
        expect(res).toBe(NO_RESPONSE);
    });
});

describe("saveServerInfo", () => {
    test("server managers can save the general settings", async () => {
        const res = await emit(socket, "saveServerInfo", auth(ADMIN, {
            serverinfo: {
                name: "Sec Integration Server",
                description: "Sec integration description",
                countryCode: "DE",
                instance: { contact: { email: "sec@example.test", owner: { name: "Sec Owner" } } },
                moderation: { ratelimit: { actions: { user_slowmode: "3" }, record_history: "7 days" } }
            }
        }));

        expect(res).toEqual({ error: null });
        expect(info().name).toBe("Sec Integration Server");
        expect(info().description).toBe("Sec integration description");
        expect(info().instance.contact.email).toBe("sec@example.test");
        expect(info().instance.contact.owner.name).toBe("Sec Owner");
        expect(info().moderation.ratelimit.actions.user_slowmode).toBe(3);
        expect(info().moderation.ratelimit.record_history).toBe("7 days");

        const publicInfo = await emit(socket, "getServerInfo", auth(USER));
        expect(publicInfo.serverinfo.name).toBe("Sec Integration Server");
        expect(publicInfo.serverinfo.description).toBe("Sec integration description");
        expect(publicInfo.serverinfo.instance.contact.email).toBe("sec@example.test");
    });

    test("fields that are not sent stay untouched", async () => {
        const before = structuredClone(info().instance.contact);
        const res = await emit(socket, "saveServerInfo", auth(ADMIN, { serverinfo: { description: "Sec second description" } }));

        expect(res).toEqual({ error: null });
        expect(info().description).toBe("Sec second description");
        expect(info().name).toBe("Sec Integration Server");
        expect(info().instance.contact).toEqual(before);
    });

    test("script tags are removed from the server name", async () => {
        const res = await emit(socket, "saveServerInfo", auth(ADMIN, {
            serverinfo: { name: "Sec <script>alert(1)</script>Name" }
        }));

        expect(res).toEqual({ error: null });
        expect(String(info().name)).toContain("Sec");
        expect(String(info().name).toLowerCase()).not.toContain("<script");
    });

    test("boolean strings are stored as booleans", async () => {
        const res = await emit(socket, "saveServerInfo", auth(ADMIN, { serverinfo: { registration: { enabled: "false" } } }));

        expect(res).toEqual({ error: null });
        expect(info().registration.enabled).toBe(false);

        await emit(socket, "saveServerInfo", auth(ADMIN, { serverinfo: { registration: { enabled: "true" } } }));
        expect(info().registration.enabled).toBe(true);
    });

    test("members without manageServer are rejected", async () => {
        const before = structuredClone({ name: info().name, description: info().description, contact: info().instance.contact });

        for (const member of [USER, MOD]) {
            const res = await emit(socket, "saveServerInfo", auth(member, {
                serverinfo: { name: "Sec Hijacked", description: "Sec Hijacked", instance: { contact: { email: "evil@example.test" } } }
            }));
            expect([member.name, typeof res?.error]).toEqual([member.name, "string"]);
        }

        expect({ name: info().name, description: info().description, contact: info().instance.contact }).toEqual(before);
    });

    test("a wrong token gets no answer and changes nothing", async () => {
        const before = info().name;
        const res = await emit(socket, "saveServerInfo", { id: ADMIN.id, token: USER.token, serverinfo: { name: "Sec Hijacked" } }, 500);

        expect(res).toBe(NO_RESPONSE);
        expect(info().name).toBe(before);
    });
});

describe("updateServerName and updateServerDesc", () => {
    test("administrators can rename the server", async () => {
        const res = await emit(socket, "updateServerName", auth(ADMIN, { value: "Sec Renamed Server" }));

        expect(res.type).toBe("success");
        expect(info().name).toBe("Sec Renamed Server");

        const publicInfo = await emit(socket, "getServerInfo", auth(USER));
        expect(publicInfo.serverinfo.name).toBe("Sec Renamed Server");
    });

    test("members cannot rename the server", async () => {
        for (const member of [USER, MOD]) {
            const res = await emit(socket, "updateServerName", auth(member, { value: "Sec Hijacked" }));
            expect([member.name, res?.type]).toEqual([member.name, "error"]);
        }
        expect(info().name).toBe("Sec Renamed Server");
    });

    test("administrators can change the description", async () => {
        const res = await emit(socket, "updateServerDesc", auth(ADMIN, { value: "Sec new description" }));

        expect(res.type).toBe("success");
        expect(info().description).toBe("Sec new description");

        const publicInfo = await emit(socket, "getServerInfo", auth(USER));
        expect(publicInfo.serverinfo.description).toBe("Sec new description");
    });

    test("members cannot change the description", async () => {
        for (const member of [USER, MOD]) {
            const res = await emit(socket, "updateServerDesc", auth(member, { value: "Sec Hijacked" }));
            expect([member.name, res?.type]).toEqual([member.name, "error"]);
        }
        expect(info().description).toBe("Sec new description");
    });

    test("a wrong token gets no answer and changes nothing", async () => {
        const name = await emit(socket, "updateServerName", { id: ADMIN.id, token: USER.token, value: "Sec Hijacked" }, 500);
        const desc = await emit(socket, "updateServerDesc", { id: ADMIN.id, token: USER.token, value: "Sec Hijacked" }, 500);

        expect(name).toBe(NO_RESPONSE);
        expect(desc).toBe(NO_RESPONSE);
        expect(info().name).toBe("Sec Renamed Server");
        expect(info().description).toBe("Sec new description");
    });
});
