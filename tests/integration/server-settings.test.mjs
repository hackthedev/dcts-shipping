import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import fs from "fs";
import { serverconfig } from "../../modules/functions/init/config.mjs";
import { debugmode } from "../../modules/functions/init/general.mjs";
import { queryDatabase } from "../../modules/functions/mysql/mysql.mjs";
import {
    ADMIN, MOD, NO_RESPONSE, USER,
    auth, emit, openSocket, removeFixtures, seedFixtures
} from "../security/helpers.mjs";
import {
    getSetting,
    setSetting,
    getActiveServer,
    getActiveServerId,
    getServer,
    getServerSetting,
    getServerSettingForServer,
    setActiveServer,
    setServerSetting,
    setServerSettingForServer,
} from "../../modules/functions/servers.mjs";
import { waitUntil } from "./server-helpers.mjs";

const mediaKeys = ["maxUploadStorageMb"];

let socket;
let saved;

const ipKeys = [
    "urlWhitelist", "companyDomainWhitelist", "blacklist", "whitelist", "blockedCountryCodes",
    "blockDataCenter", "blockSatelite", "blockCrawler", "blockBogon", "blockProxy", "blockVPN", "blockTor", "blockAbuser"
];
const banKeys = ["allowXSSTesting", "displayName", "displayMessageNotice", "ipBanDuration", "memberListHideBanned"];
const changedKeys = [
    "name", "description", "countryCode", "rateLimit", "dropInterval", "registrationEnabled",
    "contactEmail", "contactOwner", "userSlowmode", "recordHistory", ...mediaKeys
];

function snapshot(keys) {
    return Object.fromEntries(keys.map(key => [key, structuredClone(getSetting(key))]));
}

function contact() {
    return {
        email: getSetting("contactEmail"), website: getSetting("contactWebsite"), owner: getSetting("contactOwner"),
        reddit: getSetting("contactReddit"), discord: getSetting("contactDiscord"),
        github: getSetting("contactGithub"), signal: getSetting("contactSignal")
    };
}

beforeAll(async () => {
    seedFixtures();
    socket = await openSocket();
    saved = {settings: snapshot(changedKeys), ip: snapshot(ipKeys)};
});

afterAll(async () => {
    await emit(socket, "saveIpInfoSettings", auth(ADMIN, { ip: saved.ip }), 3000);
    for (const [key, value] of Object.entries(saved.settings)) await setSetting(key, value);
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
        const expected = getSetting("welcomeMessageText");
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
        const expected = getSetting("welcomeMessageText");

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

    test("refreshes the active setting when read from the database", async () => {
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
                expect(getSetting("maxUploadStorageMb")).toBe(original);

                expect(await getServerSetting(
                    "serverinfo.maxUploadStorageMb",
                )).toBe(changed);
                expect(getSetting("maxUploadStorageMb")).toBe(changed);
            } finally {
                await queryDatabase(
                    "UPDATE servers SET maxUploadStorageMb = ? WHERE id = '0'",
                    [original],
                );
                await getServerSetting("serverinfo.maxUploadStorageMb");
            }
        });
    });

    test("setServerSetting writes JSON settings and updates the active server", async () => {
        await withActiveServer(async () => {
            const original = getSetting("blockTor");
            try {
                await setServerSetting("serverinfo.moderation.ip.blockTor", !original);
                const [stored] = await queryDatabase(
                    "SELECT value FROM serversettings WHERE serverId = '0' AND settingKey = 'blockTor'",
                );
                expect(JSON.parse(stored.value)).toBe(!original);
                expect(getSetting("blockTor")).toBe(!original);
            } finally {
                await setServerSetting("serverinfo.moderation.ip.blockTor", original);
            }
        });
    });

    test("setSetting persists runtime changes without rewriting the instance config", async () => {
        await withActiveServer(async () => {
            const original = getSetting("blockTor");
            const configFile = fs.readFileSync("./configs/config.json", "utf8");
            try {
                await setSetting("blockTor", !original);
                expect(await getServerSettingForServer("0", "blockTor")).toBe(!original);
                expect(getSetting("blockTor")).toBe(!original);
                expect(fs.readFileSync("./configs/config.json", "utf8")).toBe(configFile);
            } finally {
                await setSetting("blockTor", original);
            }
        });
    });
});

