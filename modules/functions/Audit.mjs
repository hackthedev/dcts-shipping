import {queryDatabase} from "./mysql/mysql.mjs";
import Logger from "./logger.mjs";
import {getActiveServerId} from "./servers.mjs";

export default class Auditlog{
    static async insert(text){
        if(!text){
            Logger.warn("Tried inserting empty text into audit log");
            return;
        }
        await queryDatabase(
            `INSERT INTO auditlog (serverId, text) VALUES(?, ?)`,
            [getActiveServerId(), text],
        );
    }

    static async getLogs(index = 0) {
        const limit = 250;
        return await queryDatabase(
            "SELECT * FROM auditlog WHERE serverId = ? ORDER BY datetime DESC LIMIT ? OFFSET ?",
            [getActiveServerId(), limit, index]
        );
    }

}
