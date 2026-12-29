import JSONTools from "@hackthedev/json-tools";
import Inbox from "./inbox.mjs";

import {serverconfig} from "../../../../modules/functions/init/config.mjs";
import {generateId, getCastingMemberObject} from "../../../../modules/functions/main.mjs";
import {io} from "../../../../modules/functions/init/sockets.mjs";
import {getActiveServerId, getSetting} from "../../../../modules/functions/servers.mjs";
import {db} from "../../../../modules/functions/init/database.mjs";
import {queryDatabase} from "../../../../modules/functions/mysql/mysql.mjs";
import {processMessageObject} from "../../../../modules/sockets/resolveMessage.mjs";
import Logger from "../../../../modules/functions/logger.mjs";


export default class DM {
    constructor(memberId) {
        if (!memberId) throw new Error("No member loaded");

        this.memberId = String(memberId);
    }

    async start(id) {
        let participants = Array.isArray(id) ? [...id] : [id];

        if (participants.some(id => typeof id !== "string" || id.length !== 12)) {
            return {error: "Invalid participant"};
        }

        let maxParticipants = Number(getSetting("maxDmParticipants") ?? 10);

        if (participants.length > maxParticipants) {
            return {error: `You can only add up to ${maxParticipants} participants`};
        }

        let {result, roomId} = await createMemberDmRoom(this.memberId, participants);

        return {
            error: result?.affectedRows > 0 ? null : "Error while creating room",
            roomId
        };
    }

    async getRooms() {
        const roomsRow = await queryDatabase(
            `SELECT dm_rooms.*
             FROM dm_rooms
                      INNER JOIN dm_room_participants
                         ON dm_room_participants.serverId = dm_rooms.serverId
                         AND dm_room_participants.roomId = dm_rooms.roomId
             WHERE dm_rooms.serverId = ?
               AND dm_room_participants.memberId = ?
             ORDER BY dm_rooms.createdAt DESC LIMIT 50`,
            [getActiveServerId(), this.memberId]
        );

        if (roomsRow?.length === 0) return null;

        const roomIds = roomsRow.map(room => room.roomId);
        if (roomIds.length === 0) return null;

        const participantRows = await queryDatabase(
            `SELECT roomId, memberId
             FROM dm_room_participants
             WHERE serverId = ?
               AND roomId IN (${roomIds.map(() => "?").join(",")})`,
            [getActiveServerId(), ...roomIds]
        );

        // basically what we're doing here is looking through all rooms found
        // and resolve the member objects using the id stuff and later overwrite it.
        // why? because this is actually A LOT faster than having the client resolve it for each member.
        //
        let resolvedRoomParticipants = {}; // cache
        let roomParticipantsMap = {};

        for (let i = 0; i < participantRows.length; i++) {
            let row = participantRows[i];
            if (!roomParticipantsMap[row.roomId]) roomParticipantsMap[row.roomId] = [];
            roomParticipantsMap[row.roomId].push(String(row.memberId));
        }

        for (let i = 0; i < roomsRow.length; i++) {
            let room = roomsRow[i];
            let roomSpecificParticipants = {};

            // for each room participant we will look up the member obj
            let roomParticipants = roomParticipantsMap[room.roomId] || [];
            if (roomParticipants?.length > 0) {
                for (let participant of roomParticipants) {
                    let memberObj;

                    // if the same member has been resolved before we can use it again
                    // as some sort of cache and will prevent fetching data from the
                    // database again.
                    if (resolvedRoomParticipants[participant]) {
                        memberObj = resolvedRoomParticipants[participant];
                    }
                    // if the member was not found in resolvedRoomParticipants, we will have
                    // to fetch it anyway. after that tho we will store it for possible reuse.
                    else {
                        memberObj = await getCastingMemberObject(serverconfig.servermembers[participant])
                        if (memberObj) resolvedRoomParticipants[participant] = memberObj;
                    }

                    if (memberObj) roomSpecificParticipants[participant] = memberObj;
                }
            }

            room.participants = roomSpecificParticipants;
        }

        return roomsRow;
    }

