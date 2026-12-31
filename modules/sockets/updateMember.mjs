import {validateMemberId} from "../functions/main.mjs";
import DCTS from "../../sdk/v1/backend/dcts_sdk.mjs";
import {updateMember} from "../functions/member.mjs";
import {serverconfig} from "../functions/init/config.mjs";


export default (io) => (socket) => {
    // socket.on code here

    socket.on('updateMember', async function (member, response) {
        try {
            if (await validateMemberId(member?.id, socket, member?.token) === true) {
                let homeServer = member.homeServer;
                let account = serverconfig.servermembers[member.id];

                for (const field of ["token", "homeServer", "isVerifiedKey", "onboarding", "lastOnline", "password", "isBanned", "isMuted", "rowId", "pow"]) {
                    delete member[field];
                }

                if (member?.publicKey !== undefined && member.publicKey !== account.publicKey) {
                    account.isVerifiedKey = false;
                    account.homeServer = null;
                }

                if (!homeServer || Object.keys(member).some(key => key !== "id")) {
                    await updateMember(member);
                }

                if (homeServer) {
                    await DCTS.Members.setMemberHomeServer(member.id, homeServer);
                }

                response({ ...serverconfig.servermembers[member.id] });
                io.emit("memberUpdated");
            }
            else {
                response({ error: "Member ID or Token invalid" });
            }
        }
        catch (exception){
            response({ error: "Error while updating the member information from the server." });
        }
    });
};
