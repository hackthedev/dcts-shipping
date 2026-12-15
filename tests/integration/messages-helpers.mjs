import { io } from "../../modules/functions/init/sockets.mjs";
import { queryDatabase } from "../../modules/functions/mysql/mysql.mjs";
import { NO_RESPONSE, emit, waitForEvent } from "../security/helpers.mjs";

let counter = 0;

export function unique(prefix) {
    counter += 1;
    return `${prefix}-${Date.now()}-${counter}`;
}

export function message(member, channel, text, extra = {}) {
    return { author: { id: member.id }, token: member.token, message: text, group: "0", category: "0", channel, ...extra };
}

export function sleep(ms) {
    return new Promise(resolve => setTimeout(resolve, ms));
}

export async function until(check, timeout = 3000) {
    const end = Date.now() + timeout;
    while (Date.now() < end) {
        if (await check()) return true;
        await sleep(40);
    }
    return false;
}

export function serverSocket(socket) {
    return io.sockets.sockets.get(socket.id);
}

export async function messageRow(messageId) {
    const rows = await queryDatabase(`SELECT * FROM messages WHERE messageId = ?`, [messageId]);
    return rows[0] ?? null;
}

export async function storedMessage(messageId) {
    const row = await messageRow(messageId);
    return row ? JSON.parse(row.message) : null;
}

export async function rowsContaining(marker) {
    return await queryDatabase(`SELECT * FROM messages WHERE message LIKE ?`, [`%${marker}%`]);
}

export async function sendMessage(socket, member, channel, text, extra = {}) {
    const marker = extra.marker ?? text;
    const payload = { ...extra };
    delete payload.marker;

    const received = waitForEvent(socket, "messageCreate", data => String(data?.message).includes(marker), 4000);
    const res = await emit(socket, "messageSend", message(member, channel, text, payload), 4000);
    if (res === NO_RESPONSE || res?.error !== null) throw new Error(`messageSend failed: ${String(res?.error ?? "no response")}`);

    const created = await received;
    if (created === NO_RESPONSE) throw new Error("messageCreate was not received");

    const stored = await until(async () => (await messageRow(created.messageId)) !== null);
    if (!stored) throw new Error("message was not stored");

    return created;
}

export async function joinRoom(socket, member, room) {
    if (serverSocket(socket).rooms.has(room)) return true;
    socket.emit("setRoom", { id: member.id, token: member.token, room });
    return await until(() => serverSocket(socket).rooms.has(room), 2000);
}

export async function removeDmData(memberIds) {
    const placeholders = memberIds.map(() => "?").join(", ");
    const rooms = await queryDatabase(`SELECT DISTINCT roomId FROM dm_room_participants WHERE memberId IN (${placeholders})`, memberIds);

    for (const { roomId } of rooms) {
        await queryDatabase(`DELETE FROM dms WHERE roomId = ?`, [roomId]);
        await queryDatabase(`DELETE FROM dm_reads WHERE targetId = ?`, [roomId]);
        await queryDatabase(`DELETE FROM dm_room_participants WHERE roomId = ?`, [roomId]);
        await queryDatabase(`DELETE FROM dm_rooms WHERE roomId = ?`, [roomId]);
    }

    await queryDatabase(`DELETE FROM dm_reads WHERE memberId IN (${placeholders})`, memberIds);
}

export async function sendDm(socket, member, roomId, text) {
    const res = await emit(socket, "sendDmMessage", {
        id: member.id, token: member.token,
        payload: { data: { roomId, author: { id: member.id }, message: { text } } }
    }, 4000);
    if (res === NO_RESPONSE || res?.error !== null) throw new Error(`sendDmMessage failed: ${String(res?.error ?? "no response")}`);
    return res.payload.meta.messageId;
}

export async function createDmRoom(socket, member, participants) {
    const res = await emit(socket, "createDmRoom", { id: member.id, token: member.token, participants }, 4000);
    if (res === NO_RESPONSE || res?.error !== null) throw new Error(`createDmRoom failed: ${String(res?.error ?? "no response")}`);
    return res.roomId;
}
