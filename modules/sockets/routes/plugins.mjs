import {socketHandlers} from "../../functions/init/sockets.mjs";
import { io } from "../../functions/init/sockets.mjs";
import path from "path";
import fs from "fs";

import {checkHttpAuth} from "../../functions/main.mjs";
import {hasPermission} from "../../functions/chat/main.mjs";

import FrontendLibs from "@hackthedev/frontend-libs";
import Logger from "../../functions/logger.mjs";
import fse from "fs-extra";
import {pathToFileURL} from "url";
import {rateLimit} from "../../functions/ratelimit.mjs";
import {app} from "../../functions/init/web.mjs";
import express from "express";
import {getActiveServerId} from "../../functions/servers.mjs";

export function getPluginBasePath(serverId = getActiveServerId()) {
    return path.join(process.cwd(), "plugins", String(serverId));
}

const pluginLimiter = rateLimit({
    windowMs: 60_000,
    ipLimit: 20,
    sigLimit: 100,
    trustProxy: true
});


export function getPackageHost() {
    return "https://dist.dcts.community";
}

export function getPackageUrl(identifier, version = null) {
    if (!identifier) throw new Error("Missing identifier");
    return `${getPackageHost()}/api/package/${identifier}${version ? `/${version}` : ""}`;
}

export async function downloadFile(url, targetPath) {
    const response = await fetch(url);

    if (!response.ok) {
        throw new Error(`Download failed: ${response.status} - ${response.statusText} » ${url}`);
    }

    // safety n shit
    if(targetPath.indexOf("..") !== -1) {
        Logger.error(`Found malicious download url! ${targetPath}`);
        Logger.error("Skipping download...")
        return null;
    }

    if (!fs.existsSync(targetPath)) fs.mkdirSync(path.dirname(targetPath), {recursive: true});

    const buffer = Buffer.from(await response.arrayBuffer());
    fs.writeFileSync(targetPath, buffer);
    return targetPath;
}

export async function getPackageDetails(identifier, version = null) {
    if (!identifier) throw new Error("Missing package identifier");

    let infoRes = await fetch(getPackageUrl(identifier, version), {
        signal: AbortSignal.timeout(2500)
    })

    if (infoRes.status !== 200) {
        return {
            error: "Unable to fetch package details for " + identifier,
            response: infoRes
        }
    }

    let rawJsonData = await infoRes.json();
    return {
        package: rawJsonData?.package,
        error: null,
        response: infoRes
    }
}

export async function getPackageFiles(url) {
    if (!url) throw new Error("Missing package url");

    let filesRes = await fetch(url, {
        signal: AbortSignal.timeout(2500)
    })

    if (filesRes.status !== 200) {
        return {
            error: "Unable to fetch package files for " + url,
            response: filesRes,
            files: null
        }
    }

    let rawJsonData = await filesRes.json();
    return {
        files: rawJsonData?.files,
        error: null,
        response: filesRes
    }
}

export async function getLocalPlugins() {
    // most epic one liner i have ever done i think
    const pluginBasePath = getPluginBasePath();
    if (!fs.existsSync(pluginBasePath)) return {};

    let pluginDirs = fs.readdirSync(pluginBasePath, {withFileTypes: true}).filter(file => file.isDirectory()).map(file => file.name);
    if (pluginDirs.length === 0) return {}

    let plugins = {}
    for (let plugin of pluginDirs) {
        let pluginConfigLocation = path.join(pluginBasePath, plugin, "config.json");
        let pluginReadmeLocation = path.join(pluginBasePath, plugin, "README.md");
        let pluginReadme = null;

        if(fs.existsSync(pluginReadmeLocation)) pluginReadme = fs.readFileSync(pluginReadmeLocation, "utf8");

        if (fs.existsSync(pluginConfigLocation)) {
            let pluginConfig = JSON.parse(fs.readFileSync(pluginConfigLocation, "utf8"));
            plugins[plugin] ??= {
                ...pluginConfig,
                name: plugin,
                meta: {
                    readme: pluginReadme
                }
            }
        }
    }

    return plugins
}

