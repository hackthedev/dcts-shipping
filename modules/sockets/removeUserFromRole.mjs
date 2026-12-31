import { usersocket, xssFilters } from "../../index.mjs";
import { getMemberHighestRole } from "../functions/chat/helper.mjs";
import { hasPermission } from "../functions/chat/main.mjs";
import Logger from "@hackthedev/terminal-logger";
import { validateMemberId } from "../functions/main.mjs";
import {saveConfig, serverconfig} from "../functions/init/config.mjs";

export default (io) => (socket) => {
    // socket.on code here
    socket.on('removeUserFromRole', async function (member, response) {
        if (await validateMemberId(member?.id, socket, member?.token) === true
        ) {

            Logger.debug(`trying to remove role`)
            member.id = xssFilters.inHTMLData(member.id)
            member.token = xssFilters.inHTMLData(member.token)
            member.target = xssFilters.inHTMLData(member.target)

            try {
                var executer = getMemberHighestRole(member.id);
                var target = getMemberHighestRole(member.target);
                let hasPerms = await hasPermission(member.id, "manageMembers")


                let isAdmin = await hasPermission(member.id, "administrator")
                let targetRole = serverconfig.serverroles[member.role];

                if (!hasPerms) {
                    response({ type: "error", msg: "denied" });
                    return;
                }

                if (!targetRole) {
                    response({ type: "error", msg: "Role not found" });
                    return;
                }

                if (!isAdmin && (executer.info.sortId <= targetRole.info.sortId || executer.info.sortId <= target.info.sortId)) {
                    response({ type: "error", msg: "You cant remove roles that are higher or equal then yours" });
                    return;
                }
                // Default Roles
                if (serverconfig.serverroles[member.role].info.id == 0 || serverconfig.serverroles[member.role] == 1) {
                    return;
                }

                // return only filtered
                serverconfig.serverroles[member.role].members = serverconfig.serverroles[member.role].members.filter(id => id !== member.target);

                saveConfig(serverconfig);


                io.emit("updateMemberList");
                io.to(usersocket[member.target]).emit("updateMemberList");
                response({ type: "success", msg: "Role removed" });
            }
            catch (e) {
                Logger.error("Unable to remove member from group");
                Logger.error(e);
            }
        }
    });
}
