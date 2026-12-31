import { getMemberHighestRole } from "../functions/chat/helper.mjs";
import { getNewDate, hasPermission } from "../functions/chat/main.mjs";
import {escapeHtml, validateMemberId} from "../functions/main.mjs";
import DCTS from "../../sdk/v1/backend/dcts_sdk.mjs";

export default (io) => (socket) => {
    // socket.on code here
    socket.on('banUser', async function (member, response) {
        if (await validateMemberId(member?.id, socket, member?.token) === true) {

            if (member.id === member.target) {
                return response({ type: "error", msg: "You cant ban yourself!", error: "You cant ban yourself." });
            }
            else {
                if (await hasPermission(member.id, "banMember") === false) {
                    return response({ type: "error", msg: "You dont have permissions to ban members", error: "Missing permission banMember" });
                }
                else {

                    var banner = getMemberHighestRole(member.id);
                    var banning = getMemberHighestRole(member.target);

                    if (banner.info.sortId <= banning.info.sortId) {
                        return response({
                            type: "error",
                            msg: "User cant be banned because their role is higher or qual then yours",
                            error: "Cant ban user whos role is higher or qual yours"
                        });
                    }

                    let bannedUntilDate;

                    try {
                        bannedUntilDate = getNewDate(member.duration);
                    } catch {
                        return response({type: "error", error: "Invalid ban duration"});
                    }

                    const reason = typeof member.reason === "string" ? member.reason.trim() : "";
                    const targetMember = await DCTS.Members.load(member.target);

                    let banResult = await targetMember.ban({
                        bannedBy: member.id,
                        reason: escapeHtml(reason),
                        until: bannedUntilDate.getTime()
                    });

                    if(!banResult) return response({
                        error: "Unable to ban member"
                    })

                    // Notify Admins
                    response({
                        type: "success",
                        msg: "User has been banned",
                        error: null
                    });

                    const duration = bannedUntilDate.getUTCFullYear() === 9999
                        ? "permanently banned"
                        : `banned until ${bannedUntilDate.toISOString()}`;

                    targetMember.disconnect(reason, `You have been ${duration}`);
                    io.emit("updateMemberList");
                }
            }
        }
    });
}