async function handlePluginEndpointAuth(req, res, next) {
    let authInfo = await checkHttpAuth(req);

    if (authInfo?.valid !== true) {
        res.status(403).json({error: "You need to be authorized for this"});
        return false;
    }

    if (!authInfo?.member?.id) {
        res.status(403).json({error: "You need to be authorized for this"});
        return false;
    }

    if (!await hasPermission(authInfo?.member.id, "managePluins")) {
        res.status(403).json({error: "You need to be authorized for this"});
        return false;
    }

    return true;
}

export async function initPluginSystem() {
    Logger.debug("Initializing plugin system...");

    // Directories where plugin files are located
    const activeServerId = getActiveServerId();
    const pluginsDir = getPluginBasePath(activeServerId);
    const publicPluginsDir = path.join(path.resolve(), "public", "plugins", activeServerId);
    fs.mkdirSync(pluginsDir, {recursive: true});

    // function to dynamically load and register socket event handlers
    const loadPluginSocketEvents = async (pluginSocketsDir, socketHandlers) => {
        const files = fs.readdirSync(pluginSocketsDir, {
            recursive: true
        });

        for (const file of files) {
            if (!file.endsWith(".mjs")) continue;

            const filePath = path.join(pluginSocketsDir, file);

            try {
                const fileUrl = pathToFileURL(filePath).href;
                const {default: handler} = await import(fileUrl);

                if (typeof handler !== "function") {
                    throw new Error(`Default export is not a function: ${filePath}`);
                }

                socketHandlers.push((socket) => {
                    return handler(io, socket);
                });

                Logger.debug(`Preloaded plugin socket handler: ${filePath}`);
            } catch (error) {
                Logger.error(filePath);
                Logger.error(error);
            }
        }
    };
    // Function to dynamically load and execute plugin functions
    const loadAndExecutePluginFunctions = async (pluginFunctionsDir) => {
        const files = fs.readdirSync(pluginFunctionsDir);
        for (const file of files) {
            if (file.endsWith(".mjs")) {
                const filePath = path.join(pluginFunctionsDir, file);
                const fileUrl = pathToFileURL(filePath).href;
                const module = await import(fileUrl);

                // Iterate over all exports in the module
                for (const [name, func] of Object.entries(module)) {
                    // Check if the export is a function and its name includes 'onLoad'
                    if (typeof func === "function" && name.includes("onLoad")) {
                        func();
                    }
                }
            }
        }
    };

    // Function to move web folders to the public directory
    const moveWebFolders = async (pluginWebDir, pluginName) => {
        const destinationDir = path.join(publicPluginsDir, pluginName);
        await fse.ensureDir(destinationDir); // Ensure the destination directory exists
        await fse.copy(pluginWebDir, destinationDir, {overwrite: true});
    };

    // Iterate over each plugin and process it
    const processPlugins = async () => {
        const pluginDirs = fs.readdirSync(pluginsDir);

        for (const pluginName of pluginDirs) {
            // ignore files
            if (fs.lstatSync(path.join(pluginsDir, pluginName)).isFile() === true)
                continue;

            const pluginDir = path.join(pluginsDir, pluginName);
            const pluginFunctionsDir = path.join(pluginDir, "functions");
            const pluginSocketsDir = path.join(pluginDir, "sockets");
            const pluginWebDir = path.join(pluginDir, "web");

            let pluginConfigPath = path.join(pluginDir, "config.json");
            let pluginConfig = null;

            if (fs.existsSync(pluginConfigPath)) {
                pluginConfig = JSON.parse(fs.readFileSync(pluginConfigPath, "utf8"));
            }
            else{
                Logger.error(`Plugin ${pluginName} is missing its config.json! Skipping!`)
                continue;
            }

            // some plugin meta
            let pluginTitle = pluginConfig?.title || false;
            let pluginEnabled = pluginConfig?.enabled || false;
            let pluginAuthor = pluginConfig?.author || "";
            let pluginVersion = pluginConfig?.version || 0;

            // skip disabled plugin
            if (pluginEnabled !== true) {
                //Logger.warn(
                //    `Skipped loading plugin ${pluginTitle} (${pluginName}) because its not enabled`,
                //);
                //continue;
            }

            let depResult = await installPluginDependencies(pluginName)
            if(depResult?.failed?.length > 0){
                Logger.error(`Skipping Plugin ${pluginName} because the following dependencies couldnt be installed:`);
                Logger.error(depResult.failed.join(", "));
                continue;
            }

            // Load and execute plugin functions
            if (fs.existsSync(pluginFunctionsDir)) {
                await loadAndExecutePluginFunctions(pluginFunctionsDir);
            }

            // Register socket events
            if (fs.existsSync(pluginSocketsDir)) {
                await loadPluginSocketEvents(pluginSocketsDir, socketHandlers);
            }

            // Move web folders to the public directory
            if (fs.existsSync(pluginWebDir)) {
                await moveWebFolders(pluginWebDir, pluginName);
            }

            Logger.info(`Loaded plugin ${Logger.colors.fgWhite + (pluginName)}`);
        }
    };

    // Process plugins at server start
    await processPlugins().catch((err) => console.error(err));
    await initPluginRoutes();
}

