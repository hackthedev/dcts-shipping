import { xssFilters } from "../../index.mjs";
import { hasPermission } from "../functions/chat/main.mjs";
import { getCastingMemberObject, validateMemberId } from "../functions/main.mjs";
import {serverconfig} from "../functions/init/config.mjs";

export default (io) => (socket) => {
    // socket.on code here
    socket.on('checkChannelPermission', async function (member, response) {
        if (await validateMemberId(member.id, socket, member?.token) == true) {

            member.id = xssFilters.inHTMLData(member.id);
            member.token = xssFilters.inHTMLData(member.token);
            member.permission = xssFilters.inHTMLData(member.permission);
            member.channel = xssFilters.inHTMLData(member.channel);

            var userObj = await getCastingMemberObject(serverconfig.servermembers[member.id]);

            if (Array.isArray(member.permission)) {

                for (var i = 0; i < member.permission.length; i++) {
                    if (await hasPermission(member.id, member.permission[i], member.channel)) {
                        response({ type: "success", permission: "granted", user: userObj });
                        return;
                    }
                }

                response({ type: "success", permission: "denied", user: userObj });
            }
            else { // Single permission check

                if (await hasPermission(member.id, member.permission, member.channel)) {
                    response({ type: "success", permission: "granted", user: userObj });
                } else {
                    response({ type: "success", permission: "denied", user: userObj });
                }
            }
        }
    });
}
