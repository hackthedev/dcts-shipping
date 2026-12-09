import {syncDiscoveredHosts} from "./modules/functions/discovery.mjs";

import https from "https";
import http from "http";
import fs from "fs";
import path from "path";
import {isMainThread, parentPort, workerData} from "node:worker_threads";
import sanitizeHtml from "sanitize-html";

import {io, listenToIO, loadSocketHandlers} from "./modules/functions/init/sockets.mjs";

// dSync Libs
import dSyncAuth from "@hackthedev/dsync-auth";
import FrontendLibs from "@hackthedev/frontend-libs";
//import dSyncAuth from "E:\\network-z-dev\\dSyncAuth\\index.mjs";
//import dSyncWeb from "E:\\network-z-dev\\dsync-web\\index.mjs";
//import dSync from "E:\\network-z-dev\\dSync\\index.mjs";
import dSyncInbox from "@hackthedev/dsync-inbox"
//import dSyncInbox from "/run/media/marcel/SSD/network-z-dev/dSyncInbox/index.mjs"
import dSyncFiles from "@hackthedev/dsync-files";

import Logger from "./modules/functions/logger.mjs";
import dSyncSql from "@hackthedev/dsync-sql"
import dSyncIPSec from "@hackthedev/dsync-ipsec"
import dSync from "@hackthedev/dsync";

// Depending on the SSL setting, this will switch.
import {Server} from "socket.io";
import getSize from "get-folder-size";

import {fileTypeFromBuffer} from "file-type";
import xssFilters from "xss-filters";


// Import functions etc from files (= better organisation)
// Special thanks to Kannustin <3
// Main functions for chat
import {
    checkHttpAuth,
    checkRateLimit,
    checkVersionUpdate,
    generateId,
    handleTerminalCommands,
    sendMessageToUser, sleep,
    validateMemberId,
} from "./modules/functions/main.mjs";

// IO related functions
import {checkFile, checkServerDirectories,} from "./modules/functions/io.mjs";

// Chat functions
import {hasPermission} from "./modules/functions/chat/main.mjs";

import {powVerifiedUsers,} from "./modules/sockets/pow.mjs";

import {loadMembersFromDB} from "./modules/functions/mysql/helper.mjs";
import {
    checkMigrations,
    migrateLegacySingleServer,
    migrateWelcomeMessageDonateLink,
} from "./modules/functions/migrations/helper.mjs";
import JSONTools from "@hackthedev/json-tools";
import {getCache, setCache} from "./modules/functions/ip-cache.mjs";
import {emitErrorToTestingClient} from "./modules/sockets/onErrorTesting.mjs";
import {checkAndUnbanPublicKey} from "./modules/functions/ban-system/helpers.mjs";
import {getMessageObjectById} from "./modules/sockets/resolveMessage.mjs";
import {getMemberHighestUploadLimit} from "./modules/functions/chat/helper.mjs";
import {initPluginSystem} from "./modules/sockets/routes/plugins.mjs";

//import SetupWizard from "/mnt/SSD/network-z-dev/setup-wizard/index.mjs";
import SetupWizard from "@hackthedev/setup-wizard";
import express from "express";
import {initLivekitEndpoints} from "./modules/sockets/routes/livekit.mjs";
import {db, processDbEnvData, setupDbConnection} from "./modules/functions/init/database.mjs";
import {
    initConfig,
    replaceServerConfig,
    saveConfig,
    serverconfig,
    versionCode,
} from "./modules/functions/init/config.mjs";
import dSyncWeb from "@hackthedev/dsync-web";
import {app, getWebPort, initWebserver, installWebLibs, skipCaddy, starter} from "./modules/functions/init/web.mjs";
import {
    auther,
    debugmode,
    flipDebug,
    initAuther,
    signer,

} from "./modules/functions/init/general.mjs";
import {getMemberAccountById} from "./modules/functions/member.mjs";
import {
    applyServerToConfig,
    getActiveServerId,
    getServerEmojiDirectory,
    getServerRuntimeConfig,
    getServers,
    getServerUploadDirectory,
    setActiveServer,
} from "./modules/functions/servers.mjs";
import {CaddyManager} from "./modules/functions/init/caddyManager.mjs";
import {startManagementApi} from "./modules/functions/init/management.mjs";
import {WorkerManager} from "./modules/functions/init/workerManager.mjs";


// improved now
export {
    https,
    Server,
    xssFilters,
    http,
    sanitizeHtml,
    getSize,
    fileTypeFromBuffer,
};

export let checkedMediaCacheUrls = {};
export let usersocket = [];
export let loginAttempts = [];
export let useridFromSocket = [];

export let typingMembers = [];
export let ipsec;

const workerServer = workerData?.server ?? null;
if (workerServer) {
    setActiveServer(workerServer);
    parentPort?.postMessage({type: "worker-booted", serverId: workerServer.id});
}

