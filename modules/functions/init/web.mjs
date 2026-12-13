import path from "path";
import {serverconfig} from "./config.mjs";
//import {versionCode} from "../../../index.mjs";
import {generateId} from "../main.mjs";
import {resolveCategoryByChannelId, resolveGroupByChannelId} from "../chat/main.mjs";
import ExpressStarter from "@hackthedev/express-starter";
import Logger from "@hackthedev/terminal-logger";
import FrontendLibs from "@hackthedev/frontend-libs";
import fs from "fs";
import {workerData} from "node:worker_threads";
import {getActiveServer, getActiveServerId} from "../servers.mjs";
import {createManagementProxyHandler} from "./managementAccess.mjs";

export let starter = null;
export let app = null;
export let express = null;
export let server = null;
let nodeArgs = workerData?.args ?? process.argv.slice(2);

export function getWebPort(){
    return getActiveServer()?.port ?? process.env.PORT ?? serverconfig?.serverinfo?.port;
}

export function skipCaddy(){
    return nodeArgs?.includes("--skip-caddy")
}

export async function initWebserver(onStarted = null){
    starter = new ExpressStarter()
    starter.registerErrorHandlers(); // avoid crashing and enable error logging

    starter.registerTemplateMiddleware({
        publicWebDir: path.join(process.cwd(), "public"),
        getPlaceholders: async (req) => {
            const { channel } = req.query;

            let group = resolveGroupByChannelId(channel)
            let category = resolveCategoryByChannelId(channel)

            return [
                ["server.home.banner_url", () => serverconfig?.serverinfo?.home?.banner_url],
                ["server.home.title", () => serverconfig?.serverinfo?.home?.title],
                ["server.home.subtitle", () => serverconfig?.serverinfo?.home?.subtitle],
                ["server.home.about", () => serverconfig?.serverinfo?.home?.about],

                // vc
                ["livekit.url", () => `${process.env.LIVEKIT_URL || serverconfig.serverinfo.livekit.url}`],

                //["version", () => versionCode],
                ["random", () => generateId(20)],
                ["default_theme", () => serverconfig?.serverinfo?.defaultTheme || "default.css"],

                ["meta.page.title", () => getMetaTitle(group, category, channel)],
                ["meta.page.description", () => getMetaDescription(group, category, channel)],
                ["server.name", () => serverconfig?.serverinfo?.name || "No Server Name found"],
                ["server_id", () => getActiveServerId()],
                ["group", () => serverconfig?.groups?.[group]?.info?.name || "No Group Provided"],
                ["category", () => serverconfig?.groups?.[group]?.channels.categories[category].info.name || "No Category Provided"],
                ["channel", () => serverconfig?.groups?.[group]?.channels?.categories?.[category]?.channel?.[channel]?.name || "No Channel Provided"],
            ]
        }
    }); // cool template engine

    // important for api and everything
    starter.app.use((req, res, next) => {
        const managementRequest = req.path.startsWith("/management/api");

        res.set("Cache-Control", "no-store");

        if (managementRequest) {
            return next();
        }

        res.header("Access-Control-Allow-Origin", "*");
        res.header("Vary", "Origin");
        res.header("Access-Control-Allow-Methods", "GET,POST,PUT,PATCH,DELETE,OPTIONS");
        res.header("Access-Control-Allow-Headers", req.headers["access-control-request-headers"] || "Content-Type, Authorization, X-Requested-With");
        res.header("Access-Control-Max-Age", "86400");

        if (req.method === "OPTIONS") {
            return res.sendStatus(204);
        }

        next();
    });

    app = starter.app;
    express = starter.express;
    server = starter.server;

    if (workerData?.managementApiUrl) {
        starter.app.use(
            "/management/api",
            createManagementProxyHandler(workerData.managementApiUrl),
        );
    }

    starter.app.use(
        starter.express.static(
            path.join(process.cwd(), "public")
        )
    );

    starter.startHttpServer(getWebPort())
}

export async function installWebLibs(){
    try{
        let libDir = path.join(path.resolve(), "public", "js", "libs");
        if(!fs.existsSync(libDir)) fs.mkdirSync(libDir);

        const results = await FrontendLibs.installMultiple([
            { package: '@hackthedev/file-manager@1.0.0', path: libDir },
            { package: '@hackthedev/element-loader@latest', path: libDir },
            { package: '@hackthedev/rich-editor@latest', path: libDir },
            { package: '@hackthedev/chat-tools@1.0.2', path: libDir },
            { package: '@hackthedev/autocomplete@latest', path: libDir },
            { package: '@hackthedev/prompts@latest', path: libDir },
            { package: '@hackthedev/event-dispatcher@latest', path: libDir },
            { package: '@hackthedev/json-editor@latest', path: libDir },
            { package: '@hackthedev/icons@latest', path: libDir },
        ]);

        results.forEach((r) => {
            if(r?.success || r?.skipped){
                Logger.debug(r?.message)
            }
            else{
                Logger.error(r?.message)
            }
        });
    }
    catch(exc){
        Logger.error(exc);
    }
}

function getMetaTitle(groupId, categoryId, channelId) {
    try {
        let channelName = serverconfig.groups[groupId].channels.categories[categoryId].channel[channelId].name;
        return `Chat ${ channelName ? `in #${channelName} » ${serverconfig.serverinfo.name}` : `on ${serverconfig.serverinfo.name}`}`;
    } catch {
        return `Join the conversation on ${serverconfig.serverinfo.name}`;
    }
}

function getMetaDescription(groupId, categoryId, channelId) {

    if (groupId !== null && categoryId !== null && channelId !== null) {
        // get channel specific description
        return getChannelSpecificDescription(groupId, categoryId, channelId);
    }

    if (groupId !== null && categoryId === null && channelId === null) {
        // get category specific description
        return getCategorySpecificDescription(groupId, categoryId, channelId);
    }

    if (groupId !== null && categoryId === null && channelId === null) {
        // get group specific description
        return getGroupSpecificDescription(groupId, categoryId, channelId);
    }

    return "Join now and chat with others!";
}

function getChannelSpecificDescription(groupId, categoryId, channelId) {
    try {
        return `Join the conversation on ${serverconfig.serverinfo.name} and chat in #${serverconfig.groups[groupId].channels.categories[categoryId].channel[channelId].name}`;
    } catch {
        return `Join the conversation on ${serverconfig.serverinfo.name}`;
    }
}

function getCategorySpecificDescription(groupId, categoryId) {
    try {
        return `Check out #${serverconfig.groups[groupId].channels.categories[categoryId].info.name} on ${serverconfig.serverinfo.name}`;
    } catch {
        return `Join the conversation on ${serverconfig.serverinfo.name}`;
    }
}

function getGroupSpecificDescription(groupId, categoryId) {
    try {
        return `Check out ${serverconfig.groups[groupId].info.name} on ${serverconfig.serverinfo.name}`;
    } catch {
        return `Join the conversation on ${serverconfig.serverinfo.name}`;
    }
}
