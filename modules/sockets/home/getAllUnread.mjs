import Logger from "../../functions/logger.mjs";
import { validateMemberId } from "../../functions/main.mjs";
import DCTS from "../../../sdk/v1/backend/dcts_sdk.mjs";

export default (io) => (socket) => {
    socket.on('getAllUnread', async function (request, response) {
        try {
            if (await validateMemberId(request?.id, socket, request?.token) !== true) {
                return response?.({ type: 'error', msg: 'unauthorized' });
            }

            let rooms = await DCTS.Inbox.getUnreadDmRooms(request.id);
            let unreads = {};
            let total = 0;

            for (let room of rooms) {
                unreads[room.roomId] = Number(room.unread);
                total += Number(room.unread);
            }

            let result = {type: 'success', unreads, total};

            if (request.inbox === true) {
                result.rooms = rooms;
                result.mentions = await DCTS.Inbox.getMentions(request.id);
            }

            response?.(result);
        } catch (err) {
            Logger.error(err);
            response?.({ type: 'error', msg: 'getAllUnread failed' });
        }
    });

    socket.on('markMentionsAsRead', async function (request, response) {
        try {
            if (await validateMemberId(request?.id, socket, request?.token) !== true) {
                return response?.({ error: "unauthorized" });
            }

            let ids = request.messageIds;
            if (!Array.isArray(ids) || !ids.length || ids.length > 50 ||
                ids.some(id => typeof id !== "string" || id.length !== 12)) {
                return response?.({ error: "Invalid message ids" });
            }

            let result = await DCTS.Inbox.markMentionsAsRead(request.id, ids);
            if (result.affectedRows) socket.to(request.id).emit("updateUnread");

            response?.({ error: null });
        } catch (err) {
            Logger.error(err);
            response?.({ error: "Could not mark mentions as read" });
        }
    });
}