await initConfig();
if (workerServer) {
    if (workerData.serverConfig) replaceServerConfig(workerData.serverConfig);
    else applyServerToConfig(serverconfig, workerServer, workerData.settings);
}

// handle startup args without mutating process.argv
let nodeArgs = workerData?.args ?? process.argv.slice(2);

// make it so that tests cant clear console
if (process.env.NODE_ENV === "test") {
    console.clear = () => {
    };
    Logger.log = () => {
    };
}

// if we use pterodactyl we dont wanna clear the console
// because otherwise debugging will be hell
if (!isPtero()) {
    console.clear();
} else {
    // this log is used for pterodactyl!
    console.log("Starting...");
}

// config file saving
let fileHandle = null; // File handle for the config file
let isClosing = false; // Flag to prevent multiple close attempts

// toggle debug mode
if (nodeArgs.includes("--debug") || debugmode === true || fs.existsSync("./.debug")) {
    // enable debug logging
    Logger.logDebug = true;
    flipDebug();
}

// check if needed directories are setup
checkServerDirectories();

// check if config file exists
checkFile("./plugins/settings.json", true, "{}");

if (!workerServer) processDbEnvData();


export let dsw = null;

export let syncer = null;
export let inbox = null;
export let files = new dSyncFiles();

// Catch uncaught errors
process.on("uncaughtException", function (err) {
    // Handle the error safely
    Logger.error("UNEXPECTED ERROR");
    Logger.error(err.message);
    Logger.error("Details: ");
    Logger.error(err.stack);
    emitErrorToTestingClient(err)
});

process.on("unhandledRejection", (reason) => {
    Logger.error("UNHANDLED PROMISE REJECTION");
    Logger.error(reason?.stack || reason);
    emitErrorToTestingClient(reason)
});

async function logStartupBanner() {
    const magentaBlinkColor = Logger.colors.blink + Logger.colors.bright + Logger.colors.fgMagenta;

    Logger.success("Welcome to DCTS");
    Logger.success("Official website: https://dcts.community");
    Logger.success("Checkout our subreddit at https://www.reddit.com/r/dcts/");
    Logger.success("The Official Github Repo: https://github.com/hackthedev/dcts-shipping/");
    Logger.space();
    Logger.info("\u2665".repeat(48), magentaBlinkColor);
    Logger.info("Support the project \u00bb https://ko-fi.com/shydevil", magentaBlinkColor);
    Logger.info("\u2665".repeat(48), magentaBlinkColor);
    Logger.space();
    Logger.info("You're running version " + versionCode);

    const latestVersion = await checkVersionUpdate();
    if (latestVersion != null) {
        Logger.space();
        Logger.warn(
            `New version ${latestVersion} is available!`,
            Logger.colors.blink + Logger.colors.bright,
        );
        Logger.warn(
            "Download \u00bb https://github.com/hackthedev/dcts-shipping/releases",
            Logger.colors.blink + Logger.colors.bright,
        );
        Logger.space();
    }
}

async function startDctssWorkers() {
    await setupDbConnection();
    await logStartupBanner();
    await migrateLegacySingleServer(serverconfig);
    await migrateWelcomeMessageDonateLink();

    const servers = await getServers();
    const workerManager = new WorkerManager({
        workerUrl: new URL(import.meta.url),
        args: nodeArgs,
        baseConfig: serverconfig,
    });
    const caddyManager = new CaddyManager({
        enabled: !skipCaddy(),
    });

    try {
        await caddyManager.initialize(servers, serverconfig);
    } catch (error) {
        caddyManager.available = false;
        Logger.error("Could not initialize Caddy management");
        Logger.error(error);
    }

    if (nodeArgs.includes("--management-public")) {
        Logger.warn("--management-public is ignored; use the management IP whitelist instead");
    }
    const managementApi = await startManagementApi({
        workerManager,
        caddyManager,
        host: "127.0.0.1",
    });
    workerManager.setManagementApiUrl(managementApi.url);

    Logger.info("Starting server(s)...", "", {highlight: false});
    const startupResults = await workerManager.startAll(servers, {continueOnError: true});
    const failedServers = startupResults.filter(result => result.ready !== true);
    if (failedServers.length === 0) {
        Logger.info("Done!");
    } else {
        Logger.warn(
            `Startup finished with ${failedServers.length} server(s) not ready`,
            "",
            {highlight: false},
        );
    }

    let shuttingDown = false;
    async function shutdown() {
        if (shuttingDown) return;
        shuttingDown = true;
        await Promise.allSettled([
            managementApi.close(),
            workerManager.shutdown(),
        ]);
        process.exit(0);
    }

    process.once("SIGINT", shutdown);
    process.once("SIGTERM", shutdown);
}