async function initPluginRoutes(){
    app.get("/plugins/list", pluginLimiter, async (req, res, next) => {
        return await handlePluginList(req, res, next);
    });

    app.post("/plugin/:plugin/:action", pluginLimiter, express.json(), async (req, res, next) => {
        return await handlePluginAction(req, res, next);
    });
}

export async function handlePluginList(req, res, next){
    if (await handlePluginEndpointAuth(req, res, next) !== true) return;

    let plugins = await getLocalPlugins();
    return res.status(200).json({ error: null, plugins});
}

export function isSafePluginName(pluginName) {
    if (typeof pluginName !== "string") return false;
    if (!/^[a-zA-Z0-9][a-zA-Z0-9._@-]{0,127}$/.test(pluginName)) return false;
    if (pluginName.includes("..")) return false;

    const pluginBasePath = getPluginBasePath();
    const resolved = path.resolve(pluginBasePath, pluginName);
    return path.dirname(resolved) === path.resolve(pluginBasePath);
}

function isInsideDirectory(baseDir, target) {
    const base = path.resolve(baseDir) + path.sep;
    return path.resolve(target).startsWith(base);
}

export async function handlePluginAction(req, res, next){
    if (await handlePluginEndpointAuth(req, res, next) !== true) return;

    if (!isSafePluginName(req?.params?.plugin)) {
        return res.status(403).json({error: "Invalid plugin identifier"});
    }

    const action = req?.params?.action ?? null;

    if(action === "install"){
        return await installPlugin(req, res, next);
    }

    if(action === "uninstall"){
        return await uninstallPlugin(req, res, next);
    }

    if(action === "save"){
        return await savePluginSettings(req, res, next);
    }

    return res.status(200).json({error: null});
}

async function savePluginSettings(req, res, next){
    let pluginName = req.params.plugin;
    const {settings} = req.body || {};

    if (!pluginName) return res.status(403).json({error: "missing plugin identifier"});

    // check if the plugin dir exists and if so delete it
    let pluginDirLocation = path.join(getPluginBasePath(), pluginName);
    let pluginConfigFile = path.join(pluginDirLocation, "config.json");
    if(pluginDirLocation.indexOf("..") !== -1) return res.status(403).json({error: `Malicious uninstall request by '${pluginName}'`});
    if(!fs.existsSync(pluginDirLocation)) return res.status(403).json({error: `Plugin path not found for plugin '${pluginName}'`});
    if(!fs.existsSync(pluginConfigFile)) return res.status(403).json({error: `Plugin config not found for plugin '${pluginName}'`});

    let pluginConfigObj = JSON.parse(fs.readFileSync(pluginConfigFile, "utf8").toString() ?? {})
    let pluginSettings = pluginConfigObj?.settings ?? null;

    if(settings && pluginSettings){
        pluginConfigObj.settings = settings;
        fs.writeFileSync(pluginConfigFile, JSON.stringify(pluginConfigObj, null, 2));
    }

    res.status(200).json({error: null});
}

