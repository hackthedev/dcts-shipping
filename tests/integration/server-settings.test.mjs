import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import fs from "fs";
import {
    saveConfig,
    serverconfig,
} from "../../modules/functions/init/config.mjs";
import { debugmode } from "../../modules/functions/init/general.mjs";
import { queryDatabase } from "../../modules/functions/mysql/mysql.mjs";
import {
    ADMIN, MOD, NO_RESPONSE, USER,
    auth, emit, openSocket, removeFixtures, seedFixtures
} from "../security/helpers.mjs";
import {
    getActiveServer,
    getServer,
    getServerSetting,
    getServerSettingForServer,
    setActiveServer,
    setServerSetting,
    setServerSettingForServer,
} from "../../modules/functions/servers.mjs";
import { waitUntil } from "./server-helpers.mjs";

const MEDIA_KEYS = ["maxUploadStorageMb", "useCloudflareImageCDN", "cfAccountId", "cfAccountToken", "cfHash"];

let socket;
let saved;

function info() {
    return serverconfig.serverinfo;
}

function maxUploadStorage() {
    return info().maxUploadStorageMb ?? 1024;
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

describe("server setting helpers", () => {
    async function withActiveServer(callback) {
        const previous = getActiveServer();
        setActiveServer(await getServer("0"));
        try {
            return await callback();
        } finally {
            setActiveServer(previous);
        }
    }

    test("resolves serverinfo paths and database column names", async () => {
        const expected = info().system.welcome.message;
        const prefixed = await getServerSettingForServer(
            "0",
            "serverinfo.system.welcome.message",
        );
        const relative = await getServerSettingForServer(
            "0",
            "system.welcome.message",
        );
        const column = await getServerSettingForServer(
            "0",
            "welcomeMessageText",
        );

        expect([prefixed, relative, column]).toEqual([expected, expected, expected]);
    });

    test("accepts the same aliases when saving", async () => {
        const expected = info().system.welcome.message;

        await setServerSettingForServer(
            "0",
            "serverinfo.system.welcome.message",
            expected,
        );

        expect(await getServerSettingForServer(
            "0",
            "serverinfo.system.welcome.message",
        )).toBe(expected);
    });

    test("updates the active serverconfig when settings are read from the database", async () => {
        await withActiveServer(async () => {
            const [row] = await queryDatabase(
                "SELECT maxUploadStorageMb FROM servers WHERE id = '0'",
            );
            const original = Number(row.maxUploadStorageMb);
            const changed = original + 37;

            try {
                await queryDatabase(
                    "UPDATE servers SET maxUploadStorageMb = ? WHERE id = '0'",
                    [changed],
                );
                expect(info().maxUploadStorageMb).toBe(original);

                expect(await getServerSetting(
                    "serverinfo.maxUploadStorageMb",
                )).toBe(changed);
                expect(info().maxUploadStorageMb).toBe(changed);
            } finally {
                await queryDatabase(
                    "UPDATE servers SET maxUploadStorageMb = ? WHERE id = '0'",
                    [original],
                );
                await getServerSetting("serverinfo.maxUploadStorageMb");
            }
        });
    });

    test("setServerSetting writes the database and updates the active serverconfig", async () => {
        await withActiveServer(async () => {
            const [row] = await queryDatabase(
                "SELECT blockTor FROM server_settings_moderation_ip WHERE serverId = '0'",
            );
            const original = Boolean(row.blockTor);
            const changed = !original;

            try {
                await setServerSetting(
                    "serverinfo.moderation.ip.blockTor",
                    changed,
                );

                const [stored] = await queryDatabase(
                    "SELECT blockTor FROM server_settings_moderation_ip WHERE serverId = '0'",
                );
                expect(Boolean(stored.blockTor)).toBe(changed);
                expect(info().moderation.ip.blockTor).toBe(changed);
            } finally {
                await setServerSetting(
                    "serverinfo.moderation.ip.blockTor",
                    original,
                );
            }
        });
    });

    test("saveConfig writes runtime changes to the database and updates the active config", async () => {
        await withActiveServer(async () => {
            const [row] = await queryDatabase(
                "SELECT blockTor FROM server_settings_moderation_ip WHERE serverId = '0'",
            );
            const original = Boolean(row.blockTor);
            const changed = !original;
            const configFile = fs.readFileSync("./configs/config.json", "utf8");

            try {
                info().moderation.ip.blockTor = changed;
                await saveConfig(serverconfig);

                const [stored] = await queryDatabase(
                    "SELECT blockTor FROM server_settings_moderation_ip WHERE serverId = '0'",
                );
                expect(Boolean(stored.blockTor)).toBe(changed);
                expect(info().moderation.ip.blockTor).toBe(changed);
                expect(fs.readFileSync("./configs/config.json", "utf8")).toBe(configFile);
            } finally {
                info().moderation.ip.blockTor = original;
                await saveConfig(serverconfig);
            }
        });
    });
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

        for (const key of ["rateLimit", "dropInterval", "maxUploadStorage", "maxUploadStorageMb", "moderation", "login", "discovery", "sql", "livekit"]) {
            expect([key, key in res.serverinfo]).toEqual([key, false]);
        }
    });

    test("server managers also get the management fields", async () => {
        const res = await emit(socket, "getServerInfo", auth(ADMIN));

        expect(res.serverinfo.rateLimit).toBe(info().rateLimit);
        expect(res.serverinfo.dropInterval).toBe(info().dropInterval);
        expect(res.serverinfo.maxUploadStorage).toBe(maxUploadStorage());
        expect(res.serverinfo.maxUploadStorageMb).toBe(maxUploadStorage());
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

describe("saveMediaSettings", () => {
    const settings = {
        maxLocalUpload: 2048,
        useCloudflare: true,
        cloudflareAccountId: "sec-account",
        cloudflareAccountToken: "sec-token",
        cloudflareHash: "sec-hash"
    };

    test("members without manageUploads are rejected", async () => {
        const before = Object.fromEntries(MEDIA_KEYS.map(key => [key, info()[key]]));

        for (const member of [USER, MOD]) {
            const res = await emit(socket, "saveMediaSettings", auth(member, settings));
            expect([member.name, res?.type]).toEqual([member.name, "error"]);
        }

        expect(Object.fromEntries(MEDIA_KEYS.map(key => [key, info()[key]]))).toEqual(before);
    });

    test("administrators can save the media settings", async () => {
        const res = await emit(socket, "saveMediaSettings", auth(ADMIN, settings));

        expect(res.type).toBe("success");
        expect(info().maxUploadStorageMb).toBe(2048);
        expect(info().useCloudflareImageCDN).toBe(true);
        expect(info().cfAccountId).toBe("sec-account");
        expect(info().cfAccountToken).toBe("sec-token");
        expect(info().cfHash).toBe("sec-hash");

        const managed = await emit(socket, "getServerInfo", auth(ADMIN));
        expect(managed.serverinfo.maxUploadStorage).toBe(2048);
        expect(managed.serverinfo.maxUploadStorageMb).toBe(2048);
    });
});

describe("saveRateSettings", () => {
    test("members without manageRateSettings are rejected", async () => {
        const before = [info().rateLimit, info().dropInterval];

        for (const member of [USER, MOD]) {
            const res = await emit(socket, "saveRateSettings", auth(member, { newRateLimit: 1, newDropInterval: 1 }));
            expect([member.name, res?.type]).toEqual([member.name, "error"]);
        }

        expect([info().rateLimit, info().dropInterval]).toEqual(before);
    });

    test("administrators can save the rate settings", async () => {
        const res = await emit(socket, "saveRateSettings", auth(ADMIN, { newRateLimit: 54321, newDropInterval: 7 }));

        expect(res.type).toBe("success");
        expect(info().rateLimit).toBe(54321);
        expect(info().dropInterval).toBe(7);

        const managed = await emit(socket, "getServerInfo", auth(ADMIN));
        expect(managed.serverinfo.rateLimit).toBe(54321);
        expect(managed.serverinfo.dropInterval).toBe(7);
    });
});

describe("IP info settings", () => {
    test("administrators can read the settings", async () => {
        const res = await emit(socket, "getIpInfoSettings", auth(ADMIN));
        expect(res).toEqual({ ip: info().moderation.ip });
    });

    test("members cannot read the settings", async () => {
        for (const member of [USER, MOD]) {
            const res = await emit(socket, "getIpInfoSettings", auth(member));
            expect([member.name, typeof res?.error, "ip" in res]).toEqual([member.name, "string", false]);
        }
    });

    test("members cannot save the settings", async () => {
        const before = structuredClone(info().moderation.ip);

        for (const member of [USER, MOD]) {
            const res = await emit(socket, "saveIpInfoSettings", auth(member, { ip: { blockVPN: !before.blockVPN, blacklist: ["198.51.100.7"] } }));
            expect([member.name, typeof res?.error]).toEqual([member.name, "string"]);
        }

        expect(info().moderation.ip).toEqual(before);
    });

    test("administrators can save the settings", async () => {
        const before = structuredClone(info().moderation.ip);
        const res = await emit(socket, "saveIpInfoSettings", auth(ADMIN, {
            ip: { blockVPN: !before.blockVPN, blockedCountryCodes: ["XX"], blacklist: ["198.51.100.7"] }
        }), 3000);

        expect(res).toEqual({ error: null });
        expect(info().moderation.ip.blockVPN).toBe(!before.blockVPN);
        expect(info().moderation.ip.blockedCountryCodes).toEqual(["XX"]);
        expect(info().moderation.ip.blacklist).toEqual(["198.51.100.7"]);
        expect(info().moderation.ip.blockTor).toBe(before.blockTor);
        expect(info().moderation.ip.urlWhitelist).toEqual(before.urlWhitelist);

        const read = await emit(socket, "getIpInfoSettings", auth(ADMIN));
        expect(read.ip.blockedCountryCodes).toEqual(["XX"]);
        expect(read.ip.blockVPN).toBe(!before.blockVPN);

        const restored = await emit(socket, "saveIpInfoSettings", auth(ADMIN, { ip: before }), 3000);
        expect(restored).toEqual({ error: null });
        expect(info().moderation.ip).toEqual(before);
    });

    test("a wrong token gets no answer", async () => {
        const read = await emit(socket, "getIpInfoSettings", { id: ADMIN.id, token: USER.token }, 500);
        const write = await emit(socket, "saveIpInfoSettings", { id: ADMIN.id, token: USER.token, ip: { blacklist: ["198.51.100.8"] } }, 500);

        expect(read).toBe(NO_RESPONSE);
        expect(write).toBe(NO_RESPONSE);
        expect(info().moderation.ip.blacklist).not.toContain("198.51.100.8");
    });
});

describe("updateRegistration", () => {
    test("members without manageServer are rejected", async () => {
        const before = info().registration.enabled;

        for (const member of [USER, MOD]) {
            const res = await emit(socket, "updateRegistration", auth(member, { enabled: !before }));
            expect([member.name, typeof res?.error]).toEqual([member.name, "string"]);
        }

        expect(info().registration.enabled).toBe(before);
    });

    test("administrators can disable and enable the registration", async () => {
        socket.emit("updateRegistration", auth(ADMIN, { enabled: false }), () => {});
        expect(await waitUntil(() => info().registration.enabled === false)).toBe(true);

        const closed = await emit(socket, "getServerInfo", auth(USER));
        expect(closed.serverinfo.registration).toBe(false);

        socket.emit("updateRegistration", auth(ADMIN, { enabled: true }), () => {});
        expect(await waitUntil(() => info().registration.enabled === true)).toBe(true);

        const open = await emit(socket, "getServerInfo", auth(USER));
        expect(open.serverinfo.registration).toBe(true);
    });

    test("a wrong token changes nothing", async () => {
        const before = info().registration.enabled;
        const res = await emit(socket, "updateRegistration", { id: ADMIN.id, token: USER.token, enabled: !before }, 500);

        expect(res).toBe(NO_RESPONSE);
        expect(info().registration.enabled).toBe(before);
    });
});

describe("Themes, plugins and test files", () => {
    function localThemes() {
        return fs.readdirSync("./public/css/themes", { withFileTypes: true }).filter(entry => entry.isDirectory()).map(entry => entry.name);
    }

    test("members get the installed themes", async () => {
        const res = await emit(socket, "getThemes", auth(USER));

        expect(res.error).toBeNull();
        expect(localThemes().length).toBeGreaterThan(0);
        for (const theme of localThemes()) expect(res.themes).toContain(theme);
    });

    test("getThemes needs a valid login", async () => {
        const res = await emit(socket, "getThemes", { id: USER.id, token: ADMIN.token }, 500);
        expect(res).toBe(NO_RESPONSE);
    });

    test("getThemeFiles lists the css files of a theme", async () => {
        const theme = localThemes()[0];
        const expected = fs.readdirSync(`./public/css/themes/${theme}`).filter(file => file.endsWith(".css"));
        const res = await emit(socket, "getThemeFiles", theme);

        expect(res.error).toBeNull();
        expect(expected.length).toBeGreaterThan(0);
        expect(res.files.sort()).toEqual(expected.sort());
    });

    test("getThemeFiles returns nothing for an unknown theme", async () => {
        const res = await emit(socket, "getThemeFiles", "sec-theme-that-does-not-exist");
        expect(res).toEqual({ error: null, files: [] });
    });

    test("getPluginList lists the installed plugin folders", async () => {
        const folders = fs.readdirSync("./public/plugins", { withFileTypes: true }).filter(entry => entry.isDirectory()).map(entry => entry.name);
        const res = await emit(socket, "getPluginList", auth(USER));

        expect(res.type).toBe("success");
        expect(Object.keys(res.plugins).sort()).toEqual(folders.sort());
        for (const plugin of Object.values(res.plugins)) expect(Array.isArray(plugin.filePaths)).toBe(true);
    });

    test.skipIf(debugmode)("getTestFiles is only available in debug mode", async () => {
        const res = await emit(socket, "getTestFiles", auth(ADMIN));
        expect(res).toEqual({ error: "Only available in debug mode", files: null });
    });
});
