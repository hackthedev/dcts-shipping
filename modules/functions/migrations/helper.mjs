import {queryDatabase} from "../mysql/mysql.mjs";
import {backupSystem} from "../main.mjs";
import Logger from "@hackthedev/terminal-logger";
import {saveConfig, serverconfig} from "../init/config.mjs";
import {
    createServer,
    DEFAULT_WELCOME_MESSAGE,
    getServers,
    importLegacyServerConfig,
} from "../servers.mjs";

// One-release compatibility migration for installations created before multi-server support.
export const LEGACY_SINGLE_SERVER_MIGRATION = "legacy_single_server_to_database";
export const WELCOME_MESSAGE_DONATE_LINK_MIGRATION = "welcome_message_donate_link";

const LEGACY_WELCOME_MESSAGE_WITHOUT_DONATE_LINK = `<h3>Welcome to the server!</h3>
<p>We hope you'll like it here!</p>
<p>
    If you ever need help press the <b>Support</b> button on the top!
</p>`;
const REMOVED_SUPPORT_BUTTON_TEXT =
    "If you ever need help press the <b>Support</b> button on the top!";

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

export async function migrateWelcomeMessageDonateLink() {
    const migration = await getMigrationTask(
        WELCOME_MESSAGE_DONATE_LINK_MIGRATION,
        true,
    );
    if (migration?.done === 1) return;

    const servers = await queryDatabase(
        `SELECT id, welcomeMessageText
         FROM servers
         WHERE welcomeMessageText LIKE ?`,
        [`%${REMOVED_SUPPORT_BUTTON_TEXT}%`],
    );

    for (const server of servers) {
        let welcomeMessage = server.welcomeMessageText;
        if (welcomeMessage === LEGACY_WELCOME_MESSAGE_WITHOUT_DONATE_LINK) {
            welcomeMessage = DEFAULT_WELCOME_MESSAGE;
        } else {
            welcomeMessage = welcomeMessage
                .replaceAll(REMOVED_SUPPORT_BUTTON_TEXT, "")
                .replace(/<p>\s*<\/p>/gi, "")
                .trim();
        }

        await queryDatabase(
            "UPDATE servers SET welcomeMessageText = ? WHERE id = ?",
            [welcomeMessage, server.id],
        );
    }

    await completeMigrationTask(WELCOME_MESSAGE_DONATE_LINK_MIGRATION);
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