    async getMessages(roomId, timestamp = null) {
        if (!roomId) throw new Error("missing roomid")

        let messageRows;

        if (!timestamp) {
            messageRows = await queryDatabase(
                `SELECT dms.*
                 FROM dms
                          INNER JOIN dm_room_participants
                             ON dm_room_participants.serverId = dms.serverId
                             AND dm_room_participants.roomId = dms.roomId
                 WHERE dms.serverId = ?
                   AND dms.roomId = ?
                   AND dm_room_participants.memberId = ?
                 ORDER BY dms.createdAt DESC, dms.id DESC LIMIT 50`,
                [getActiveServerId(), roomId, this.memberId]
            );
        } else {
            messageRows = await queryDatabase(
                `SELECT dms.*
                 FROM dms
                          INNER JOIN dm_room_participants
                             ON dm_room_participants.serverId = dms.serverId
                             AND dm_room_participants.roomId = dms.roomId
                 WHERE dms.serverId = ?
                   AND dms.roomId = ?
                   AND dm_room_participants.memberId = ?
                   AND dms.createdAt < ?
                 ORDER BY dms.createdAt DESC, dms.id DESC LIMIT 50`,
                [getActiveServerId(), roomId, this.memberId, timestamp]
            );
        }

        if (messageRows?.length === 0) return null;

        let messages = {}
        for (let i = 0; i < messageRows.length; i++) {
            let messageRow = messageRows[i];
            let message = JSONTools.tryParse(messageRow.message);

            // only store specific stuff in the meta obj
            let resolvedMessageObj = await processMessageObject(message.data, this.memberId);
            message.meta.author = resolvedMessageObj?.author ?? { id: 0 };
            message.meta.editedAt = messageRow.editedAt ?? null;

            // resolve replies
            if (message?.data?.reply?.messageId?.length === 12) {
                let replyId = message?.data?.reply?.messageId
                let resolvedReply = await fetchDmMessageById(replyId, this.memberId);
                if (resolvedReply) message.meta.reply = resolvedReply ?? { messageId: replyId }
            }

            messages[messageRow.messageId] = message;
        }

        return messages;
    }

    async getUnread() {
        return await Inbox.getUnreadDms(this.memberId);
    }

    async markAsRead(messageId = null, roomId = null) {
        return await Inbox.markDmAsRead(this.memberId, messageId, roomId);
    }

    async isParticipant(roomId) {
        if (typeof roomId !== "string" || roomId.length !== 12) return false;

        let rows = await queryDatabase(
            `SELECT id FROM dm_room_participants WHERE serverId = ? AND roomId = ? AND memberId = ?`,
            [getActiveServerId(), roomId, this.memberId]
        );

        return rows?.length > 0;
    }

    async addParticipant(roomId, memberId) {
        if (!roomId || roomId.length !== 12) throw new Error("invalid roomId");
        if (!memberId || memberId.length !== 12) throw new Error("invalid memberId");
        if (!this.memberId || this.memberId.length !== 12) throw new Error("invalid issuerId");

        if (!await this.isParticipant(roomId)) return { error: "unauthorized" };

        let existing = await queryDatabase(
            `SELECT id FROM dm_room_participants WHERE serverId = ? AND roomId = ? AND memberId = ?`,
            [getActiveServerId(), roomId, memberId]
        );
        if (existing?.length) return { error: "already in room" };

        let result = await queryDatabase(
            `INSERT INTO dm_room_participants (serverId, roomId, memberId) VALUES (?, ?, ?)`,
            [getActiveServerId(), roomId, memberId]
        );

        return { error: result?.affectedRows > 0 ? null : "failed to add participant" };
    }

