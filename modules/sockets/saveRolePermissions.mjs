import { xssFilters } from "../../index.mjs";
import { hasPermission } from "../functions/chat/main.mjs";
import Logger from "@hackthedev/terminal-logger";
import {validateMemberId } from "../functions/main.mjs";
import { getMemberHighestRole } from "../functions/chat/helper.mjs";
import {saveConfig, serverconfig} from "../functions/init/config.mjs";

export default (io) => (socket) => {
    // socket.on code here
    socket.on('saveRolePermissions', async function (member, response) {
        if (await validateMemberId(member?.id, socket, member?.token) === true
        ) {

            member.id = xssFilters.inHTMLData(member.id)
            member.token = xssFilters.inHTMLData(member.token)
            member.permissions = JSON.parse(xssFilters.inHTMLData(JSON.stringify(member.permissions)))

            if (await hasPermission(member.id, "manageRoles")) {
                try {
                    let targetRole = serverconfig.serverroles[member.role];
                    if (!targetRole) return response({ type: "error", msg: "Role not found" });

                    if (!member.permissions || typeof member.permissions !== "object" || Array.isArray(member.permissions)) {
                        return response({ type: "error", msg: "Invalid permissions" });
                    }

                    if (!await hasPermission(member.id, "administrator")) {
                        let executer = getMemberHighestRole(member.id);

                        if (executer.info.sortId <= targetRole.info.sortId) {
                            return response({ type: "error", msg: "You cant edit roles that are higher or equal then yours" });
                        }

                        if (Number(member.permissions?.administrator) === 1 || Number(targetRole.permissions?.administrator) === 1) {
                            return response({ type: "error", msg: "Only administrators can manage the administrator permission" });
                        }
                    }

                    serverconfig.serverroles[member.role].permissions = member.permissions;
                    saveConfig(serverconfig);

                    io.emit("updateMemberList");
                    response({ type: "success", msg: "Role permissions have been updated" });
                }
                catch (e) {
                    Logger.error("Unable to update permissions from role");
                    Logger.error(e);
                }
            }
            else {
                response({ type: "error", msg: "denied" });
            }
        }
    });
}