describe("getServerInfo", () => {
    test("members get the public server info", async () => {
        const res = await emit(socket, "getServerInfo", auth(USER));

        expect(res.serverinfo.name).toBe(getSetting("name"));
        expect(res.serverinfo.defaultChannel).toBe(getSetting("defaultChannel"));
        expect(res.serverinfo.registration).toBe(getSetting("registrationEnabled"));
        expect(typeof res.serverinfo.registration).toBe("boolean");
        expect(res.serverinfo.slots.limit).toBe(getSetting("slots"));
        expect(res.serverinfo.uploadFileTypes).toEqual(getSetting("uploadFileTypes"));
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

        expect(res.serverinfo.rateLimit).toBe(getSetting("rateLimit"));
        expect(res.serverinfo.dropInterval).toBe(getSetting("dropInterval"));
        expect(res.serverinfo.maxUploadStorage).toBe(getSetting("maxUploadStorageMb"));
        expect(res.serverinfo.maxUploadStorageMb).toBe(getSetting("maxUploadStorageMb"));
        expect(res.serverinfo.moderation).toEqual({
            ip: snapshot(ipKeys),
            bans: snapshot(banKeys),
            ratelimit: {
                actions: {
                    user_slowmode: getSetting("userSlowmode"),
                    user_slowmode_duration: getSetting("userSlowmodeDuration"),
                    ratelimit: getSetting("actionRateLimit")
                },
                record_history: getSetting("recordHistory")
            }
        });
        expect(res.serverinfo.registration).toEqual({enabled: getSetting("registrationEnabled"), accessCodes: serverconfig.serverinfo.registration.accessCodes});
        expect(res.serverinfo.discovery).toEqual({
            enabled: getSetting("discoveryEnabled"), networkSyncing: getSetting("discoveryNetworkSyncing"),
            defaultStatus: getSetting("discoveryDefaultStatus"), hosts: getSetting("discoveryHosts")
        });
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
        expect(getSetting("name")).toBe("Sec Integration Server");
        expect(getSetting("description")).toBe("Sec integration description");
        expect(contact().email).toBe("sec@example.test");
        expect(contact().owner.name).toBe("Sec Owner");
        expect(getSetting("userSlowmode")).toBe(3);
        expect(getSetting("recordHistory")).toBe("7 days");

        const publicInfo = await emit(socket, "getServerInfo", auth(USER));
        expect(publicInfo.serverinfo.name).toBe("Sec Integration Server");
        expect(publicInfo.serverinfo.description).toBe("Sec integration description");
        expect(publicInfo.serverinfo.instance.contact.email).toBe("sec@example.test");
    });

    test("fields that are not sent stay untouched", async () => {
        const before = structuredClone(contact());
        const res = await emit(socket, "saveServerInfo", auth(ADMIN, { serverinfo: { description: "Sec second description" } }));

        expect(res).toEqual({ error: null });
        expect(getSetting("description")).toBe("Sec second description");
        expect(getSetting("name")).toBe("Sec Integration Server");
        expect(contact()).toEqual(before);
    });

    test("script tags are removed from the server name", async () => {
        const res = await emit(socket, "saveServerInfo", auth(ADMIN, {
            serverinfo: { name: "Sec <script>alert(1)</script>Name" }
        }));

        expect(res).toEqual({ error: null });
        expect(String(getSetting("name"))).toContain("Sec");
        expect(String(getSetting("name")).toLowerCase()).not.toContain("<script");
    });

    test("boolean strings are stored as booleans", async () => {
        const res = await emit(socket, "saveServerInfo", auth(ADMIN, { serverinfo: { registration: { enabled: "false" } } }));

        expect(res).toEqual({ error: null });
        expect(getSetting("registrationEnabled")).toBe(false);

        await emit(socket, "saveServerInfo", auth(ADMIN, { serverinfo: { registration: { enabled: "true" } } }));
        expect(getSetting("registrationEnabled")).toBe(true);
    });

    test("members without manageServer are rejected", async () => {
        const before = structuredClone({ name: getSetting("name"), description: getSetting("description"), contact: contact() });

        for (const member of [USER, MOD]) {
            const res = await emit(socket, "saveServerInfo", auth(member, {
                serverinfo: { name: "Sec Hijacked", description: "Sec Hijacked", instance: { contact: { email: "evil@example.test" } } }
            }));
            expect([member.name, typeof res?.error]).toEqual([member.name, "string"]);
        }

        expect({ name: getSetting("name"), description: getSetting("description"), contact: contact() }).toEqual(before);
    });

    test("a wrong token gets no answer and changes nothing", async () => {
        const before = getSetting("name");
        const res = await emit(socket, "saveServerInfo", { id: ADMIN.id, token: USER.token, serverinfo: { name: "Sec Hijacked" } }, 500);

        expect(res).toBe(NO_RESPONSE);
        expect(getSetting("name")).toBe(before);
    });
});