    async removeParticipant(roomId, memberId) {
        if (!roomId || roomId.length !== 12) throw new Error("invalid roomId");
        if (!memberId || memberId.length !== 12) throw new Error("invalid memberId");
        if (!this.memberId || this.memberId.length !== 12) throw new Error("invalid issuerId");

        let room = await queryDatabase(
            `SELECT creatorId FROM dm_rooms WHERE serverId = ? AND roomId = ?`,
            [getActiveServerId(), roomId]
        );
        if (!room?.length) return { error: "room not found" };

        if (memberId !== this.memberId && room[0].creatorId !== this.memberId) {
            return { error: "unauthorized" };
        }

        let result = await queryDatabase(
            `DELETE FROM dm_room_participants WHERE serverId = ? AND roomId = ? AND memberId = ?`,
            [getActiveServerId(), roomId, memberId]
        );

        if (!result?.affectedRows) return { error: "not in room" };

        let remaining = await queryDatabase(
            `SELECT id FROM dm_room_participants WHERE serverId = ? AND roomId = ? LIMIT 1`,
            [getActiveServerId(), roomId]
        );

        if (!remaining?.length) {
            await queryDatabase(
                `DELETE FROM dm_rooms WHERE serverId = ? AND roomId = ?`,
                [getActiveServerId(), roomId],
            );
            return { error: null, roomDeleted: true };
        }

        return { error: null, roomDeleted: false };
    }

    async deleteRoom(roomId) {
        if (!roomId || roomId?.length !== 12) throw new Error("Missing ID or invalid");
        if (!this.memberId || this.memberId?.length !== 12) throw new Error("Missing issuerId or invalid");

        const roomRow = await queryDatabase(
            `SELECT roomId, creatorId FROM dm_rooms WHERE serverId = ? AND roomId = ?`,
            [getActiveServerId(), roomId]
        );

        if (roomRow?.length === 0) {
            return {
                error: "Room not found"
            };
        }

        let result = null;

        if (roomRow[0].creatorId === this.memberId) {
            result = await queryDatabase(
                `DELETE FROM dm_rooms WHERE serverId = ? AND roomId = ?`,
                [getActiveServerId(), roomId]
            );
        } else {
            result = await queryDatabase(
                `DELETE FROM dm_room_participants WHERE serverId = ? AND roomId = ? AND memberId = ?`,
                [getActiveServerId(), roomId, this.memberId]
            );
        }

        return {
            error: null,
            result
        };
    }

    async send(payload, messenger = null) {
        if (!payload || typeof payload !== "object") return { error: "Missing message payload" };

        if (payload?.data?.roomId === undefined) return { error: "roomId missing" };
        if (typeof payload.data.roomId !== "string" || payload.data.roomId.length !== 12) return { error: "Invalid roomId format" };
        if (!payload?.data) return { error: "Missing data object" };
        if (typeof payload?.data !== "object") return { error: "Message is not an object" };
        if (!payload?.data?.author?.id) return { error: "Message doesnt contain author information" };

        payload.data.author = { id: this.memberId };

        let participantIds = await getDmRoomParticipantIds(payload.data.roomId);

        if (!participantIds.includes(this.memberId)) {
            return { error: "unauthorized" };
        }

        if (payload?.messageEditId !== undefined && payload?.messageEditId !== null) {
            if (typeof payload.messageEditId !== "string" || payload.messageEditId.length !== 12) {
                return { error: "Invalid messageEditId format" };
            }

            let originalRows = await queryDatabase(
                `SELECT authorId, roomId FROM dms WHERE serverId = ? AND messageId = ?`,
                [getActiveServerId(), payload.messageEditId]
            );

            if (!originalRows?.length) return { error: "Message not found" };
            if (String(originalRows[0].authorId) !== String(this.memberId) || String(originalRows[0].roomId) !== String(payload.data.roomId)) {
                return { error: "unauthorized" };
            }
        }

        let saved = await saveRoomDmMessage(payload, participantIds);

        if (!saved) return {error: "Error while sending DM"};

        if (messenger && !saved.meta.messageEditId && participantIds.length === 2) {
            let targetId = participantIds.find(id => id !== this.memberId);

            Inbox.sendDmToHomeServer(this.memberId, targetId, messenger).catch(error => {
                Logger.warn("Couldnt send dm to home server", error.message);
            });
        }

        let messageId = saved.meta.messageEditId || saved.meta.messageId;
        let fullMessage = await fetchDmMessageById(messageId, this.memberId);

        if (!fullMessage) return {error: "Unable to resolve saved DM", payload: null};

        if (saved.meta.messageEditId) {
            fullMessage.messageEditId = saved.meta.messageEditId;
        }

        for (let participantId of participantIds) {
            io.in(participantId).emit("newDmMessage", {payload: fullMessage});
        }

        return {
            error: null,
            payload: fullMessage
        };
    }
}


