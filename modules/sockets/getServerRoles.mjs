import { hasPermission } from "../functions/chat/main.mjs";
import Logger from "../functions/logger.mjs";
import {copyObject, getRoleCastingObject, validateMemberId} from "../functions/main.mjs";
import {serverconfig} from "../functions/init/config.mjs";

export default (io) => (socket) => {
    // socket.on code here
    socket.on("getServerRoles", async function (member, response) {
        if (await validateMemberId(member?.id, socket, member?.token) === true
        ) {
            if (await hasPermission(member.id, "manageRoles")) {
                response(serverconfig.serverroles);
            }
            else { // users wont get full role object access
                let userRoles = copyObject(serverconfig.serverroles);
                for(let roleId of Object.keys(userRoles)){
                    if (!userRoles[roleId] || typeof userRoles[roleId] !== "object") {
                        delete userRoles[roleId];
                        continue;
                    }
                    userRoles[roleId] = getRoleCastingObject(userRoles[roleId])
                }

                response(userRoles);
            }
        }
        else {
            Logger.warn("ID or Token was invalid while requesting server information");
            Logger.warn(`ID: ${member.id}`);
            Logger.warn(`Token: ${member.token}`);
        }
    });
}