async function initSocketHandlers() {
    Logger.debug("Loading socket handlers...");
    await loadSocketHandlers(path.join(__dirname, "modules/sockets"), io);
}

async function initIPSec() {
    ipsec = new dSyncIPSec({
        checkCache: async (ip) => {
            let ipInfoRow = await getCache(ip, "ip_cache");
            if (ipInfoRow?.length === 0) {
                await setCache(ip, "ip_cache");
            }
        },
        setCache: async (ip, data) => {
            await setCache(ip, "ip_cache", JSON.stringify(data));
        }
    });
    ipsec.updateRule({
        blockBogon: serverconfig.serverinfo.moderation.ip.blockBogon,
        blockSatelite: serverconfig.serverinfo.moderation.ip.blockSatelite,
        blockCrawler: serverconfig.serverinfo.moderation.ip.blockCrawler,
        blockProxy: serverconfig.serverinfo.moderation.ip.blockProxy,
        blockVPN: serverconfig.serverinfo.moderation.ip.blockVPN,
        blockTor: serverconfig.serverinfo.moderation.ip.blockTor,
        blockAbuser: serverconfig.serverinfo.moderation.ip.blockAbuser,

        whitelistedUrls: serverconfig.serverinfo.moderation.ip.urlWhitelist,
        whitelistedIps: serverconfig.serverinfo.moderation.ip.whitelist,
        blacklistedIps: serverconfig.serverinfo.moderation.ip.blacklist,
        companyDomainWhitelist: serverconfig.serverinfo.moderation.ip.companyDomainWhitelist,
    });

    await ipsec.filterExpressTraffic(app)
}

