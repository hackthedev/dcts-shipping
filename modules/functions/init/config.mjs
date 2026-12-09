/*
    Holy Server config file.
    needs to be above the imports else serverconfig will be undefined
 */
import JSONTools from "@hackthedev/json-tools"
import Logger from "@hackthedev/terminal-logger"
import fs from "fs";
import {checkObjectKeys} from "../main.mjs";
import {queryDatabase} from "../mysql/mysql.mjs";
import {saveMemberToDB} from "../mysql/helper.mjs";
import path from "path";
import {
    getActiveServer,
    saveServerRuntimeConfig,
} from "../servers.mjs";

export let projectConfig = JSON.parse(fs.readFileSync(path.join(process.cwd(), "package.json")).toString())

// check version file for update check
export let versionCode = projectConfig?.version ?? null

export let configPath = "./configs/config.json";
export let serverconfig = fs.existsSync(configPath) ? JSONTools.tryParse(fs.readFileSync(configPath, {encoding: "utf-8"})) : {};


export async function initConfig(){
    serverconfig = fs.existsSync(configPath) ? JSONTools.tryParse(fs.readFileSync(configPath, {encoding: "utf-8"})) : {};
    await checkConfigAdditions();
}

export function replaceServerConfig(config) {
    if (!config) return serverconfig;
    serverconfig = config;
    return serverconfig;
}

export async function checkConfigAdditions() {
    serverconfig.serverinfo ??= {};

    // Global values that are not stored per server.
    checkObjectKeys(serverconfig, "serverinfo.setup", 0)
    checkObjectKeys(serverconfig, "serverinfo.livekit.enabled", true)
    checkObjectKeys(serverconfig, "serverinfo.livekit.key", "dev")
    checkObjectKeys(serverconfig, "serverinfo.livekit.secret", "testing")
    checkObjectKeys(serverconfig, "serverinfo.livekit.url", "localhost:7880")
    checkObjectKeys(serverconfig, "serverinfo.app.url.dcts", "chat.example.com")
    checkObjectKeys(serverconfig, "serverinfo.app.url.livekit", "livekit.example.com")

    checkObjectKeys(serverconfig, "serverinfo.sql.enabled", false)
    checkObjectKeys(serverconfig, "serverinfo.sql.host", "localhost")
    checkObjectKeys(serverconfig, "serverinfo.sql.port", 3306)
    checkObjectKeys(serverconfig, "serverinfo.sql.username", "")
    checkObjectKeys(serverconfig, "serverinfo.sql.password", "")
    checkObjectKeys(serverconfig, "serverinfo.sql.database", "dcts")
    checkObjectKeys(serverconfig, "serverinfo.sql.connectionLimit", 10)

    checkObjectKeys(serverconfig, "serverinfo.registration.enabled", true)
    checkObjectKeys(serverconfig, "serverinfo.reports.enabled", true)

    checkObjectKeys(serverconfig, "serverinfo.ssl.enabled", false)
    checkObjectKeys(serverconfig, "serverinfo.ssl.key", "")
    checkObjectKeys(serverconfig, "serverinfo.ssl.cert", "")
    checkObjectKeys(serverconfig, "serverinfo.ssl.chain", "")

    // The management API itself always stays on loopback. This list controls
    // which client IPs may use the same-origin proxy exposed by a DCTS server.
    checkObjectKeys(serverconfig, "serverinfo.management.ipWhitelist", ["127.0.0.1", "::1"])

    // Legacy runtime containers still used by socket/login guards.
    checkObjectKeys(serverconfig, "ipblacklist", [])
    checkObjectKeys(serverconfig, "banlist", {})
    checkObjectKeys(serverconfig, "mutelist", {})
}

export async function saveConfig(config) {
    if (!config) return;

    // save members only to DB
    try {
        if (config.servermembers && Object.keys(config.servermembers).length > 0) {
            for (const [id, member] of Object.entries(config.servermembers)) {
                if (member && member.id) {
                    await saveMemberToDB(id, member);
                }
            }
        }
    } catch (exception) {
        Logger.error("error while trying to save config");
        Logger.error(exception);
    }

    const runtimeServerId = getActiveServer()?.id ?? config.runtime?.serverId;
    if (runtimeServerId) {
        await saveServerRuntimeConfig(config, runtimeServerId);
        return;
    }

    // write config without members
    const fileContent = JSON.stringify(
        config,
        (k, v) => (k === "servermembers" ? undefined : v),
        4,
    );

    fs.writeFileSync(configPath, fileContent);
}

export async function reloadConfig() {
    return; // deprecated

    try {
        const json = fs.readFileSync(configPath, "utf8");
        const parsed = JSON.parse(json);

        for (const key of Object.keys(serverconfig)) delete serverconfig[key];
        Object.assign(serverconfig, parsed);

        const rows = await queryDatabase("SELECT * FROM members");
        serverconfig.servermembers = {};
        for (const row of rows) {
            serverconfig.servermembers[row.id] = row;
        }
    } catch (err) {
        serverconfig.servermembers = {};
    }
}