describe("updateServerName and updateServerDesc", () => {
    test("administrators can rename the server", async () => {
        const res = await emit(socket, "updateServerName", auth(ADMIN, { value: "Sec Renamed Server" }));

        expect(res.type).toBe("success");
        expect(getSetting("name")).toBe("Sec Renamed Server");

        const publicInfo = await emit(socket, "getServerInfo", auth(USER));
        expect(publicInfo.serverinfo.name).toBe("Sec Renamed Server");
    });

    test("members cannot rename the server", async () => {
        for (const member of [USER, MOD]) {
            const res = await emit(socket, "updateServerName", auth(member, { value: "Sec Hijacked" }));
            expect([member.name, res?.type]).toEqual([member.name, "error"]);
        }
        expect(getSetting("name")).toBe("Sec Renamed Server");
    });

    test("administrators can change the description", async () => {
        const res = await emit(socket, "updateServerDesc", auth(ADMIN, { value: "Sec new description" }));

        expect(res.type).toBe("success");
        expect(getSetting("description")).toBe("Sec new description");

        const publicInfo = await emit(socket, "getServerInfo", auth(USER));
        expect(publicInfo.serverinfo.description).toBe("Sec new description");
    });

    test("members cannot change the description", async () => {
        for (const member of [USER, MOD]) {
            const res = await emit(socket, "updateServerDesc", auth(member, { value: "Sec Hijacked" }));
            expect([member.name, res?.type]).toEqual([member.name, "error"]);
        }
        expect(getSetting("description")).toBe("Sec new description");
    });

    test("a wrong token gets no answer and changes nothing", async () => {
        const name = await emit(socket, "updateServerName", { id: ADMIN.id, token: USER.token, value: "Sec Hijacked" }, 500);
        const desc = await emit(socket, "updateServerDesc", { id: ADMIN.id, token: USER.token, value: "Sec Hijacked" }, 500);

        expect(name).toBe(NO_RESPONSE);
        expect(desc).toBe(NO_RESPONSE);
        expect(getSetting("name")).toBe("Sec Renamed Server");
        expect(getSetting("description")).toBe("Sec new description");
    });
});

describe("saveMediaSettings", () => {
    const settings = {
        maxLocalUpload: 2048
    };

    test("members without manageUploads are rejected", async () => {
        const before = snapshot(mediaKeys);

        for (const member of [USER, MOD]) {
            const res = await emit(socket, "saveMediaSettings", auth(member, settings));
            expect([member.name, res?.type]).toEqual([member.name, "error"]);
        }

        expect(snapshot(mediaKeys)).toEqual(before);
    });

    test("administrators can save the media settings", async () => {
        const res = await emit(socket, "saveMediaSettings", auth(ADMIN, settings));

        expect(res.type).toBe("success");
        expect(getSetting("maxUploadStorageMb")).toBe(2048);

        const managed = await emit(socket, "getServerInfo", auth(ADMIN));
        expect(managed.serverinfo.maxUploadStorage).toBe(2048);
        expect(managed.serverinfo.maxUploadStorageMb).toBe(2048);
    });
});

describe("saveRateSettings", () => {
    test("members without manageRateSettings are rejected", async () => {
        const before = [getSetting("rateLimit"), getSetting("dropInterval")];

        for (const member of [USER, MOD]) {
            const res = await emit(socket, "saveRateSettings", auth(member, { newRateLimit: 1, newDropInterval: 1 }));
            expect([member.name, res?.type]).toEqual([member.name, "error"]);
        }

        expect([getSetting("rateLimit"), getSetting("dropInterval")]).toEqual(before);
    });

    test("administrators can save the rate settings", async () => {
        const res = await emit(socket, "saveRateSettings", auth(ADMIN, { newRateLimit: 54321, newDropInterval: 7 }));

        expect(res.type).toBe("success");
        expect(getSetting("rateLimit")).toBe(54321);
        expect(getSetting("dropInterval")).toBe(7);

        const managed = await emit(socket, "getServerInfo", auth(ADMIN));
        expect(managed.serverinfo.rateLimit).toBe(54321);
        expect(managed.serverinfo.dropInterval).toBe(7);
    });
});