export async function initDCTSServer() {
    await initLivekitEndpoints();
    await listenToIO()

    try {
        await setupDbConnection();
        if (isMainThread) await migrateLegacySingleServer(serverconfig);
        getServerEmojiDirectory(getActiveServerId());

        // load some data etc
        await loadMembersFromDB();
        await checkMigrations();

        initAuther();

        dsw = new dSyncWeb({
            express,
            app,
            db,
            dsa: dSyncAuth,
            canAccess: async (req) => {
                const {id, token} = req.body || {};
                if (!id || !token) return false;

                if (!await validateMemberId(id, null, token)) return false;
                return await hasPermission(id, "administrator");
            }
        });

        await dsw.setup();

        // server-to-server communication
        syncer = new dSync({
            prefix: "dcts",
            app,
            dSyncWeb: dsw,
            host: serverconfig.serverinfo.app.url?.dcts?.length >= 7 ? serverconfig.serverinfo.app.url.dcts : null
        });

        // upload handler
        await files.registerFileUploadHandle({
            app: starter.app,
            urlPath: "/upload",
            uploadPath: getServerUploadDirectory(getActiveServerId()),
            limits: {
                getCorsHeaders: async (req) => ({
                    "Access-Control-Allow-Origin": "*",
                    "Access-Control-Allow-Methods": "*",
                    "Access-Control-Allow-Headers": "*"
                }),

                getUploadPath: async (req) => {
                    let type = req.headers["x-upload-type"] ?? "upload";

                    if (type === "emoji") return getServerEmojiDirectory(getActiveServerId());

                    return getServerUploadDirectory(getActiveServerId());
                },

                getMaxMB: async (req) => {
                    let memberId = req.headers["x-member-id"] ?? null;
                    let memberToken = req.headers["x-member-token"] ?? null;
                    let sessionId = req.headers["x-session-id"] ?? null;
                    let publicKey = req.headers["x-public-key"] ?? null;

                    let isDCTSUser = memberId && memberToken;
                    let isRemote = sessionId && publicKey && !isDCTSUser;

                    if (isDCTSUser && await validateMemberId(memberId, null, memberToken)) {
                        return getMemberHighestUploadLimit(memberId);
                    } else if (isRemote) {
                        // validate session etc
                        let sessionResult = dSyncAuth.verifySession(auther.authSessions, sessionId, publicKey);

                        // if session is true we can try and see if the person connected to the server while using a client/app.
                        // this way the account becomes automatically linked, allowing for possibly bigger, individual limits.
                        if (sessionResult?.valid === true) {

                            // check n see if a member exists
                            let memberObj = await getMemberAccountById(publicKey);
                            if (memberObj?.id) {
                                return getMemberHighestUploadLimit(memberObj.id);
                            }
                        }

                        return serverconfig.serverinfo.messengerDefaultFileUploadLimitMb ?? 0; // setting when
                    }

                    return 0;
                },

                getMaxFolderSizeMB: async (req) => {
                    // the max. folder size of the uploadPath folder. uploads will
                    // fail once reached.
                    return serverconfig.serverinfo.maxUploadStorageMb || 1024; // 1 GB
                },

                getAllowedMimes: async (req) => {
                    // the type of media that can be uploaded
                    return serverconfig.serverinfo.uploadFileTypes
                },

                canUpload: async (req) => {
                    // optional, must return a boolean.
                    // in this example, users that arent signed in cant upload.
                    // you could extend this for checking if a user is banned etc..

                    let type = req.headers["x-upload-type"] ?? "upload";
                    if (type === "emoji") {
                        let authInfo = await checkHttpAuth(req);
                        if (authInfo?.valid !== true || !authInfo?.member?.id) return false;
                        return await hasPermission(authInfo.member.id, "manageEmojis");
                    }

                    return true;
                },

                canAccessFiles: (req, res, next) => {
                    // optional, default will always allow access.
                    // you could implement some sort of file verification feature or
                    // paywall content uploaded by creators.

                    return true
                },

                onFileAccess: async (req) => {
                    let fileName = req.params.id;
                    // you can make a view system or add a rate limit
                },

                onFinish: async (req) => {
                    // optional.
                    //Logger.info("Upload finished", req.user?.id);
                }
            }
        });

        // init here cauz we need io
        inbox = new dSyncInbox({
            io,
            app,
            express,
            dSyncSign: signer,
            dSyncSql: db,
            dSyncAuth: auther,
            isValidated: async (req, res) => {
                const {inboxId, timestamp, customId} = req?.params;
                const {id, token, sessionId, publicKey} = req.body;

                // if public key is banned
                if (publicKey) {
                    let publicKeyCheckResult = await checkAndUnbanPublicKey(publicKey);
                    if (publicKeyCheckResult?.result === true) return false;
                }

                if (serverconfig.servermembers[id]?.token === token && !sessionId) return true;

                if (sessionId) {
                    let sessionResult = dSyncAuth.verifySession(auther.authSessions, sessionId, publicKey);
                    return sessionResult?.valid ?? false;
                }

                return false;
            },
            getIdentifier: async (req, res) => {
                const {inboxId, timestamp, customId} = req?.params;
                let {id, token, sessionId, publicKey} = req.body;

                if (!id && !token && publicKey) {
                    let member = await getMemberAccountById(publicKey);
                    if (member) {
                        id = member.id;
                        token = member.token;
                    }
                }

                return id ?? null;
            },
            beforeReturn: async (req, res, inbox) => {
                if (Array.isArray(inbox) && inbox.length > 0) {
                    for (let item of inbox) {
                        let itemType = item?.type;

                        // chat mentions
                        if (itemType === "mention") {
                            let messageId = item?.data?.messageId;
                            if (!messageId || messageId?.length !== 12) continue;

                            item.data = await getMessageObjectById(messageId);
                        }
                    }
                }
            }
        })

        await inbox.init();
    } catch (e) {
        Logger.error("Error while trying to connect to database!")
        Logger.error(e)
        process.exit(1)
    }

    // Ability to enter "commands" into the terminal window
    if (isMainThread) {
        process.stdin.resume();
        process.stdin.setEncoding("utf8");

        process.stdin.on("data", function (text) {
            var data = text.trim();

            var args = data.split(" ");
            var command = args[0];

            handleTerminalCommands(command, args);
        });
    }


    await initIPSec();

    app.use(
        "/docs",
        express.static("docs", {
            etag: false,
            lastModified: false,
            maxAge: 0,
        })
    );

    // ensure every server has an administrator token and only log the useful values.
    const activeServerId = getActiveServerId();
    serverconfig.serverroles ??= {};
    serverconfig.serverroles["1111"] ??= {
        info: {
            id: "1111",
            name: "Administrator",
            deletable: 0,
            sortId: 3,
            displaySeperate: 1,
            hasRole: 1,
        },
        permissions: {administrator: 1},
        members: [],
        token: [],
    };
    const adminRole = serverconfig.serverroles["1111"];
    adminRole.token = Array.isArray(adminRole.token)
        ? adminRole.token.filter(Boolean)
        : [];
    if (adminRole.token.length === 0) {
        adminRole.token.push(generateId(64));
        serverconfig.serverinfo.setup = 1;
        await saveConfig(serverconfig);
    }

    for (const token of adminRole.token) {
        Logger.info(
            `server ${activeServerId} (${serverconfig.serverinfo.name}) admin token: ${Logger.sensitive(token)}`,
        );
    }

    //initPaymentSystem(app)

    syncDiscoveredHosts(true);
    await installWebLibs();

    try {
        await initPluginSystem();
        await initSocketHandlers()
    } catch (err) {
        console.error("Critical error loading socket handlers:", err);
    }
}

