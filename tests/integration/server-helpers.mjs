import { io } from "../../modules/functions/init/sockets.mjs";
import { baseUrl, openSocket } from "../security/helpers.mjs";

let forwardedCounter = 0;

export function memberHeaders(member) {
    return { "x-member-id": member.id, "x-member-token": member.token };
}

export function uniqueIp() {
    forwardedCounter += 1;
    return `203.0.113.${(forwardedCounter % 250) + 1}`;
}

export async function request(path, { method = "GET", headers = {}, body = undefined } = {}) {
    return await fetch(`${baseUrl()}${path}`, {
        method,
        headers: { "x-forwarded-for": uniqueIp(), ...headers },
        body
    });
}

export function sleep(ms) {
    return new Promise(resolve => setTimeout(resolve, ms));
}

export async function waitUntil(check, timeout = 1500, interval = 25) {
    const deadline = Date.now() + timeout;
    while (Date.now() < deadline) {
        if (await check()) return true;
        await sleep(interval);
    }
    return await check() ? true : false;
}

export function serverSide(socket) {
    return io.sockets.sockets.get(socket.id);
}

export async function openMemberSocket(member) {
    const socket = await openSocket({ member });
    serverSide(socket).join(member.id);
    return socket;
}

export function randomHex(length) {
    let out = "";
    while (out.length < length) out += Math.random().toString(16).slice(2);
    return out.slice(0, length);
}

export function pngBytes(marker = randomHex(16)) {
    const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==", "base64");
    return Buffer.concat([png, Buffer.from(marker)]);
}
