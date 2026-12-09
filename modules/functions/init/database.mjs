// create sql pool
import {queryDatabase} from "../mysql/mysql.mjs";
import {setLongInterval, toSeconds} from "../main.mjs";
import Logger from "../logger.mjs";
import {saveConfig, serverconfig} from "./config.mjs";
import dSyncSql from "@hackthedev/dsync-sql"
import mysql from "mysql2/promise";

export let db = null;
const DATABASE_CONNECT_TIMEOUT = 10_000;

class DctsSql extends dSyncSql {
    async _ensureDatabase() {
        const {host, port, user, password, database} = this.pool_config;
        const connection = await mysql.createConnection({
            host,
            port,
            user,
            password,
            connectTimeout: 5_000,
        });

        try {
            await connection.execute(
                `CREATE DATABASE IF NOT EXISTS \`${database}\` CHARACTER SET utf8mb4 COLLATE utf8mb4_general_ci`,
            );
            Logger.debug(`database "${database}" ready`);
        } catch (error) {
            Logger.error(`could not prepare database "${database}"`);
            Logger.error(error);
            throw error;
        } finally {
            await connection.end();
        }
    }
}

async function waitForDatabaseServer(config, timeout = DATABASE_CONNECT_TIMEOUT) {
    const startedAt = Date.now();
    let lastError = null;
    const address = `${config.host}:${config.port}`;

    while (Date.now() - startedAt < timeout) {
        let connection = null;
        try {
            connection = await mysql.createConnection({
                host: config.host,
                port: config.port,
                user: config.username,
                password: config.password,
                connectTimeout: Math.min(5_000, timeout),
            });
            await connection.ping();
            Logger.debug(`database server "${address}" connected`);
            return;
        } catch (error) {
            lastError = error;
            Logger.debug(`database server "${address}" not ready, retrying`);
        } finally {
            await connection?.end().catch(() => {});
        }

        await new Promise(resolve => setTimeout(resolve, 1_000));
    }

    const message = `could not connect to database server "${address}" after ${timeout / 1_000} seconds`;
    Logger.error(message);
    if (lastError) Logger.error(lastError);
    throw new Error(message);
}

async function waitForDatabaseConnection(database, timeout = DATABASE_CONNECT_TIMEOUT) {
    const startedAt = Date.now();
    let lastError = null;

    while (Date.now() - startedAt < timeout) {
        let connection = null;
        try {
            connection = await database.pool.getConnection();
            await connection.ping();
            Logger.debug(`database "${database.connection_info.database}" connected`);
            return;
        } catch (error) {
            lastError = error;
            Logger.debug(`database connection not ready, retrying`);
        } finally {
            connection?.release();
        }

        await new Promise(resolve => setTimeout(resolve, 1_000));
    }

    const message = `could not connect to database "${database.connection_info.database}" after ${timeout / 1_000} seconds`;
    Logger.error(message);
    if (lastError) Logger.error(lastError);
    throw new Error(message);
}

const SERVER_SCOPED_INDEX_MIGRATIONS = [
    {
        table: "dm_rooms",
        drop: ["roomId"],
        add: [
            "UNIQUE KEY unique_server_dm_room (serverId, roomId)",
            "KEY idx_dm_rooms_server (serverId)",
        ],
    },
    {
        table: "dm_reads",
        drop: ["unique_member_target"],
        add: [
            "UNIQUE KEY unique_server_member_target (serverId, memberId, targetId)",
            "KEY idx_dm_reads_server_member (serverId, memberId)",
        ],
    },
    {
        table: "dm_room_participants",
        drop: ["unique_room_member"],
        add: [
            "UNIQUE KEY unique_server_room_member (serverId, roomId, memberId)",
            "KEY idx_dm_participants_member (serverId, memberId)",
            "KEY idx_dm_participants_room (serverId, roomId)",
        ],
    },
    {
        table: "dms",
        drop: ["messageId"],
        add: [
            "UNIQUE KEY unique_server_dm_message (serverId, messageId)",
            "KEY idx_dms_server_room (serverId, roomId, createdAt)",
        ],
    },
    {
        table: "messages",
        drop: ["messageId"],
        add: [
            "UNIQUE KEY unique_server_message (serverId, messageId)",
            "KEY idx_messages_server_room (serverId, room, createdAt)",
            "KEY idx_messages_server_author (serverId, authorId, createdAt)",
        ],
    },
    {
        table: "message_reactions",
        drop: ["cid"],
        add: [
            "UNIQUE KEY unique_server_reaction (serverId, cid)",
            "KEY idx_reactions_server_message (serverId, messageId)",
        ],
    },
    {
        table: "message_logs",
        add: [
            "KEY idx_message_logs_server_message (serverId, messageId)",
        ],
    },
    {
        table: "reports",
        add: [
            "KEY idx_reports_server_status (serverId, reportStatus)",
        ],
    },
    {
        table: "auditlog",
        add: [
            "KEY idx_auditlog_server_time (serverId, datetime)",
        ],
    },
    {
        table: "bans",
        drop: ["memberId", "publicKey"],
        add: [
            "UNIQUE KEY unique_server_ban_member (serverId, memberId)",
            "KEY idx_bans_server (serverId)",
        ],
    },
    {
        table: "mutes",
        drop: ["identifier"],
        add: [
            "UNIQUE KEY unique_server_mute (serverId, identifier(191))",
            "KEY idx_mutes_server (serverId)",
        ],
    },
    {
        table: "role_permissions",
        drop: ["uq_role_permission"],
        add: [
            "UNIQUE KEY unique_server_role_permission (roleId, serverId, permission_name)",
            "KEY idx_role_permissions_server (serverId, roleId)",
        ],
    },
];