export async function initSetupWizard(bypass = false, startWorkers = false) {
    serverconfig.serverinfo.sql.enabled = true;

    let dctsDomain = serverconfig?.serverinfo?.app?.url?.dcts;
    let isDefaultDctsDomain = dctsDomain === "chat.example.com";

    let setupWizard = new SetupWizard({
        debug: debugmode,
        redirectUrl: isDefaultDctsDomain === true ? `http://localhost:${getWebPort()}` : `http://${dctsDomain}`,
        onCompleted: async () => {
            await finishSetup();
        }
    });

    await copySetupWizardCustoms();

    // sql setup
    let setupDbPass = serverconfig.serverinfo.sql.password || generateId(64);
    let setupDbUser = serverconfig.serverinfo.sql.username || `dcts_${generateId(10)}`;
    let setupDbName = serverconfig.serverinfo.sql.database || `dcts_${generateId(10)}`;

    // livekit config setup
    let setupLivekitKey = generateId(32);
    let setupLivekitSecret = generateId(64);

    let livekitConfigFilePath = path.join(__dirname, "livekit", "livekit.yaml");
    let livekitConfig = null;

    registerSetupPrerequisites();

    const sql = serverconfig.serverinfo.sql;
    const hasSqlConfig = !!(sql.host && sql.port && sql.username && sql.password && sql.database);
    const prerequisitesReady = bypass ? true : await checkPrerequisites();
    const needsSetup = serverconfig.serverinfo.setup === 0 || !hasSqlConfig || prerequisitesReady === false;

    // first time setup
    if (needsSetup && !skipSetup() && bypass === false) {
        serverconfig.serverinfo.sql.password = setupDbPass;
        serverconfig.serverinfo.sql.username = setupDbUser;
        serverconfig.serverinfo.sql.database = setupDbName;

        // manipulate the livekit yaml file
        if (fs.existsSync(livekitConfigFilePath)) {
            livekitConfig = JSONTools.parseYaml(fs.readFileSync(livekitConfigFilePath, "utf8"));
            // reset keys
            livekitConfig.keys = {};
            livekitConfig.keys[setupLivekitKey] = setupLivekitSecret;
            // then save it
            fs.writeFileSync(livekitConfigFilePath, JSONTools.toYaml(livekitConfig));
        }

        serverconfig.serverinfo.livekit.enabled = true;
        serverconfig.serverinfo.livekit.key = setupLivekitKey;
        serverconfig.serverinfo.livekit.secret = setupLivekitSecret;

        registerSetupSteps();
    } else {
        setupWizard.exitSetup();
        registerSetupPrerequisites();
        registerSetupSteps();
        await finishSetup();
    }

    function registerSetupPrerequisites() {

        // this is defined here so it can be toggled
        let caddyPrerequisite = {
            title: "Caddy",
            check: [
                ["caddy help", "Caddy"] // v1.x.x
            ],
            install: [
                "DEBIAN_FRONTEND=noninteractive apt-get install -y caddy"
            ],
            execute: [
                "caddy start --config /etc/caddy/Caddyfile >/dev/null 2>&1 </dev/null"
            ]
        };

        // remove caddy prerequisite if not needed
        if (skipCaddy()) caddyPrerequisite = {};

        setupWizard.addPrerequisites({
            "linux": [
                {
                    title: "Repository Update",
                    check: [
                        ["nuhuh", "non-existent"]
                    ],
                    install: [
                        "DEBIAN_FRONTEND=noninteractive apt-get update -y"
                    ],
                    execute: [],
                    canMiss: true
                },
                {
                    title: "Screen",
                    check: [
                        ["screen --version", "Screen version"]
                    ],
                    install: [
                        "DEBIAN_FRONTEND=noninteractive apt-get install -y screen"
                    ],
                    execute: []
                },
                caddyPrerequisite,
                {
                    title: "cURL",
                    check: [
                        ["curl --version", "curl "]
                    ],
                    install: [
                        "DEBIAN_FRONTEND=noninteractive apt install curl -y"
                    ],
                    execute: []
                },
                {
                    title: "wget",
                    check: [
                        ["wget --version", "GNU Wget"]
                    ],
                    install: [
                        "DEBIAN_FRONTEND=noninteractive apt install wget -y"
                    ],
                    execute: []
                },
                {
                    title: "LiveKit",
                    check: [
                        ["livekit-server --version", "livekit-server version"]
                    ],
                    install: [
                        "curl -sSL https://get.livekit.io | bash",
                    ],
                    execute: [
                        `screen -list | grep -q "dcts_livekit" || screen -dmS dcts_livekit livekit-server --config ${path.join(__dirname, "livekit", "livekit.yaml")}`
                    ]
                },
                {
                    title: "MariaDB",
                    check: [
                        [
                            `mariadb -N -e "SELECT CONCAT(schema_name, ':', user) FROM information_schema.schemata CROSS JOIN mysql.user WHERE schema_name='${setupDbName}' AND user='${setupDbUser}' LIMIT 1"`,
                            `${setupDbName}:${setupDbUser}`,
                        ]
                    ],
                    install: [
                        `DEBIAN_FRONTEND=noninteractive apt install mariadb-server mariadb-client -y`,
                        `service mariadb start`,
                        `mariadb -e "CREATE DATABASE IF NOT EXISTS ${setupDbName};"`,
                        `mariadb -e "CREATE USER IF NOT EXISTS '${setupDbUser}'@'localhost' IDENTIFIED BY '${setupDbPass}';"`,
                        `mariadb -e "GRANT ALL PRIVILEGES ON ${setupDbName}.* TO '${setupDbUser}'@'localhost'; FLUSH PRIVILEGES;"`
                    ],
                    execute: [
                        `service mariadb status >/dev/null 2>&1 || service mariadb start`
                    ],
                },
                {
                    title: "Rider",
                    check: [
                        ["rider hello", "Rider is available"]
                    ],
                    install: [
                        "curl -fsSL https://dist.dcts.community/api/package/rider-cli/install.sh | bash"
                    ],
                    execute: []
                }
            ],
            "windows": []
        })
    }

    function registerSetupSteps() {
        // add the setup steps here
        setupWizard.addStep({
            id: "welcome",
            title: "Welcome!",
            description: "Lets check on the requirements! You can continue once they're done!",
            fields: []
        })

        setupWizard.addStep({
            id: "sql",
            title: "Database",
            subtitle: "Connection Info",
            description: "Please add your sql database credentials",
            fields: [
                {
                    id: "host",
                    text: "Host",
                    placeholder: null,
                    type: "text",
                    value: serverconfig?.serverinfo?.sql?.host ?? null,
                    test: async (value) => {
                        return !!value?.trim() && typeof value === "string";
                    }
                },
                {
                    id: "username",
                    text: "Username",
                    placeholder: null,
                    type: "text",
                    value: serverconfig?.serverinfo?.sql?.username ?? null,
                    test: async (value) => {
                        return !!value?.trim() && typeof value === "string";
                    }
                },
                {
                    id: "password",
                    text: "Password",
                    type: "text",
                    placeholder: null,
                    isSensitive: true,
                    value: serverconfig?.serverinfo?.sql?.password ?? null,
                    test: async (value) => {
                        return !!value?.trim() && typeof value === "string";
                    }
                },
                {
                    id: "database",
                    text: "Database Name",
                    type: "text",
                    placeholder: null,
                    value: serverconfig?.serverinfo?.sql?.database ?? null,
                    test: async (value) => {
                        return !!value?.trim() && typeof value === "string";
                    }
                },
                {
                    id: "port",
                    text: "Port",
                    placeholder: null,
                    type: "number",
                    value: serverconfig?.serverinfo?.sql?.port ?? null,
                    test: async (value) => {
                        return !!value?.trim() && typeof value === "number";
                    }
                }
            ],
            test: async (data) => {
                let dbTest = await dSyncSql.testConnection({...data})
                Logger.debug(dbTest);

                if (dbTest === true) {
                    serverconfig.serverinfo.sql.host = data?.host;
                    serverconfig.serverinfo.sql.username = data?.username;
                    serverconfig.serverinfo.sql.password = data?.password;
                    serverconfig.serverinfo.sql.database = data?.database;
                    serverconfig.serverinfo.sql.port = data?.port;
                    await saveConfig(serverconfig);
                }

                return {
                    error: dbTest === false ? "Error connecting to database :/" : null
                };
            }
        })

        setupWizard.addStep({
            id: "livekit",
            title: "LiveKit VoIP",
            description: "Please add your livekit informations",
            fields: [
                {
                    id: "key",
                    text: "Key",
                    placeholder: null,
                    type: "text",
                    isSensitive: true,
                    value: serverconfig?.serverinfo?.livekit?.key ?? null,
                    test: async (value) => {
                        return !!value?.trim() && typeof value === "string";
                    }
                },
                {
                    id: "secret",
                    text: "Secret",
                    placeholder: null,
                    type: "text",
                    isSensitive: true,
                    value: serverconfig?.serverinfo?.livekit?.secret ?? null,
                    test: async (value) => {
                        return !!value?.trim() && typeof value === "string";
                    }
                },
                {
                    id: "url",
                    text: "Url",
                    placeholder: null,
                    type: "text",
                    value: serverconfig?.serverinfo?.livekit?.url ?? null,
                    test: async (value) => {
                        return !!value?.trim() && typeof value === "string";
                    }
                }
            ],
            test: async (data) => {
                let livekitResponse = await fetch(data.url, {
                    signal: AbortSignal.timeout(2500)
                });

                if (livekitResponse.status === 200) return {
                    error: null
                }

                return {
                    error: livekitResponse.status
                };
            },
        })

        // only show this stuff if the installer will handle caddy
        if (!skipCaddy()) {
            setupWizard.addStep({
                id: "caddy",
                title: "SSL/TLS Setup",
                description:
                    `
                        <style>
                            @keyframes rainbow{
                                100%,0%{
                                    color: rgb(255,0,0);
                                }
                                8%{
                                    color: rgb(255,127,0);
                                }
                                16%{
                                    color: rgb(255,255,0);
                                }
                                25%{
                                    color: rgb(127,255,0);
                                }
                                33%{
                                    color: rgb(0,255,0);
                                }
                                41%{
                                    color: rgb(0,255,127);
                                }
                                50%{
                                    color: rgb(0,255,255);
                                }
                                58%{
                                    color: rgb(0,127,255);
                                }
                                66%{
                                    color: rgb(0,0,255);
                                }
                                75%{
                                    color: rgb(127,0,255);
                                }
                                83%{
                                    color: rgb(255,0,255);
                                }
                                91%{
                                    color: rgb(255,0,127);
                                }
                            }
                            
                            details.rainbow summary {
                                animation: rainbow 8s linear;
                                animation-iteration-count: infinite;
                            }
                            details.rainbow {
                                color: gray;
                                padding: 0.5rem;
                                cursor: pointer;
                            }
                            
                            details .dns-content{
                                background-color: rgb(128 128 128 / 0.1);
                                border-radius: 1rem;
                                padding: 0.5rem;
                            }

                        </style>
                        Lets setup some certificates using caddy!<br>
                        <a href="https://docs.dcts.community/network/DNS%20Setup" target="_blank_">Make sure your domain is setup!</a><br><br>
                        
                        <details class="rainbow">
                            <summary>In need of a free domain?</summary>
                            
                            <div class="dns-content">
                                <ul>
                                    <li>Simply register an account <a href="https://dns.dcts.community" target="_blank_">here</a>.</li>
                                    <li>Login</li>
                                    <li>Click "API" on the top right corner</li>
                                    <li>Generate a key and enter it below</li>
                                </ul>
                                
                                <p>The Setup Wizard will automatically setup the dns records for you</p><br>
                                
                                 <div class="field">
                                    <label>API Key:</label>
                                    <input type="password" name="api_key" class="api_key" oninput="testDnsApiKey(this.value)">
                                </div><br>  
                                
                                 <div class="field">
                                    <input style="background-color: rgb(135 206 235 / 0.7); cursor: pointer" type="button" name="submit" value="Go!" onclick="testDnsApiKey(this)">
                                </div>                 
                            </div>                            
                        </details>
                    `,
                fields: [
                    {
                        id: "dcts_url",
                        text: "DCTS Domain",
                        placeholder: null,
                        type: "text",
                        value: serverconfig?.serverinfo?.app?.url?.dcts ?? null,
                        test: async (value) => {
                            return !!value?.trim() && typeof value === "string" && !value.includes("http");
                        }
                    },
                    {
                        id: "livekit_url",
                        text: "Livekit Domain",
                        placeholder: null,
                        type: "text",
                        value: serverconfig?.serverinfo?.livekit?.url ?? null,
                        test: async (value) => {
                            return !!value?.trim() && typeof value === "string" && !value.includes("http");
                        }
                    }
                ],
                test: async (data) => {
                    if (data?.dcts_url) serverconfig.serverinfo.app.url.dcts = data?.dcts_url;
                    if (data?.livekit_url) serverconfig.serverinfo.livekit.url = data?.livekit_url;
                },
            })
        }
    }

    async function finishSetup() {
        serverconfig.serverinfo.setup = 1
        await saveConfig(serverconfig);
        await executePrerequisites();

        if (!isPtero() && debugmode === false) console.clear();

        if (startWorkers) {
            await startDctssWorkers();
            return;
        }

        await initWebserver()
        await initDCTSServer();
    }

    async function executePrerequisites() {
        Logger.debug("Launching prerequisites...")
        await doForEachSetupPrerequisite(async (prerequisite) => {
            // if there are startup commands after install etc
            if (prerequisite?.execute) {
                for (const command of prerequisite.execute) {
                    try {
                        await setupWizard.runCommand(command)
                    } catch (err) {
                        Logger.error(err);
                    }
                }
            }
        })
    }

    async function checkPrerequisites() {
        Logger.debug("Checking prerequisites...")
        let result = await doForEachSetupPrerequisite(async (prerequisite) => {
            // if there are startup commands after install etc
            let hadErrors = false;
            if (prerequisite?.check) {
                for (const check of prerequisite.check) {
                    let command = check[0];
                    let runResult = await setupWizard.runCommand(command)

                    // wether or not something is an error
                    if (!runResult.success && (!prerequisite?.canFail && !prerequisite?.canMiss)) {
                        hadErrors = true;
                        Logger.debug(`Prerequisite "${prerequisite.title}" seemed to have failed with the following error:`)
                        Logger.debug(`Command: ${command}`)
                        Logger.debug(runResult?.error ?? runResult?.stdout + runResult?.stderr)
                    }
                }
            }

            return hadErrors;
        })

        let hadError = false;
        for (let res of result.values()) {
            if (res === true) hadError = true;
        }

        // invert it so it makes more sense to use.
        // false = there was a eror
        return !hadError;
    }


    async function doForEachSetupPrerequisite(callback) {
        if (!callback || typeof callback !== "function") throw new Error("Missing setup callback");
        let prerequisites = setupWizard.prerequisites?.[setupWizard.getOSName()];
        let prereqLength = Object.keys(prerequisites).length;

        let results = new Map();
        for (let i = 0; i < prereqLength; i++) { // prerequisite index
            const prerequisite = prerequisites[i];
            let result = await callback(prerequisite)
            results.set(i, result);
        }

        return results;
    }
}

