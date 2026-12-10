import { xssFilters } from "../../index.mjs";
import Logger from "../functions/logger.mjs";
import {
    copyObject,
    getRoleCastingObject,
    validateMemberId
} from "../functions/main.mjs";
import {serverconfig} from "../functions/init/config.mjs";

export default (io) => (socket) => {
    // socket.on code here
    socket.on('resolveRole', async function (member, response) {
        if (await validateMemberId(member.id, socket, member?.token) === true
            && serverconfig.servermembers[member.id].token === member.token
        ) {

            member.id = xssFilters.inHTMLData(member.id)
            member.token = xssFilters.inHTMLData(member.token)

            try {
                const role = serverconfig.serverroles[member.target];
                if (!role || typeof role !== "object") {
                    return response({ type: "error", msg: "Role not found" });
                }
                var resolved = copyObject(role);
                response({ type: "success", msg: "Role was resolved", data: getRoleCastingObject(resolved) });
            }
            catch (e) {
                Logger.error("Unable to resolve member");
                console.log(e);
            }
        }
    });
}