async function indexExists(table, index) {
    const rows = await db.queryDatabase(
        `SELECT 1
         FROM information_schema.statistics
         WHERE table_schema = DATABASE()
           AND table_name = ?
           AND index_name = ?
         LIMIT 1`,
        [table, index],
    );
    return rows.length > 0;
}

async function columnExists(table, column) {
    const rows = await db.queryDatabase(
        `SELECT 1
         FROM information_schema.columns
         WHERE table_schema = DATABASE()
           AND table_name = ?
           AND column_name = ?
         LIMIT 1`,
        [table, column],
    );
    return rows.length > 0;
}

function indexName(indexDefinition) {
    const match = indexDefinition.match(/^[A-Z ]*KEY\s+([^\s(]+)/);
    return match?.[1] ?? null;
}

async function migrateServerScopedIndexes() {
    await db.queryDatabase(`
        UPDATE role_permissions rp
        INNER JOIN roles r ON r.id = rp.roleId
        SET rp.serverId = r.serverId
        WHERE rp.serverId = '0'
          AND r.serverId <> '0'
    `);

    for (const migration of SERVER_SCOPED_INDEX_MIGRATIONS) {
        for (const definition of migration.add ?? []) {
            const name = indexName(definition);
            if (!name || await indexExists(migration.table, name)) continue;
            try {
                await db.queryDatabase(
                    `ALTER TABLE ${mysql.escapeId(migration.table)} ADD ${definition}`,
                );
            } catch (error) {
                Logger.warn(`Could not add index ${name} to ${migration.table}`);
                Logger.warn(error);
            }
        }

        for (const index of migration.drop ?? []) {
            if (!await indexExists(migration.table, index)) continue;
            await db.queryDatabase(
                `ALTER TABLE ${mysql.escapeId(migration.table)} DROP INDEX ${mysql.escapeId(index)}`,
            );
        }
    }
}

async function removeLegacyServerDatabaseColumn() {
    if (!await columnExists("servers", "databaseName")) return;

    const rows = await db.queryDatabase(
        "SELECT id, databaseName FROM servers WHERE databaseName <> ?",
        [serverconfig.serverinfo.sql.database],
    );
    if (rows.length > 0) {
        Logger.warn("Removing per-server database settings; all servers will use the shared DCTS database.");
    }

    await db.queryDatabase(
        `ALTER TABLE ${mysql.escapeId("servers")} DROP COLUMN ${mysql.escapeId("databaseName")}`,
    );
}

export function processDbEnvData() {
    // accept env vars and if present save them in the config
    let dbHost = process.env.DATABASE_HOST || process.env.DB_HOST;
    let dbUser = process.env.DATABASE_USER || process.env.DB_USER;
    let dbPass = process.env.DATABASE_PASSWORD || process.env.DB_PASS;
    let dbName = process.env.DATABASE_NAME || process.env.DB_NAME;

    if (dbHost) serverconfig.serverinfo.sql.host = dbHost;
    if (dbUser) serverconfig.serverinfo.sql.username = dbUser;
    if (dbPass) serverconfig.serverinfo.sql.password = dbPass;
    if (dbName) serverconfig.serverinfo.sql.database = dbName;

    // do not await this, else its gonna take a while
    saveConfig(serverconfig);
}

export async function runDbTask(task) {
    if (task.enabled !== true) return;

    try {
        Logger.log("DB TASK", `[${task.name}] starting...`, Logger.colors.fgCyan);
        await queryDatabase(task?.query);
        Logger.log("DB TASK", `[${task.name}] done.`, Logger.colors.fgGreen);
    } catch (err) {
        Logger.log("DB TASK", `[${task.name}] error:`, Logger.colors.fgRed);
        Logger.log("DB TASK", err, Logger.colors.fgRed);
    }
}

export function scheduleDbTasks(tasks) {
    for (const task of tasks) {
        const ms = task.interval * 1000; // second to ms
        setLongInterval(() => runDbTask(task), ms);
    }
}

export async function waitForTable(table, interval = 1000) {
    while (true) {
        const result = await queryDatabase(
            `SELECT TABLE_NAME
             FROM information_schema.tables
             WHERE table_schema = DATABASE()
               AND table_name = ?`,
            [table]
        );

        if (result?.length) {
            return;
        }

        Logger.info(`${table} does not exist yet, retrying...`);
        await new Promise(resolve => setTimeout(resolve, interval));
    }
}

export async function setupDbConnection() {
    // init database connection
    await waitForDatabaseServer(serverconfig.serverinfo.sql);

    db = new DctsSql({
        host: serverconfig.serverinfo.sql.host,
        port: serverconfig.serverinfo.sql.port,
        user: serverconfig.serverinfo.sql.username,
        password: serverconfig.serverinfo.sql.password,
        database: serverconfig.serverinfo.sql.database,
        waitForConnections: true,
        connectionLimit: serverconfig.serverinfo.sql.connectionLimit,
        queueLimit: 0,
    });

    await db.ready;

    await waitForDatabaseConnection(db);

    // Create a connection pool if sql is enabled
    // SQL Database Structure needed
    // it will create everything if missing (except database)
    // +1 convenience
    const tables = [
        {
            name: "dm_rooms",
            columns: [
                {name: "id", type: "int(20) NOT NULL PRIMARY KEY AUTO_INCREMENT"},
                {name: "serverId", type: "varchar(100) NOT NULL DEFAULT '0'"},
                {name: "roomId", type: "varchar(200) NOT NULL"},
                {name: "title", type: "varchar(204) NOT NULL DEFAULT 'New Chat'"},
                {name: "creatorId", type: "varchar(20) NOT NULL"},
                {name: "createdAt", type: "bigint NOT NULL DEFAULT (UNIX_TIMESTAMP() * 1000)"},
            ],
            keys: [
                {name: "UNIQUE KEY", type: "unique_server_dm_room (serverId, roomId)"},
                {name: "KEY", type: "idx_dm_rooms_server (serverId)"},
            ],
        },
        {
            name: "dm_reads",
            columns: [
                {name: "id", type: "int(20) NOT NULL PRIMARY KEY AUTO_INCREMENT"},
                {name: "serverId", type: "varchar(100) NOT NULL DEFAULT '0'"},
                {name: "memberId", type: "varchar(204) NOT NULL"},
                {name: "targetId", type: "varchar(100) NOT NULL"}, // roomId oder channelId
                {name: "lastReadAt", type: "bigint NOT NULL DEFAULT 0"},
            ],
            keys: [
                {name: "UNIQUE KEY", type: "unique_server_member_target (serverId, memberId, targetId)"},
                {name: "KEY", type: "idx_dm_reads_server_member (serverId, memberId)"},
            ]
        },
        {
            name: "dm_room_participants",
            columns: [
                {name: "id", type: "int(20) NOT NULL PRIMARY KEY AUTO_INCREMENT"},
                {name: "serverId", type: "varchar(100) NOT NULL DEFAULT '0'"},
                {name: "roomId", type: "varchar(200) NOT NULL"},
                {name: "memberId", type: "varchar(204) NOT NULL"},
                {name: "createdAt", type: "bigint NOT NULL DEFAULT (UNIX_TIMESTAMP() * 1000)"},
            ],
            keys: [
                {name: "UNIQUE KEY", type: "unique_server_room_member (serverId, roomId, memberId)"},
                {name: "KEY", type: "idx_dm_participants_member (serverId, memberId)"},
                {name: "KEY", type: "idx_dm_participants_room (serverId, roomId)"},
            ]
        },
        {
            name: "dms",
            columns: [
                {name: "id", type: "int(11) NOT NULL PRIMARY KEY AUTO_INCREMENT"},
                {name: "serverId", type: "varchar(100) NOT NULL DEFAULT '0'"},
                {name: "authorId", type: "varchar(100) NOT NULL"},
                {name: "roomId", type: "varchar(200) NOT NULL"},
                {name: "messageId", type: "varchar(100) NOT NULL"},
                {name: "message", type: "longtext NOT NULL"},
                {name: "createdAt", type: "bigint NOT NULL DEFAULT (UNIX_TIMESTAMP() * 1000)"},
                {name: "editedAt", type: "bigint NULL"},
            ],
            keys: [
                {name: "UNIQUE KEY", type: "unique_server_dm_message (serverId, messageId)"},
                {name: "KEY", type: "idx_dms_server_room (serverId, roomId, createdAt)"},
            ],
        },
        {
            name: "messages",
            columns: [
                {name: "id", type: "int NOT NULL PRIMARY KEY AUTO_INCREMENT"},
                {name: "serverId", type: "varchar(100) NOT NULL DEFAULT '0'"},
                {name: "authorId", type: "varchar(100) NOT NULL"},
                {name: "messageId", type: "varchar(100) NOT NULL"},
                {name: "room", type: "varchar(200) NOT NULL"},
                {name: "message", type: "longtext NOT NULL"},
                {
                    name: "createdAt",
                    type: "bigint NOT NULL DEFAULT (UNIX_TIMESTAMP() * 1000)",
                },
                {
                    name: "editedAt",
                    type: "bigint DEFAULT NULL",
                },
            ],
            keys: [
                {name: "UNIQUE KEY", type: "unique_server_message (serverId, messageId)"},
                {name: "KEY", type: "idx_messages_server_room (serverId, room, createdAt)"},
                {name: "KEY", type: "idx_messages_server_author (serverId, authorId, createdAt)"},
            ],
        },
        {
            name: "message_reactions",
            columns: [
                {name: "reactionId", type: "int(100) NOT NULL PRIMARY KEY AUTO_INCREMENT"},
                {name: "serverId", type: "varchar(100) NOT NULL DEFAULT '0'"},
                {name: "cid", type: "varchar(500) NOT NULL"},
                {name: "messageId", type: "varchar(100) NOT NULL"},
                {name: "emojiHash", type: "longtext NOT NULL"},
                {name: "memberId", type: "varchar(100) NOT NULL"},
                {name: "react_timestamp", type: "bigint NOT NULL DEFAULT (UNIX_TIMESTAMP() * 1000)"}
            ],
            keys: [
                {name: "UNIQUE KEY", type: "unique_server_reaction (serverId, cid)"},
                {name: "KEY", type: "idx_reactions_server_message (serverId, messageId)"},
            ],
        },
        {
            name: "ip_cache",
            columns: [
                {name: "ip", type: "varchar(100) NOT NULL UNIQUE KEY"},
                {name: "data", type: "longtext NOT NULL"},
                {name: "last_sync", type: "bigint NOT NULL DEFAULT (UNIX_TIMESTAMP() * 1000)"}
            ]
        },
        {
            name: "cache",
            columns: [
                {name: "rowId", type: "int(12) NOT NULL AUTO_INCREMENT PRIMARY KEY"},
                {name: "identifier", type: "varchar(255) NOT NULL UNIQUE KEY"},
                {name: "type", type: "varchar(255) NOT NULL"},
                {name: "data", type: "longtext NOT NULL"},
                {name: "last_update", type: "bigint NOT NULL DEFAULT (UNIX_TIMESTAMP() * 1000)"},
                {name: "created", type: "bigint NOT NULL DEFAULT (UNIX_TIMESTAMP() * 1000)"}
            ]
        },
        {
            name: "migrations",
            columns: [
                {name: "migration_name", type: "varchar(100) NOT NULL"},
                {name: "done", type: "int(10) NOT NULL DEFAULT 0"},
            ],
            keys: [{name: "UNIQUE KEY", type: "migration_name (migration_name)"}],
        },
        {
            name: "message_logs",
            columns: [
                {name: "id", type: "int(100) NOT NULL PRIMARY KEY UNIQUE KEY AUTO_INCREMENT"},
                {name: "serverId", type: "varchar(100) NOT NULL DEFAULT '0'"},
                {name: "authorId", type: "varchar(100) NOT NULL"},
                {name: "messageId", type: "varchar(100) NOT NULL"},
                {name: "room", type: "text NOT NULL"},
                {name: "message", type: "longtext NOT NULL"},
            ],
            keys: [
                {name: "KEY", type: "idx_message_logs_server_message (serverId, messageId)"},
            ],
        },
        {
            name: "url_cache",
            columns: [
                {name: "id", type: "int(11) NOT NULL PRIMARY KEY UNIQUE KEY AUTO_INCREMENT"},
                {name: "url", type: "longtext NOT NULL UNIQUE KEY"},
                {name: "media_type", type: "text NOT NULL"},
            ]
        },
        {
            name: "reports",
            columns: [
                {name: "id", type: "int(11) NOT NULL PRIMARY KEY AUTO_INCREMENT"},
                {name: "serverId", type: "varchar(100) NOT NULL DEFAULT '0'"},
                {name: "reportCreator", type: "longtext NOT NULL"},
                {name: "reportedUser", type: "longtext NOT NULL"},
                {name: "reportType", type: "text NOT NULL"},
                {name: "reportData", type: "longtext NULL"},
                {name: "reportNotes", type: "longtext NULL"},
                {name: "reportStatus", type: "varchar(100) NOT NULL DEFAULT 'pending'"},
            ],
            keys: [
                {name: "KEY", type: "idx_reports_server_status (serverId, reportStatus)"},
            ],
        },
        {
            name: "auditlog",
            columns: [
                {name: "serverId", type: "varchar(100) NOT NULL DEFAULT '0'"},
                {name: "text", type: "longtext NOT NULL"},
                {name: "datetime", type: "datetime NOT NULL DEFAULT CURRENT_TIMESTAMP"},
            ],
            keys: [
                {name: "KEY", type: "idx_auditlog_server_time (serverId, datetime)"},
            ],
        },
        {
            name: "members",
            columns: [
                {name: "rowId", type: "int(11) NOT NULL PRIMARY KEY AUTO_INCREMENT"},
                {name: "id", type: "varchar(100) NOT NULL UNIQUE"},
                {name: "token", type: "varchar(255)"},
                {name: "onboarding", type: "BOOLEAN DEFAULT FALSE"},
                {name: "loginName", type: "varchar(100)"},
                {name: "name", type: "varchar(100) NOT NULL DEFAULT 'User'"},
                {name: "country_code", type: "varchar(50) DEFAULT NULL"},
                {name: "status", type: "text DEFAULT ''"},
                {name: "aboutme", type: "text DEFAULT ''"},
                {name: "icon", type: "longtext DEFAULT ''"},
                {name: "banner", type: "longtext DEFAULT ''"},
                {name: "card", type: "longtext DEFAULT ''"},
                {name: "joined", type: "bigint NOT NULL DEFAULT (UNIX_TIMESTAMP() * 1000)"},
                {name: "isOnline", type: "BOOLEAN DEFAULT FALSE"},
                {name: "lastOnline", type: "bigint DEFAULT 0"},
                {name: "isBanned", type: "BOOLEAN DEFAULT FALSE"},
                {name: "isMuted", type: "BOOLEAN DEFAULT FALSE"},
                {name: "password", type: "text DEFAULT NULL"},
                {name: "publicKey", type: "text DEFAULT ''"},
                {name: "type", type: "varchar(500) DEFAULT NULL"},
                {name: "isVerifiedKey", type: "BOOLEAN DEFAULT FALSE"},
                {name: "pow", type: "text DEFAULT ''"},
            ]
        },
        {
            name: "bans",
            columns: [
                {name: "rowId", type: "int(11) NOT NULL PRIMARY KEY AUTO_INCREMENT"},
                {name: "serverId", type: "varchar(100) NOT NULL DEFAULT '0'"},
                {name: "memberId", type: "varchar(100) NOT NULL"},
                {name: "publicKey", type: "text NULL"},
                {name: "issuerId", type: "varchar(100) NOT NULL"},
                {name: "ip", type: "varchar(100) DEFAULT NULL"},
                {name: "reason", type: "varchar(500) DEFAULT NULL"},
                {name: "created", type: "bigint NOT NULL DEFAULT (UNIX_TIMESTAMP() * 1000)"},
                {name: "until", type: "bigint NOT NULL DEFAULT (UNIX_TIMESTAMP() * 1000)"},
            ],
            keys: [
                {name: "UNIQUE KEY", type: "unique_server_ban_member (serverId, memberId)"},
                {name: "KEY", type: "idx_bans_server (serverId)"},
            ],
        },
        {
            name: "mutes",
            columns: [
                {name: "rowId", type: "int(11) NOT NULL PRIMARY KEY AUTO_INCREMENT"},
                {name: "serverId", type: "varchar(100) NOT NULL DEFAULT '0'"},
                {name: "identifier", type: "text NOT NULL"},
                {name: "issuerId", type: "varchar(100) NOT NULL"},
                {name: "reason", type: "varchar(500) DEFAULT NULL"},
                {name: "created", type: "bigint NOT NULL DEFAULT (UNIX_TIMESTAMP() * 1000)"},
                {name: "until", type: "bigint NOT NULL DEFAULT (UNIX_TIMESTAMP() * 1000)"},
            ],
            keys: [
                {name: "UNIQUE KEY", type: "unique_server_mute (serverId, identifier(191))"},
                {name: "KEY", type: "idx_mutes_server (serverId)"},
            ],
        },
        {
            name: "servers",
            columns: [
                {name: "rowId", type: "int(11) NOT NULL PRIMARY KEY AUTO_INCREMENT"},
                {name: "id", type: "varchar(100) NOT NULL UNIQUE"},
                //
                {name: "name", type: "text NOT NULL DEFAULT 'DCTS Server'"},
                {name: "description", type: "text DEFAULT NULL"},
                {name: "setup", type: "int NOT NULL DEFAULT 0"},
                {name: "banner_url", type: `varchar(500) DEFAULT NULL`},
                {name: "icon", type: `varchar(500) DEFAULT NULL`},
                {name: "about", type: `text DEFAULT NULL`},
                {name: "homeTitle", type: `varchar(500) DEFAULT NULL`},
                {name: "homeSubtitle", type: `varchar(500) DEFAULT NULL`},
                {name: "port", type: "int NOT NULL"},
                {name: "webPort", type: "int NOT NULL DEFAULT 2052"},
                {name: "url", type: `varchar(500) NOT NULL DEFAULT 'localhost'`},
                {name: "maxUploadStorageMb", type: "int NOT NULL DEFAULT 1024"},
                {name: "messengerDefaultFileUploadLimitMB", type: "int NOT NULL DEFAULT 10"},
                {name: "maxDmParticipants", type: "int NOT NULL DEFAULT 10"},
                {name: "slots", type: "int NOT NULL DEFAULT 100"},
                {name: "reserved", type: "int NOT NULL DEFAULT 4"},
                {
                    name: "slotsIpWhitelist",
                    type: `JSON NOT NULL DEFAULT '${JSON.stringify(["::1", "::ffff:127.0.0.1"])}'`
                },
                {name: "pow_difficulty", type: "int NOT NULL DEFAULT 4"},
                {name: "registration_enabled", type: "int NOT NULL DEFAULT 1"},
                {name: "maxLoginAttempts", type: "int NOT NULL DEFAULT 5"},
                {name: "defaultChannel", type: "varchar(500) NOT NULL DEFAULT 0"},
                {name: "countryCode", type: "varchar(3) DEFAULT NULL"},
                {name: "messageLoadLimit", type: "int NOT NULL DEFAULT 50"},
                {name: "reportsEnabled", type: "int NOT NULL DEFAULT 1"},
                //
                {
                    name: "uploadFileTypes",
                    type: `JSON NOT NULL DEFAULT '${JSON.stringify({
                        "allowed": [
                            "image/png",
                            "image/jpeg",
                            "application/pdf",
                            "application/json",
                            "text/plain",
                            "text/markdown",
                            "image/png",
                            "image/jpeg",
                            "image/gif",
                            "image/webp",
                            "audio/mpeg",
                            "video/mp4",
                            "audio/vnd.wave"
                        ],
                        "fallback": {
                            ".json": "application/json",
                            ".md": "text/markdown",
                            ".txt": "text/plain"
                        }
                    })}'`
                },
                {name: "useCloudflareImageCDN", type: `int NOT NULL DEFAULT 0`},
                {name: "cfAccountId", type: `varchar(500) DEFAULT NULL`},
                {name: "cfAccountToken", type: `varchar(500) DEFAULT NULL`},
                {name: "cfHash", type: `varchar(500) DEFAULT NULL`},
                // left for legacy, will be reworked to be fully dynamic
                {name: "rateLimit", type: "int NOT NULL DEFAULT '512'"},
                {name: "dropInterval", type: "int NOT NULL DEFAULT '5'"},
                //
                {name: "defaultTheme", type: `varchar(500) NOT NULL DEFAULT 'default'`},
                {name: "showMemberCountryCodes", type: `int NOT NULL DEFAULT 1`},
                {name: "inactiveMemberIgnoreTimeout", type: `varchar(255) NOT NULL DEFAULT '30 days'`},
                {name: "welcomeMessageEnabled", type: `int NOT NULL DEFAULT 1`},
                {name: "welcomeMessageText", type: `text NULL DEFAULT NULL`},
            ]
        },
        {
            name: "server_settings_moderation_ip",
            columns: [
                {name: "rowId", type: "int(11) NOT NULL PRIMARY KEY AUTO_INCREMENT"},
                {name: "id", type: "varchar(100) NOT NULL UNIQUE"},
                {name: "serverId", type: "varchar(100) NOT NULL"},
                //
                {
                    name: "urlWhitelist",
                    type: `JSON NOT NULL DEFAULT '${JSON.stringify([
                        "/^/discover(/.*)?$/",
                        "/^/uploads(/.*)?$/",
                        "/^/emojis(/.*)?$/"
                    ])}'`
                },
                {name: "companyDomainWhitelist", type: `JSON NOT NULL DEFAULT '${JSON.stringify([])}'`},
                {name: "blacklist", type: `JSON NOT NULL DEFAULT '${JSON.stringify([])}'`},
                {name: "whitelist", type: `JSON NOT NULL DEFAULT '${JSON.stringify([])}'`},
                {name: "blockedCountryCodes", type: `JSON NOT NULL DEFAULT '${JSON.stringify([])}'`},
                {name: "blockDataCenter", type: `int NOT NULL DEFAULT 1`},
                {name: "blockSatelite", type: `int NOT NULL DEFAULT 1`},
                {name: "blockCrawler", type: `int NOT NULL DEFAULT 1`},
                {name: "blockBogon", type: `int NOT NULL DEFAULT 1`},
                {name: "blockProxy", type: `int NOT NULL DEFAULT 1`},
                {name: "blockVPN", type: `int NOT NULL DEFAULT 1`},
                {name: "blockTor", type: `int NOT NULL DEFAULT 1`},
                {name: "blockAbuser", type: `int NOT NULL DEFAULT 1`},
            ]
        },
        {
            name: "server_settings_moderation_ratelimit",
            columns: [
                {name: "rowId", type: "int(11) NOT NULL PRIMARY KEY AUTO_INCREMENT"},
                {name: "id", type: "varchar(100) NOT NULL UNIQUE"},
                {name: "serverId", type: "varchar(100) NOT NULL"},
                //
                {name: "user_slowmode", type: `int NOT NULL DEFAULT 0`},
                {name: "user_slowmode_duration", type: `varchar(200) NOT NULL DEFAULT '2 minutes'`},
                {name: "record_history", type: `varchar(200) NOT NULL DEFAULT '14 days'`},
                {name: "ratelimit", type: `int NOT NULL DEFAULT 0`},
            ]
        },
        {
            name: "server_settings_moderation_bans",
            columns: [
                {name: "rowId", type: "int(11) NOT NULL PRIMARY KEY AUTO_INCREMENT"},
                {name: "id", type: "varchar(100) NOT NULL UNIQUE"},
                {name: "serverId", type: "varchar(100) NOT NULL"},
                //
                {name: "allowXSSTesting", type: `int NOT NULL DEFAULT 0`},
                {name: "displayName", type: `varchar(500) NOT NULL DEFAULT 'BANNED'`},
                {
                    name: "displayMessageNotice",
                    type: `varchar(500) NOT NULL DEFAULT '<span class=\\"content-hidden\\">[ Content hidden ]</span>'`
                },
                {name: "ipBanDuration", type: `varchar(200) NOT NULL DEFAULT '10 minutes'`},
                {name: "memberListHideBanned", type: `int NOT NULL DEFAULT 1`},
            ]
        },
        {
            name: "server_settings_contact",
            columns: [
                {name: "rowId", type: "int(11) NOT NULL PRIMARY KEY AUTO_INCREMENT"},
                {name: "id", type: "varchar(100) NOT NULL UNIQUE"},
                {name: "serverId", type: "varchar(100) NOT NULL"},
                //
                {name: "email", type: `varchar(500) DEFAULT NULL`},
                {name: "website", type: `varchar(500) DEFAULT NULL`},
                {name: "reddit", type: `varchar(500) DEFAULT NULL`},
                {name: "discord", type: `varchar(500) DEFAULT NULL`},
                {name: "github", type: `varchar(500) DEFAULT NULL`},
                {name: "signal", type: `varchar(500) DEFAULT NULL`},
                {
                    name: "owner",
                    type: `JSON NOT NULL DEFAULT '${JSON.stringify({name: ""})}'`
                },
            ]
        },
        {
            name: "server_settings_discovery",
            columns: [
                {name: "rowId", type: "int(11) NOT NULL PRIMARY KEY AUTO_INCREMENT"},
                {name: "id", type: "varchar(100) NOT NULL UNIQUE"},
                {name: "serverId", type: "varchar(100) NOT NULL"},
                //
                {name: "enabled", type: `int NOT NULL DEFAULT 1`},
                {name: "networkSyncing", type: `int NOT NULL DEFAULT 1`},
                {name: "defaultStatus", type: `varchar(255) NOT NULL DEFAULT 'verified'`},
                {name: "hosts", type: `JSON NOT NULL DEFAULT '${JSON.stringify([])}'`},
            ]
        },
        {
            name: "server_registration_codes",
            columns: [
                {name: "rowId", type: "int(11) NOT NULL PRIMARY KEY AUTO_INCREMENT"},
                {name: "id", type: "varchar(100) NOT NULL UNIQUE"},
                {name: "serverId", type: "varchar(100) NOT NULL"},
                //
                {name: "code", type: `varchar(500) NOT NULL`},
                {name: "expires", type: `bigint NOT NULL DEFAULT -1`},
                {name: "max_uses", type: `int NOT NULL DEFAULT -1`},
                {name: "createdBy", type: `varchar(100) DEFAULT NULL`},
            ]
        },
        {
            name: "roles",
            columns: [
                {name: "rowId", type: "int(11) NOT NULL PRIMARY KEY AUTO_INCREMENT"},
                {name: "id", type: "varchar(100) NOT NULL UNIQUE"},
                {name: "serverId", type: "varchar(100) NOT NULL"},
                //
                {name: "name", type: "varchar(255) NOT NULL"},
                {name: "color", type: "varchar(100) DEFAULT 'white'"},
                {name: "background", type: "varchar(100) DEFAULT NULL"},
                {name: "backgroundClip", type: "varchar(255) DEFAULT NULL"},
                {name: "icon", type: "longtext DEFAULT NULL"},
                {name: "deletable", type: "int DEFAULT 1"},
                {name: "sortId", type: "int DEFAULT 9999"},
                {name: "displaySeperate", type: "int DEFAULT 0"},
                {name: "hasRole", type: "int DEFAULT 0"},
                {name: "type", type: "varchar(100) DEFAULT NULL"},
                {name: "guildId", type: "varchar(100) DEFAULT NULL"},
                {name: "discordManaged", type: "int DEFAULT 0"},
            ]
        },
        {
            name: "role_permissions",
            columns: [
                {name: "rowId", type: "int(11) NOT NULL PRIMARY KEY AUTO_INCREMENT"},
                {name: "serverId", type: "varchar(100) NOT NULL DEFAULT '0'"},
                {name: "roleId", type: "varchar(100) NOT NULL"},
                //
                {name: "permission_name", type: "varchar(255) NOT NULL"},
                {name: "permission_value", type: "TEXT NOT NULL"},
            ],
            keys: [
                {name: "UNIQUE KEY", type: "unique_server_role_permission (roleId, serverId, permission_name)"},
                {name: "KEY", type: "idx_role_permissions_server (serverId, roleId)"},
            ],
        },
        {
            name: "role_members",
            columns: [
                {name: "rowId", type: "int(11) NOT NULL PRIMARY KEY AUTO_INCREMENT"},
                {name: "serverId", type: "varchar(100) NOT NULL"},
                {name: "roleId", type: "varchar(100) NOT NULL"},
                {name: "memberId", type: "varchar(100) NOT NULL"},
                {name: "joinedAt", type: "bigint NOT NULL DEFAULT (UNIX_TIMESTAMP() * 1000)"},
            ],
            keys: [
                {name: "UNIQUE KEY", type: "unique_role_member (serverId, roleId, memberId)"},
                {name: "KEY", type: "idx_role_members_server (serverId)"},
                {name: "KEY", type: "idx_role_members_member (memberId)"},
            ],
        },
        {
            name: "role_tokens",
            columns: [
                {name: "rowId", type: "int(11) NOT NULL PRIMARY KEY AUTO_INCREMENT"},
                {name: "serverId", type: "varchar(100) NOT NULL"},
                {name: "roleId", type: "varchar(100) NOT NULL"},
                {name: "token", type: "varchar(255) NOT NULL"},
                {name: "createdAt", type: "bigint NOT NULL DEFAULT (UNIX_TIMESTAMP() * 1000)"},
            ],
            keys: [
                {name: "UNIQUE KEY", type: "unique_role_token (serverId, roleId, token)"},
                {name: "KEY", type: "idx_role_tokens_role (serverId, roleId)"},
            ],
        },
        {
            name: "groups",
            columns: [
                {name: "rowId", type: "int(11) NOT NULL PRIMARY KEY AUTO_INCREMENT"},
                {name: "id", type: "varchar(100) NOT NULL"},
                {name: "serverId", type: "varchar(100) NOT NULL"},
                //
                {name: "name", type: "varchar(255) NOT NULL"},
                {name: "icon", type: "longtext DEFAULT NULL"},
                {name: "banner", type: "varchar(500) DEFAULT NULL"},
                {name: "description", type: "text DEFAULT NULL"},
                {name: "isDeletable", type: "int NOT NULL DEFAULT 1"},
                {name: "sortId", type: "int NOT NULL DEFAULT 0"},
                {name: "access", type: `JSON NOT NULL DEFAULT '${JSON.stringify([])}'`},
            ],
            keys: [
                {name: "UNIQUE KEY", type: "unique_server_group (serverId, id)"},
                {name: "KEY", type: "idx_groups_server (serverId)"},
            ],
        },
        {
            name: "categories",
            columns: [
                {name: "rowId", type: "int(11) NOT NULL PRIMARY KEY AUTO_INCREMENT"},
                {name: "id", type: "varchar(100) NOT NULL"},
                {name: "serverId", type: "varchar(100) NOT NULL"},
                {name: "groupId", type: "varchar(100) NOT NULL"},
                //
                {name: "name", type: "varchar(255) NOT NULL"},
                {name: "sortId", type: "int NOT NULL DEFAULT 0"},
                {name: "type", type: "varchar(100) DEFAULT NULL"},
                {name: "guildId", type: "varchar(100) DEFAULT NULL"},
            ],
            keys: [
                {name: "UNIQUE KEY", type: "unique_server_category (serverId, id)"},
                {name: "KEY", type: "idx_categories_group (serverId, groupId)"},
            ],
        },
        {
            name: "channels",
            columns: [
                {name: "rowId", type: "int(11) NOT NULL PRIMARY KEY AUTO_INCREMENT"},
                {name: "id", type: "varchar(100) NOT NULL"},
                {name: "serverId", type: "varchar(100) NOT NULL"},
                {name: "groupId", type: "varchar(100) NOT NULL"},
                {name: "categoryId", type: "varchar(100) NOT NULL"},
                //
                {name: "name", type: "varchar(255) NOT NULL"},
                {name: "type", type: "varchar(100) NOT NULL DEFAULT 'text'"},
                {name: "description", type: "text DEFAULT NULL"},
                {name: "sortId", type: "int NOT NULL DEFAULT 0"},
                {name: "msgCount", type: "int NOT NULL DEFAULT 0"},
                {name: "discord", type: "JSON DEFAULT NULL"},
            ],
            keys: [
                {name: "UNIQUE KEY", type: "unique_server_channel (serverId, id)"},
                {name: "KEY", type: "idx_channels_category (serverId, groupId, categoryId)"},
            ],
        },
        {
            name: "group_permissions",
            columns: [
                {name: "rowId", type: "int(11) NOT NULL PRIMARY KEY AUTO_INCREMENT"},
                {name: "serverId", type: "varchar(100) NOT NULL"},
                {name: "groupId", type: "varchar(100) NOT NULL"},
                {name: "roleId", type: "varchar(100) NOT NULL"},
                //
                {name: "permission_name", type: "varchar(255) NOT NULL"},
                {name: "permission_value", type: "TEXT NOT NULL"},
            ],
            keys: [
                {name: "UNIQUE KEY", type: "unique_group_permission (serverId, groupId, roleId, permission_name)"},
                {name: "KEY", type: "idx_group_permissions_group (serverId, groupId)"},
            ],
        },
        {
            name: "channel_permissions",
            columns: [
                {name: "rowId", type: "int(11) NOT NULL PRIMARY KEY AUTO_INCREMENT"},
                {name: "serverId", type: "varchar(100) NOT NULL"},
                {name: "channelId", type: "varchar(100) NOT NULL"},
                {name: "roleId", type: "varchar(100) NOT NULL"},
                //
                {name: "permission_name", type: "varchar(255) NOT NULL"},
                {name: "permission_value", type: "TEXT NOT NULL"},
            ],
            keys: [
                {name: "UNIQUE KEY", type: "unique_channel_permission (serverId, channelId, roleId, permission_name)"},
                {name: "KEY", type: "idx_channel_permissions_channel (serverId, channelId)"},
            ],
        },
    ];

    const dbTasks = [
        {
            name: "Purge Old Message Logs",
            enabled: serverconfig.serverinfo.reports.enabled,
            interval: toSeconds("12 hours"),
            query: `
                DELETE
                ml
                        FROM message_logs ml
                        LEFT JOIN messages m
                        ON m.serverId = ml.serverId
                        AND m.messageId = ml.messageId
                        LEFT JOIN reports r
                        ON r.serverId = ml.serverId
                        AND JSON_UNQUOTE(JSON_EXTRACT(r.reportData, '$.messageId')) = ml.messageId
                        WHERE m.messageId IS NULL
                        AND r.id IS NULL;
            `,
        },
    ];

    // create missing database schema
    for (const table of tables) {
        await db.checkAndCreateTable(table);
    }

    // then wait for these tables to exist to avoid errors
    const criticalTables = ["members", "messages", "cache", "migrations", "message_logs", "reports", "role_permissions", "roles"];
    for (const t of criticalTables) {
        await waitForTable(t);
    }

    await migrateServerScopedIndexes();
    await removeLegacyServerDatabaseColumn();

    // important for preventing a data mess
    await db.queryDatabase(`
        ALTER TABLE role_permissions
            ADD CONSTRAINT fk_role_permissions_role
            FOREIGN KEY IF NOT EXISTS (roleId)
            REFERENCES roles(id)
            ON DELETE CASCADE
    `);

    // after the tables exist etc we will fire up our awesome new job(s)
    scheduleDbTasks(dbTasks);
}
