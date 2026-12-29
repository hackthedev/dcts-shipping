import Logger from "../../functions/logger.mjs";
import { validateMemberId } from "../../functions/main.mjs";
import DCTS from "../../../sdk/v1/backend/dcts_sdk.mjs";

export default (io) => (socket) => {
    socket.on('getAllUnread', async function (request, response) {
        try {
            if (await validateMemberId(request.id, socket, request?.token) !== true) {
                return response?.({ type: 'error', msg: 'unauthorized' });
            }

            let member = await DCTS.Members.load(request.id);
            let unreads = await member.DM.getUnread();

            let total = 0;
            for (let roomId in unreads) total += unreads[roomId];

            response?.({ type: 'success', unreads, total });
        } catch (err) {
            Logger.error(err);
            response?.({ type: 'error', msg: 'getAllUnread failed' });
        }
    });
}