async function uninstallPlugin(req, res, next){
    let pluginName = req.params.plugin;
    if (!pluginName) return res.status(403).json({error: "missing plugin identifier"});

    // check if the plugin dir exists and if so delete it
    let pluginDirLocation = path.join(getPluginBasePath(), pluginName);
    if(!isSafePluginName(pluginName)) return res.status(403).json({error: `Malicious uninstall request by '${pluginName}'`});

    if(fs.existsSync(pluginDirLocation)){
        fs.rmSync(pluginDirLocation, {
            recursive: true,
            force: true
        });
    }

    res.status(200).json({error: null});
}

async function installPlugin(req, res){
    let pluginName = req.params.plugin;
    if (!pluginName) return res.status(403).json({error: "missing plugin identifier"});

    // fuck you
    if(!isSafePluginName(pluginName)) return res.status(403).json({error: "Malicious request"});

    // lookup plugin info
    let pluginDetails = await getPackageDetails(pluginName);
    if (!pluginDetails?.package?.name) return res.status(404).json({error: `plugin not found: ${pluginDetails?.error ?? ""}`})

    // then lookup files to download
    let fileUrl = `${getPackageHost(pluginName)}/${pluginDetails.package.meta.paths.files}/no-version`;
    let pluginFiles = await getPackageFiles(fileUrl);
    let fileListObj = pluginFiles?.files;

    if (fileListObj?.length === 0) return res.status(404).json({error: `no plugin download files found`})

    // check if the local folder exists
    let pluginDirLocation = path.join(getPluginBasePath(), pluginName);
    let pluginConfigLocation = path.join(getPluginBasePath(), pluginName, "config.json");

    // check for malicious paths
    if(pluginDirLocation.indexOf("..") !== -1) return res.status(403).json({error: "Malicious request"});
    if(pluginConfigLocation.indexOf("..") !== -1) return res.status(403).json({error: "Malicious request"});

    if (!fs.existsSync(pluginDirLocation)) fs.mkdirSync(pluginDirLocation, {recursive: true});

    // download the files
    for (let file of fileListObj) {
        let fileDownloadUrl = `${getPackageUrl(pluginDetails.package.name)}/${file}`
        let localFilePath = path.join(pluginDirLocation, file)

        if(typeof file !== "string" || !isInsideDirectory(pluginDirLocation, localFilePath)) {
            Logger.error(`Found malicious path from plugin ${pluginName}! Skipping file download`);
            continue;
        }

        await downloadFile(fileDownloadUrl, localFilePath)
    }

    // check if the config exists so we can install dependencies etc
    if (!fs.existsSync(pluginConfigLocation)) return res.status(404).json({error: `plugin config.json not found`});
    await installPluginDependencies(pluginName);

    return res.status(200).json({ error: null})
}

export async function installPluginDependencies(pluginName) {
    if (!pluginName) throw new Error("Missing plugin name");

    let pluginDirLocation = path.join(getPluginBasePath(), pluginName);
    let pluginConfigLocation = path.join(pluginDirLocation, "config.json");

    if (!fs.existsSync(pluginConfigLocation)) {
        return Logger.error(`Plugin config.json not found for plugin '${pluginName}'`)
    }

    // lol
    if(pluginConfigLocation.indexOf("..") !== -1){
        return Logger.error(`Malicious plugin '${pluginName}' tried to do path traversal!`)
    }

    // parse plugin config.
    let pluginConfig = JSON.parse(fs.readFileSync(pluginConfigLocation, "utf8"));

    let failedDependencies = []
    // check and install all dependencies
    if (pluginConfig?.dependencies?.length > 0) {
        for (let dependency of pluginConfig.dependencies) {
            let installResult = await FrontendLibs.install(dependency, path.join(path.resolve(), "node_modules"), true);

            if(installResult?.success === false) {
                failedDependencies.push(dependency);
                Logger.error(installResult?.message);
                Logger.error(installResult);
            }
            else{
                Logger.success(installResult?.message);
            }
        }
    }

    return {
        failed: failedDependencies,
    };
}

export default (io) => (socket) => {
};
