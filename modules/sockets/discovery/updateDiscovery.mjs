import {validateMemberId} from "../../functions/main.mjs";
import {hasPermission} from "../../functions/chat/main.mjs";
import {setSetting} from "../../functions/servers.mjs";

export default (io) => (socket) => {
    // socket.on code here

    socket.on('updateDiscovery', async function (member, response) {
        // some code
        if(await validateMemberId(member?.id, socket, member?.token) === true){
            if(!await hasPermission(member?.id, "manageServer")){
                response({ error: "You dont have permissions to change the discovery settings." })
                return;
            }

            if((!member?.enabled === false && !member?.enabled === true)){
                response({ error: "Didnt supply enabled bool true or false" })
                return;
            }

            await setSetting("discoveryEnabled", member?.enabled);
        }
    });
}