export async function checkPow(socket) {
    if (powVerifiedUsers.includes(socket.id)) {
        socket.powValidated = true
        return
    }

    let difficulty = serverconfig.serverinfo.pow.difficulty
    let {challenge} = auther.createPowChallenge(difficulty)
    let {estimatedSeconds} = dSyncAuth.estimatePoWDuration(difficulty)
    let timeout = (estimatedSeconds * 2) + 600

    socket.emit("powChallenge", {challenge, difficulty})

    let pow = auther.waitForPow(challenge, difficulty, timeout)

    socket.on("verifyPow", (data, response) => {
        checkRateLimit(socket)
        let result = pow.verify(data.solution)
        response(result)
    })

    try {
        await pow
        powVerifiedUsers.push(socket.id)
        socket.emit("powAccepted")
    } catch (err) {
        sendMessageToUser(socket.id, {
            title: "PoW Timeout",
            message: "It took you too long to upgrade your identity...",
            buttons: {
                "0": {
                    text: "Ok",
                    events: "onclick='closeModal()'"
                }
            },
            type: "error",
            displayTime: 600000
        })
        socket.disconnect(true)
    }
}

function closeConfigFile() {
    if (isClosing) return;
    isClosing = true;

    if (fileHandle) {
        try {
            fs.closeSync(fileHandle);
            console.log("Config file closed.");
        } catch (error) {
            console.error("Error closing config file:", error);
        }
    }

    process.exit(0);
}

