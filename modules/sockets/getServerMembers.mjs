import { hasPermission } from "../functions/chat/main.mjs";
import Logger from "../functions/logger.mjs";
import {
    copyObject,
    getCastingMemberObject,
    validateMemberId
} from "../functions/main.mjs";
import {serverconfig} from "../functions/init/config.mjs";

export default (io) => (socket) => {
    // socket.on code here
    socket.on("getServerMembers", async function (member, response) {
        if (await validateMemberId(member?.id, socket, member?.token) === true
        ) {
            let members = copyObject(serverconfig.servermembers);
            const serverMemberIds = new Set(
                (serverconfig.serverroles?.["0"]?.members ?? []).map(String),
            );
            for(let memberId of Object.keys(members)){
                if (!serverMemberIds.has(String(memberId))) {
                    delete members[memberId];
                    continue;
                }
                members[memberId] = await getCastingMemberObject(members[memberId])
            }

            response(members);
        }
        else {
            Logger.warn("ID or Token was invalid while requesting server information");
            Logger.warn(`ID: ${member.id}`);
            Logger.warn(`Token: ${member.token}`);
        }
    });
}
