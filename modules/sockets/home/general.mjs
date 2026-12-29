import {usersocket} from "../../../index.mjs";
import { io } from "../../functions/init/sockets.mjs";
import Logger from "@hackthedev/terminal-logger"
import { queryDatabase } from "../../functions/mysql/mysql.mjs";
import {getActiveServerId} from "../../functions/servers.mjs";

export {sendSystemMessage} from "../../../sdk/v1/backend/dcts_sdk.mjs";


async function emitToThread(threadId, event, payload) {
    const rows = await queryDatabase(
        `SELECT memberId FROM dm_room_participants WHERE serverId = ? AND roomId = ?`,
        [getActiveServerId(), threadId]
    );
    for (const r of rows) {
        try {
            const memberId = String(r.memberId);
            const sockId = usersocket[memberId];

            io.to(memberId).emit(event, payload);
        } catch (err) {
            Logger.error("emitToThread: emit failed for member", r.memberId, err);
            // continue to next participant
        }
    }
}

export default (io) => (socket) => {

};
