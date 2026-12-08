
import { hasPermission } from "../functions/chat/main.mjs";
import { validateMemberId } from "../functions/main.mjs";
import {saveConfig, serverconfig} from "../functions/init/config.mjs";

export default (io) => (socket) => {
    // socket.on code here
    socket.on("saveMediaSettings", async function (member, response) {

        if (await validateMemberId(member?.id, socket, member?.token) === true
        ) {
            if (await hasPermission(member.id, "manageUploads")) {
                try {
                    const maxUploadStorage = member.maxLocalUploadMb ?? member.maxLocalUpload;
                    serverconfig.serverinfo.maxUploadStorage = maxUploadStorage;
                    serverconfig.serverinfo.maxUploadStorageMb = maxUploadStorage;
                    serverconfig.serverinfo.useCloudflareImageCDN = member.useCloudflare;
                    serverconfig.serverinfo.cfAccountId = member.cloudflareAccountId;
                    serverconfig.serverinfo.cfAccountToken = member.cloudflareAccountToken;
                    serverconfig.serverinfo.cfHash = member.cloudflareHash;
                    saveConfig(serverconfig);

                    response({ type: "success", msg: "Settings saved successfully, please try to upload a profile picture to see if it works." })
                }
                catch (error) {
                    response({ type: "error", msg: "Server couldnt save settings: " + error })
                }
            }
            else {
                response({ type: "error", msg: "You dont have the permissions to manage the upload settings" })
            }
        }
    });
}