async function fetchDmMessageById(id, issuerId, noLoop = false) {
    if (!id || id?.length !== 12) throw new Error("Missing ID or invalid");
    if (!issuerId || issuerId?.length !== 12) throw new Error("Missing issuerId or invalid");

    let messageRow = await queryDatabase(
        `SELECT * FROM dms WHERE serverId = ? AND messageId = ?`,
        [getActiveServerId(), id]
    );

    if (messageRow?.length === 0) return null;

    let parsed = JSONTools.tryParse(messageRow[0].message);
    if (!parsed) return null;

    let resolvedMessageObj = await processMessageObject(parsed.data, issuerId);
    parsed.meta = parsed.meta || {};
    parsed.meta.author = resolvedMessageObj?.author ?? { id: 0 };

    // get reply stuff
    if (parsed?.data?.reply?.messageId?.length === 12 && !noLoop) {
        let resolvedReply = await fetchDmMessageById(parsed.data.reply.messageId, issuerId, true);
        if (resolvedReply) parsed.meta.reply = resolvedReply;
    }

    parsed.meta.editedAt = messageRow[0].editedAt ?? null;

    return parsed;
}


async function saveRoomDmMessage(payload, participantIds = null) {
    if (!payload) throw new Error("missing message")
    if (!payload?.data?.roomId) throw new Error("missing roomid")
    if (!payload?.data?.author?.id) throw new Error("missing author id")
    if (typeof payload !== "object") throw new Error("Payload is not an object");

    let authorId = payload?.data?.author?.id;
    let roomId = payload?.data?.roomId;

    // we ONLY wanna store the id as reference and not possible the entire author object on accident
    if (authorId) payload.data.author = { id: authorId };

    // we CANT edit the data itself as its signed, so
    // we will create a meta object within it

    // if edited, update
    if (payload?.messageEditId?.length === 12) {
        let editedAt = new Date().getTime();

        let rows = await queryDatabase(
            `SELECT message FROM dms WHERE serverId = ? AND messageId = ?`,
            [getActiveServerId(), payload.messageEditId]
        );

        if (!rows?.length) return null;

        let original = JSONTools.tryParse(rows[0].message);
        if (!original) return null;

        original.data = payload.data;
        original.meta.editedAt = editedAt;
        original.meta.messageEditId = payload.messageEditId;

        await queryDatabase(
            `UPDATE dms SET message = ?, editedAt = ? WHERE serverId = ? AND messageId = ?`,
            [JSON.stringify(original), editedAt, getActiveServerId(), payload.messageEditId]
        );

        return original;
    } else {
        let messageId = generateId(12);
        payload.meta = {
            messageId,
            timestamp: new Date().getTime()
        }

        participantIds ??= await getDmRoomParticipantIds(roomId);

        await db.runTransaction(async () => {
            await queryDatabase(
                `INSERT INTO dms (serverId, authorId, roomId, messageId, message, createdAt)
                 VALUES (?, ?, ?, ?, ?, ?)`,
                [
                    getActiveServerId(),
                    authorId,
                    roomId,
                    messageId,
                    JSON.stringify(payload),
                    payload.meta.timestamp
                ]
            );

            for (let participant of participantIds) {
                if (participant === String(authorId)) continue;

                await Inbox.addDmToInbox(participant, roomId, messageId);
            }
        });

        return payload;
    }
}

