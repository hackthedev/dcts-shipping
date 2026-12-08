import {queryDatabase} from "../mysql/mysql.mjs";
import {backupSystem} from "../main.mjs";
import Logger from "@hackthedev/terminal-logger";
import {saveConfig, serverconfig} from "../init/config.mjs";

// One-release compatibility migration for installations created before multi-server support.
export const LEGACY_SINGLE_SERVER_MIGRATION = "legacy_single_server_to_database";

export async function createMigrationTask(name){
    return await queryDatabase("INSERT IGNORE INTO migrations (migration_name) VALUES (?)", [name])
}

export async function completeMigrationTask(name){
    await queryDatabase("UPDATE migrations SET done=1 WHERE migration_name = ?", [name])
}

export async function getMigrationTask(name, createIfNull = false){
    let resultRow = await queryDatabase("SELECT * FROM migrations WHERE migration_name = ?", [name])

    // create if option was set and return it
    if(resultRow.length === 0 && createIfNull === true){
        await createMigrationTask(name);
        resultRow = await queryDatabase("SELECT * FROM migrations WHERE migration_name = ?", [name])
    }

    if(resultRow.length > 0) return resultRow[0];
}

export async function migrateLegacySingleServer(config) {
    const {
        createServer,
        getServers,
        importLegacyServerConfig,
    } = await import("../servers.mjs");

    let servers = await getServers();
    if (servers.length === 0) {
        await createServer("0");
        servers = await getServers();
    }

    const completed = await getMigrationTask(LEGACY_SINGLE_SERVER_MIGRATION);
    if (completed?.done === 1) return;

    if (servers.length > 1) {
        await createMigrationTask(LEGACY_SINGLE_SERVER_MIGRATION);
        await completeMigrationTask(LEGACY_SINGLE_SERVER_MIGRATION);
        return;
    }

    if (Number(config?.serverinfo?.setup ?? 0) !== 1) return;

    await importLegacyServerConfig(config, "0");
    await createMigrationTask(LEGACY_SINGLE_SERVER_MIGRATION);
    await completeMigrationTask(LEGACY_SINGLE_SERVER_MIGRATION);
}

export async function checkMigrations(){
    let didBackup = false;

    // migrate all channels and messages
    /*
    let configUrlFix = await getMigrationTask(`config_url_fix`, true);
    if(configUrlFix && configUrlFix?.done === 0){
        await saveConfig(serverconfig)
        await completeMigrationTask(`config_url_fix`)
    }

     */

    async function doBackup(){
        if(didBackup) return;
        didBackup = true;
        await backupSystem();
    }
}
