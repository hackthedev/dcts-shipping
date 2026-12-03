import {validateMemberId} from "../../../modules/functions/main.mjs";
import {createLinkCode, getLinkedProfile, unlinkMember} from "../functions/links.mjs";

export default (io, socket) => {
    socket.on("discordBridgeLink", async (member, response) => {
        if (typeof response !== "function") return;

        if (await validateMemberId(member?.id, socket, member?.token) !== true) {
            return response({error: "Invalid member or token"});
        }

        if (member?.action === "code") {
            const {code, expires} = createLinkCode(member.id);
            return response({error: null, code, expires, command: `!link ${code}`});
        }

        if (member?.action === "unlink") {
            return response({error: null, unlinked: unlinkMember(member.id)});
        }

        const profile = getLinkedProfile(member.id);
        response({error: null, linked: profile !== null, username: profile?.username ?? null});
    });
};
