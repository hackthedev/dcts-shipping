import Logger from "@hackthedev/terminal-logger";
import DCTS from "../../../../sdk/v1/backend/dcts_sdk.mjs";
import {validateMemberId} from "../../../functions/main.mjs";


export default (io) => (socket) => {
    function onDmRequest(event, handler) {
        socket.on(event, async function (request, response) {
            if (await validateMemberId(request?.id, socket, request?.token) !== true) {
                return response?.({ error: "unauthorized" });
            }

            try {
                let member = await DCTS.Members.load(request.id);

                await handler(member, request, response);
            }
            catch (error) {
                Logger.error(error);
                response?.({ error: "Couldnt process DM request" });
            }
        });
    }

    onDmRequest('getDmRooms', async function (member, request, response) {
        response({ error: null, rooms: await member.DM.getRooms() });
    });

    onDmRequest('getDmRoomMessages', async function (member, request, response) {
        if (request?.roomId === undefined) return response({ error: "roomId missing" })
        if (request?.roomId?.length !== 12) return response({ error: "Invalid roomId format" })
        if(!request?.timestamp) request.timestamp = null; // default

        response({ error: null, messages: await member.DM.getMessages(request.roomId, request.timestamp) });
    });

    onDmRequest('joinDmRoom', async function (member, request, response) {
        if (request?.roomId === undefined) return response({ error: "roomId missing" });

        if (!await member.DM.isParticipant(request.roomId)) {
            return response?.({ error: 'unauthorized' });
        }

        if (!socket.rooms.has(request.roomId)) {
            socket.join(request.roomId);
        }

        response({ error: null })
    });

    onDmRequest('addDmRoomParticipant', async function (member, request, response) {
        if (!request?.roomId || request.roomId.length !== 12) return response({ error: "invalid roomId" });
        if (!request?.memberId || request.memberId.length !== 12) return response({ error: "invalid memberId" });

        let { error } = await member.DM.addParticipant(request.roomId, request.memberId);
        if (error) return response({ error });

        io.in(request.roomId).emit("dmParticipantAdded", { roomId: request.roomId, memberId: request.memberId });
        io.in(request.memberId).emit("roomInvitation", { roomId: request.roomId });

        response({ error: null });
    });

    onDmRequest('removeDmRoomParticipant', async function (member, request, response) {
        if (!request?.roomId || request.roomId.length !== 12) return response({ error: "invalid roomId" });
        if (!request?.memberId || request.memberId.length !== 12) return response({ error: "invalid memberId" });

        let { error, roomDeleted } = await member.DM.removeParticipant(request.roomId, request.memberId);
        if (error) return response({ error });

        if (roomDeleted) {
            io.in(request.roomId).emit("roomDeleted", { roomId: request.roomId });
        } else {
            io.in(request.roomId).emit("dmParticipantRemoved", { roomId: request.roomId, memberId: request.memberId });
        }

        response({ error: null });
    });

    onDmRequest('deleteDmRoom', async function (member, request, response) {
        if (request?.roomId === undefined) return response({ error: "roomId missing" });
        let { result, error } = await member.DM.deleteRoom(request.roomId);

        if (result?.affectedRows > 0) {
            io.in(request.roomId).emit("roomDeleted", { roomId: request.roomId, error: null });
            response({ error: null });
        }
        else {
            response({ error: `Unable to delete DM: ${error}` })
        }
    });

    onDmRequest('sendDmMessage', async function (member, request, response) {
        let result = await member.DM.send(request.payload, request.messenger);

        response(result);
    });

    onDmRequest('createDmRoom', async function (member, request, response) {
        if (request?.participants === undefined) return response({ error: "participants array missing" })
        if (!Array.isArray(request.participants)) return response({ error: "participants must be an array" })

        let result = await member.DM.start(request.participants);

        response(result);
    });

    onDmRequest('markDmAsRead', async function (member, request, response) {
        let mid = request?.messageId;
        let rid = request?.roomId;

        if (!mid && !rid) return response?.({ error: "messageId or roomId required" });
        if (mid && mid.length !== 12) return response?.({ error: "invalid messageId" });
        if (rid && rid.length !== 12) return response?.({ error: "invalid roomId" });

        await member.DM.markAsRead(mid || null, rid || null);
        socket.to(request.id).emit("updateUnread");

        response?.({ error: null });
    });
};
