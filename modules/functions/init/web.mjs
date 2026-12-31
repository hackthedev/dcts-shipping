import {getSetting, setSetting} from "../servers.mjs";
import path from "path";
import {serverconfig} from "./config.mjs";
//import {versionCode} from "../../../index.mjs";
import {generateId} from "../main.mjs";
import {resolveCategoryByChannelId, resolveGroupByChannelId} from "../chat/main.mjs";
import ExpressStarter from "@hackthedev/express-starter";
import Logger from "@hackthedev/terminal-logger";
import FrontendLibs from "@hackthedev/frontend-libs";
import fs from "fs";
import {fileTypeFromFile} from "file-type";
import {workerData} from "node:worker_threads";
import {getActiveServer, getActiveServerId, getServerUploadDirectory} from "../servers.mjs";
import {createManagementProxyHandler} from "./managementAccess.mjs";

export let starter = null;
export let app = null;
export let express = null;
export let server = null;
let nodeArgs = workerData?.args ?? process.argv.slice(2);

export function getWebPort(){
    return getActiveServer()?.port ?? process.env.PORT ?? getSetting("port");
}

export function skipCaddy(){
    return nodeArgs?.includes("--skip-caddy")
}

export async function initWebserver(onStarted = null){
    starter = new ExpressStarter()
    starter.registerErrorHandlers(); // avoid crashing and enable error logging

    // important for api and everything
    starter.app.use((req, res, next) => {
        const managementRequest = req.path.startsWith("/management/api");

        const emoji = /^\/img\/default_emojis\/[a-f0-9-]+\.svg$/i.test(req.path) ||
            /^\/emojis\/\d+\/[a-f0-9]{64}_[^/]+\.(png|jpe?g|gif|webp)$/i.test(req.path);
        const gif = /^\/upload\/[^/]+\.gif$/i.test(req.path);
        if (emoji) res.set("Cache-Control", "private, max-age=86400");
        else if (gif) res.set("Cache-Control", "private, max-age=900, must-revalidate");
        else res.set("Cache-Control", "no-store");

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

    starter.app.get("/upload/:filename", serveMedia);

    starter.registerTemplateMiddleware({
        publicWebDir: path.join(process.cwd(), "public"),
        getPlaceholders: async (req) => {
            const { channel } = req.query;

            let group = resolveGroupByChannelId(channel)
            let category = resolveCategoryByChannelId(channel)

            return [
                ["server.home.banner_url", () => serverconfig?.serverinfo?.home?.banner_url],
                ["server.home.title", () => getSetting("homeTitle")],
                ["server.home.subtitle", () => getSetting("homeSubtitle")],
                ["server.home.about", () => serverconfig?.serverinfo?.home?.about],

                // vc
                ["livekit.url", () => `${process.env.LIVEKIT_URL || serverconfig.serverinfo.livekit.url}`],

                //["version", () => versionCode],
                ["random", () => generateId(20)],
                ["default_theme", () => getSetting("defaultTheme") || "default.css"],

                ["meta.page.title", () => getMetaTitle(group, category, channel)],
                ["meta.page.description", () => getMetaDescription(group, category, channel)],
                ["server.name", () => getSetting("name") || "No Server Name found"],
                ["server_id", () => getActiveServerId()],
                ["group", () => serverconfig?.groups?.[group]?.info?.name || "No Group Provided"],
                ["category", () => serverconfig?.groups?.[group]?.channels.categories[category].info.name || "No Category Provided"],
                ["channel", () => serverconfig?.groups?.[group]?.channels?.categories?.[category]?.channel?.[channel]?.name || "No Channel Provided"],
            ]
        }
    }); // cool template engine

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

async function serveMedia(req, res, next) {
    if (req.headers["sec-fetch-dest"] === "image") return next();

    let filename = req.params.filename;
    if (!/^[a-f0-9]{64}(\.[a-z0-9]+)?$/i.test(filename)) return next();

    const directory = getServerUploadDirectory();

    if (!filename.includes(".")) {
        const files = await fs.promises.readdir(directory);
        filename = files.find(file => file.startsWith(filename + "."));

        if (!filename) return next();
    }

    const file = path.join(directory, filename);
    const type = await fileTypeFromFile(file).catch(() => null);
    if (!type?.mime.startsWith("video/") && !type?.mime.startsWith("audio/")) return next();

    res.setHeader("Content-Type", type.mime);
    res.setHeader("Content-Disposition", "inline");
    res.sendFile(file);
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
        return `Chat ${ channelName ? `in #${channelName} » ${getSetting("name")}` : `on ${getSetting("name")}`}`;
    } catch {
        return `Join the conversation on ${getSetting("name")}`;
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
        return `Join the conversation on ${getSetting("name")} and chat in #${serverconfig.groups[groupId].channels.categories[categoryId].channel[channelId].name}`;
    } catch {
        return `Join the conversation on ${getSetting("name")}`;
    }
}

function getCategorySpecificDescription(groupId, categoryId) {
    try {
        return `Check out #${serverconfig.groups[groupId].channels.categories[categoryId].info.name} on ${getSetting("name")}`;
    } catch {
        return `Join the conversation on ${getSetting("name")}`;
    }
}

function getGroupSpecificDescription(groupId, categoryId) {
    try {
        return `Check out ${serverconfig.groups[groupId].info.name} on ${getSetting("name")}`;
    } catch {
        return `Join the conversation on ${getSetting("name")}`;
    }
}
