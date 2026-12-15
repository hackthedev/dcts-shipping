
import { hasPermission } from "../functions/chat/main.mjs";
import Logger from "@hackthedev/terminal-logger";
import { escapeHtml, limitString, validateMemberId } from "../functions/main.mjs";
import {getSetting, setSetting} from "../functions/servers.mjs";

export default (io) => (socket) => {
    // socket.on code here

    socket.on('updateServerDesc', async function (member, response) {
        if (await validateMemberId(member?.id, socket, member?.token) === true) {

            if (await hasPermission(member.id, "manageServerInfo")) {
                const previousDescription = await getSetting("description");
                Logger.warn(`Changing server description from ${previousDescription} to ${escapeHtml(limitString(member.value, 500))}`, "Debug");

                await setSetting("description", member.value);

                response({ type: "success", msg: "Server description was successfully changed" });
            }
            else {
                response({ type: "error", msg: "You cant change the server description: Missing permissions" });
            }
        }
    });
}