async function createMemberDmRoom(memberId, participants) {
    if (!memberId) throw new Error("Member Id is required");
    if (!Array.isArray(participants)) throw new Error("Participants must be an array");

    // used later for chat room title
    let title = "";

    // lets add us aka the creator first for the title
    if (!participants.includes(memberId)) participants.push(memberId);

    // get rid of possible duplicates and then make sure the member
    // that is actually creating the room is also a participant lol
    participants = [...new Set(participants.map(String))];

    // check for existing room obviously, would become chaotic otherwise
    let existingRoom = await findExactDmRoom(participants);
    if (existingRoom) return { result: { affectedRows: 1 }, roomId: existingRoom.roomId };

    // only valid participants
    participants = participants.filter(p => p?.length === 12 || p === "system");

    for (let i = 0; i < participants.length; i++) {
        let participant = participants[i];

        // we're gonna build the chat title here with the member names.
        if (i < 3) {
            let member = await getCastingMemberObject(serverconfig.servermembers?.[participant]);
            title += i === 0 ? `${member?.name}` : `,${member?.name}`;
        }
        // and if there are more participants we will just
        // add a ... there
        if (i === 3 && participants.length > 3) {
            title += ", ...";
        }
    }

    if (participants.length < 1) {
        return { result: { affectedRows: 0 }, roomId: null };
    }

    let roomId = String(generateId(12));
    let result = await queryDatabase(
        `INSERT INTO dm_rooms (serverId, roomId, title, creatorId)
         VALUES (?, ?, ?, ?)`,
        [getActiveServerId(), roomId, title, memberId]
    );

    if (result?.affectedRows > 0 && participants.length > 0) {
        let values = [];
        let placeholders = [];

        for (let participant of participants) {
            placeholders.push("(?, ?, ?)");
            values.push(getActiveServerId(), roomId, participant);
        }

        await queryDatabase(
            `INSERT INTO dm_room_participants (serverId, roomId, memberId)
             VALUES ${placeholders.join(",")}`,
            values
        );
    }

    participants.forEach((participant) => {
        io.in(participant).emit("roomInvitation", { roomId });
    })

    return { result, roomId };
}

async function findExactDmRoom(participants) {
    if (!participants?.length) return null;

    let rows = await queryDatabase(
        `SELECT roomId
         FROM dm_room_participants
         WHERE serverId = ?
           AND memberId IN (${participants.map(() => "?").join(",")})
         GROUP BY roomId
         HAVING COUNT(DISTINCT memberId) = ?`,
        [getActiveServerId(), ...participants, participants.length]
    );

    if (!rows?.length) return null;

    let candidateRoomIds = rows.map(row => row.roomId);
    let participantRows = await queryDatabase(
        `SELECT roomId, memberId
         FROM dm_room_participants
         WHERE serverId = ?
           AND roomId IN (${candidateRoomIds.map(() => "?").join(",")})`,
        [getActiveServerId(), ...candidateRoomIds]
    );

    let sorted = participants.slice().sort().join(",");
    let roomParticipantsMap = {};

    // then we need to check for participants if we find something
    for (let row of participantRows) {
        if (!roomParticipantsMap[row.roomId]) roomParticipantsMap[row.roomId] = [];
        roomParticipantsMap[row.roomId].push(String(row.memberId));
    }

    for (let roomId of candidateRoomIds) {
        let rowParticipants = (roomParticipantsMap[roomId] || []).sort().join(",");
        if (rowParticipants === sorted) {
            let roomRows = await queryDatabase(
                `SELECT *
                 FROM dm_rooms
                 WHERE serverId = ? AND roomId = ? LIMIT 1`,
                [getActiveServerId(), roomId]
            );
            if (roomRows?.[0]) return roomRows[0];
        }
    }

    return null;
}

async function getDmRoomParticipantIds(roomId) {
    if (!roomId || roomId.length !== 12) throw new Error("invalid roomId");

    let rows = await queryDatabase(
        `SELECT memberId
         FROM dm_room_participants
         WHERE serverId = ?
           AND roomId = ?`,
        [getActiveServerId(), roomId]
    );

    if (!rows?.length) return [];
    return rows.map(row => String(row.memberId));
}

export async function sendSystemMessage(targetUserId, text) {
    if (!targetUserId || !text) throw new Error("targetUserId and text required");

    let { roomId } = await createMemberDmRoom("system", [targetUserId]);

    let payload = {
        data: {
            message: {},
            roomId,
            author: { id: "system" },
            reply: { id: null },
            timestamp: new Date().getTime()
        }
    }

    payload.data.message[targetUserId] = text;

    await saveRoomDmMessage(payload);

    payload.meta.author = { id: "system", name: "System", icon: "/img/default_pfp.png" };
    payload.meta.reply = { id: null };

    io.in(roomId).emit("newDmMessage", { payload });
    return payload;
}
