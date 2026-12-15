
import { hasPermission } from "../functions/chat/main.mjs";
import Logger from "@hackthedev/terminal-logger";
import { validateMemberId } from "../functions/main.mjs";
import { getMemberHighestRole } from "../functions/chat/helper.mjs";
import {saveConfig, serverconfig} from "../functions/init/config.mjs";

export default (io) => (socket) => {
    // socket.on code here
    socket.on('updateRoleHierarchy', async function (member, response) {
        if (await validateMemberId(member?.id, socket, member?.token) === true
            && serverconfig.servermembers[member.id].token === member.token
        ) {

            if (await hasPermission(member.id, "manageRoles")) {
                try {
                    if (!Array.isArray(member.sorted)) return response({ type: "error", msg: "Invalid role order" });
                    var sortedRoles = member.sorted.reverse();

                    if (!await hasPermission(member.id, "administrator")) {
                        let ownSortId = getMemberHighestRole(member.id).info.sortId;

                        for (let i = 0; i < sortedRoles.length; i++) {
                            let currentSortId = serverconfig.serverroles[sortedRoles[i]]?.info?.sortId;
                            if (currentSortId === undefined) return response({ type: "error", msg: "Role not found" });

                            if (currentSortId !== i && (currentSortId >= ownSortId || i >= ownSortId)) {
                                return response({ type: "error", msg: "You cant move roles that are higher or equal then yours" });
                            }
                        }
                    }

                    for (let i = 0; i < sortedRoles.length; i++) {
                        var roleId = sortedRoles[i];
                        serverconfig.serverroles[roleId].info.sortId = i;
                    }

                    saveConfig(serverconfig);
                    response({ type: "success", msg: "Role was updated successfully" });
                }
                catch (e) {
                    Logger.error("Unable to sort roles");
                    Logger.error(e);
                }
            }
            else {
                response({ type: "error", msg: "denied" });
            }
        }
    });
}
