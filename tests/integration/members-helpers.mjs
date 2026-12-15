import { serverconfig } from "../../modules/functions/init/config.mjs";
import { NO_RESPONSE, ROLE_MOD, emit, openSocket } from "../security/helpers.mjs";

export const POW = { challenge: "invalid", solution: "invalid" };

export async function until(check, timeout = 3000) {
    const end = Date.now() + timeout;
    while (Date.now() < end) {
        if (await check()) return true;
        await new Promise(resolve => setTimeout(resolve, 40));
    }
    return false;
}

export function sleep(ms) {
    return new Promise(resolve => setTimeout(resolve, ms));
}

export function grantModeration() {
    Object.assign(serverconfig.serverroles[ROLE_MOD].permissions, {
        kickUsers: 1, banMember: 1, manageBans: 1, muteUsers: 1, disconnectUsers: 1
    });
}

export async function connectAs(member) {
    const socket = await openSocket();
    const response = await emit(socket, "userConnected", { id: member.id, token: member.token, pow: { ...POW } }, 4000);
    return { socket, response };
}

export function waitForDisconnect(socket, timeout = 1500) {
    return new Promise(resolve => {
        if (!socket.connected) return resolve(true);
        const timer = setTimeout(() => resolve(NO_RESPONSE), timeout);
        socket.once("disconnect", () => {
            clearTimeout(timer);
            resolve(true);
        });
    });
}

export function modal(socket, title, timeout = 1500) {
    return new Promise(resolve => {
        const handler = data => {
            if (data?.title !== title) return;
            clearTimeout(timer);
            socket.off("modalMessage", handler);
            resolve(data);
        };
        const timer = setTimeout(() => {
            socket.off("modalMessage", handler);
            resolve(NO_RESPONSE);
        }, timeout);
        socket.on("modalMessage", handler);
    });
}
