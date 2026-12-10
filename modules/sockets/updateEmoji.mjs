import { findEmojiByID } from "../functions/chat/helper.mjs";
import { hasPermission } from "../functions/chat/main.mjs";
import Logger from "@hackthedev/terminal-logger";
import {checkRateLimit, sendMessageToUser, validateMemberId} from "../functions/main.mjs";
import {serverconfig} from "../functions/init/config.mjs";
import fs from "fs";
import path from "path";
import {
    getActiveServerId,
    getServerEmojiDirectory,
} from "../functions/servers.mjs";

export default (io) => (socket) => {
    // socket.on code here
    socket.on('updateEmoji', async function (member, response) {
        checkRateLimit(socket);

        if (await validateMemberId(member?.id, socket, member?.token) === true
        ) {
            if(!member?.filehash) response({ type: "error", msg: "No filehash supplied. Its needed to identify emojis" });
            if(!member?.emojiName) response({ type: "error", msg: "No emoji name supplied. Needed for updating. Supply old one for no changes" });

            try {
                if (!await hasPermission(member.id, "manageEmojis")) {
                    sendMessageToUser(socket.id, JSON.parse(
                        `{
                            "title": "Missing permissions!",
                            "message": "You arent allowed to manage Emojis",
                            "buttons": {
                                "0": {
                                    "text": "Ok",
                                    "events": ""
                                }
                            },
                            "type": "error",
                        "popup_type": "confirm"
                        }`));

                    response({type: "error", msg: "You dont have permissions to manage Emojis"});
                    return;
                }

                if (typeof member.filehash !== "string" || !/^[a-f0-9]{64}$/i.test(member.filehash)) {
                    return response({type: "error", msg: "Invalid filehash"});
                }
                if (typeof member.emojiName !== "string" || !/^[a-zA-Z0-9-]{1,64}$/.test(member.emojiName)) {
                    return response({type: "error", msg: "Invalid emoji name. Allowed are letters, numbers and -"});
                }

                var oldEmoji = findEmojiByID(member.filehash);
                if (!oldEmoji) return response({type: "error", msg: "Emoji not found"});
                var newEmoji = `${member.filehash}_${member.emojiName}.${oldEmoji.split(".").pop()}`;

                const emojiDirectory = getServerEmojiDirectory(getActiveServerId());
                fs.rename(path.join(emojiDirectory, oldEmoji), path.join(emojiDirectory, newEmoji), function (err) {
                    if (err) {
                        response({type: "error", error: err, msg: "Couldnt update emoji"})
                    } else {
                        response({type: "success", msg: "Emoji successfully updated"})
                    }
                });
            }
            catch (e) {
                Logger.error("Couldnt get emojis");
                Logger.error(e);
            }
        }
    });
}