describe("IP info settings", () => {
    test("administrators can read the settings", async () => {
        const res = await emit(socket, "getIpInfoSettings", auth(ADMIN));
        expect(res).toEqual({ ip: {...snapshot(ipKeys), apiKey: getSetting("ipSecApiKey")} });
    });

    test("members cannot read the settings", async () => {
        for (const member of [USER, MOD]) {
            const res = await emit(socket, "getIpInfoSettings", auth(member));
            expect([member.name, typeof res?.error, "ip" in res]).toEqual([member.name, "string", false]);
        }
    });

    test("members cannot save the settings", async () => {
        const before = snapshot(ipKeys);

        for (const member of [USER, MOD]) {
            const res = await emit(socket, "saveIpInfoSettings", auth(member, { ip: { blockVPN: !before.blockVPN, blacklist: ["198.51.100.7"] } }));
            expect([member.name, typeof res?.error]).toEqual([member.name, "string"]);
        }

        expect(snapshot(ipKeys)).toEqual(before);
    });

    test("administrators can save the settings", async () => {
        const before = snapshot(ipKeys);
        const res = await emit(socket, "saveIpInfoSettings", auth(ADMIN, {
            ip: { blockVPN: !before.blockVPN, blockedCountryCodes: ["XX"], blacklist: ["198.51.100.7"] }
        }), 3000);

        expect(res).toEqual({ error: null });
        expect(snapshot(ipKeys).blockVPN).toBe(!before.blockVPN);
        expect(snapshot(ipKeys).blockedCountryCodes).toEqual(["XX"]);
        expect(snapshot(ipKeys).blacklist).toEqual(["198.51.100.7"]);
        expect(snapshot(ipKeys).blockTor).toBe(before.blockTor);
        expect(snapshot(ipKeys).urlWhitelist).toEqual(before.urlWhitelist);

        const read = await emit(socket, "getIpInfoSettings", auth(ADMIN));
        expect(read.ip.blockedCountryCodes).toEqual(["XX"]);
        expect(read.ip.blockVPN).toBe(!before.blockVPN);

        const restored = await emit(socket, "saveIpInfoSettings", auth(ADMIN, { ip: before }), 3000);
        expect(restored).toEqual({ error: null });
        expect(snapshot(ipKeys)).toEqual(before);
    });

    test("a wrong token gets no answer", async () => {
        const read = await emit(socket, "getIpInfoSettings", { id: ADMIN.id, token: USER.token }, 500);
        const write = await emit(socket, "saveIpInfoSettings", { id: ADMIN.id, token: USER.token, ip: { blacklist: ["198.51.100.8"] } }, 500);

        expect(read).toBe(NO_RESPONSE);
        expect(write).toBe(NO_RESPONSE);
        expect(snapshot(ipKeys).blacklist).not.toContain("198.51.100.8");
    });
});

describe("updateRegistration", () => {
    test("members without manageServer are rejected", async () => {
        const before = getSetting("registrationEnabled");

        for (const member of [USER, MOD]) {
            const res = await emit(socket, "updateRegistration", auth(member, { enabled: !before }));
            expect([member.name, typeof res?.error]).toEqual([member.name, "string"]);
        }

        expect(getSetting("registrationEnabled")).toBe(before);
    });

    test("administrators can disable and enable the registration", async () => {
        socket.emit("updateRegistration", auth(ADMIN, { enabled: false }), () => {});
        expect(await waitUntil(() => getSetting("registrationEnabled") === false)).toBe(true);

        const closed = await emit(socket, "getServerInfo", auth(USER));
        expect(closed.serverinfo.registration).toBe(false);

        socket.emit("updateRegistration", auth(ADMIN, { enabled: true }), () => {});
        expect(await waitUntil(() => getSetting("registrationEnabled") === true)).toBe(true);

        const open = await emit(socket, "getServerInfo", auth(USER));
        expect(open.serverinfo.registration).toBe(true);
    });

    test("a wrong token changes nothing", async () => {
        const before = getSetting("registrationEnabled");
        const res = await emit(socket, "updateRegistration", { id: ADMIN.id, token: USER.token, enabled: !before }, 500);

        expect(res).toBe(NO_RESPONSE);
        expect(getSetting("registrationEnabled")).toBe(before);
    });
});

describe("Themes, plugins and test files", () => {
    const serverId = getActiveServerId();

    function localThemes() {
        const dir = `./public/css/themes/${serverId}`;
        if (!fs.existsSync(dir)) return [];
        return fs.readdirSync(dir, { withFileTypes: true }).filter(entry => entry.isDirectory()).map(entry => entry.name);
    }

    function localPlugins() {
        const dir = `./public/plugins/${serverId}`;
        if (!fs.existsSync(dir)) return [];
        return fs.readdirSync(dir, { withFileTypes: true }).filter(entry => entry.isDirectory()).map(entry => entry.name);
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
        const expected = fs.readdirSync(`./public/css/themes/${serverId}/${theme}`).filter(file => file.endsWith(".css"));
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
        const folders = localPlugins();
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