// Automatically close the file on process exit
process.on("exit", closeConfigFile);
process.on("SIGINT", closeConfigFile); // Handle Ctrl+C
process.on("SIGTERM", closeConfigFile); // Handle termination

export function isPtero() {
    return nodeArgs?.includes("--ptero")
}

export function skipSetup() {
    return nodeArgs?.includes("--skip-setup")
}

async function copySetupWizardCustoms() {
    let copyPath = path.join(path.resolve(), "assets", "setup-wizard");
    let destinationPath = path.join(path.resolve(), "node_modules", "@hackthedev", "setup-wizard", "public", "js", "custom");
    let files = fs.readdirSync(copyPath, {withFileTypes: true, recursive: true});
    await FrontendLibs.install("@hackthedev/prompts@latest", copyPath)

    if (!fs.existsSync(path.join(copyPath, "prompts"))) {
        await sleep(1000)
        copySetupWizardCustoms()
    }

    files = files.filter(file => file.name.endsWith(".js"))
    if (files?.length === 0) return;

    for (let file of files) {
        let filePath = path.join(file.path ?? file.parentPath, file.name)
        fs.copyFileSync(filePath, path.join(destinationPath, file.name));
    }
}

if (!isMainThread) {
    parentPort.on("message", async message => {
        if (message?.type !== "reload-runtime-config") return;

        try {
            const freshConfig = await getServerRuntimeConfig(
                getActiveServerId(),
                serverconfig,
            );
            replaceServerConfig(freshConfig);
            await loadMembersFromDB();
            io?.emit("updateMemberList");
            parentPort.postMessage({
                type: "runtime-config-reloaded",
                requestId: message.requestId,
                serverId: getActiveServerId(),
            });
        } catch (error) {
            Logger.error(`Could not reload runtime config for server ${getActiveServerId()}`);
            Logger.error(error);
            parentPort.postMessage({
                type: "runtime-config-reload-failed",
                requestId: message.requestId,
                serverId: getActiveServerId(),
                error: error?.message ?? String(error),
            });
        }
    });

    setImmediate(async () => {
        try {
            await initWebserver();
            await initDCTSServer();
            parentPort?.postMessage({type: "worker-ready", serverId: getActiveServerId()});
        } catch (err) {
            Logger.error(err);
            process.exit(1);
        }
    });
} else if (import.meta.main) {
    setImmediate(async () => {
        try {
            await initSetupWizard(!!skipSetup(), true);
        } catch (err) {
            Logger.error(err);
            process.exit(1);
        }
    });
}
