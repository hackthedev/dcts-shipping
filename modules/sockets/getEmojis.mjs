import fs from "fs"
import Logger from "../functions/logger.mjs";
import { validateMemberId } from "../functions/main.mjs";
import path from "path";
import {Emoji, getDefaultEmojis} from "../functions/Emoji.mjs"
import {getFileHash} from "./routes/upload.mjs";
import {
    getActiveServerId,
    getServerEmojiConfigPath,
    getServerEmojiDirectory,
} from "../functions/servers.mjs";

function checkEmojiConfig(){
    const emojiConfigPath = getServerEmojiConfigPath(getActiveServerId());
    const dir = path.dirname(emojiConfigPath);
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });

    if (!fs.existsSync(emojiConfigPath))
        fs.writeFileSync(emojiConfigPath, "{}");
}
export function getEmojiConfig(filename = null) {
    checkEmojiConfig();

    const data = JSON.parse(fs.readFileSync(getServerEmojiConfigPath(getActiveServerId()), "utf8") || "{}");
    if (filename) return data[filename] || null;
    return data;
}

export function setEmojiConfig(filename, newData = {}) {
    checkEmojiConfig();

    const emojiConfigPath = getServerEmojiConfigPath(getActiveServerId());
    const config = JSON.parse(fs.readFileSync(emojiConfigPath, "utf8") || "{}");

    config[filename] = { ...(config[filename] || {}), ...newData };
    fs.writeFileSync(emojiConfigPath, JSON.stringify(config, null, 4));

    return config[filename];
}

export default (io) => (socket) => {
    socket.on("getEmojis", async function (member, response) {
        if (await validateMemberId(member?.id, socket, member?.token) === false) return;
        try {
            const serverId = getActiveServerId();
            const emojiDirectory = getServerEmojiDirectory(serverId);
            const emojiList = fs.readdirSync(emojiDirectory)
                .map(file => ({file, created: fs.statSync(path.join(emojiDirectory, file)).birthtimeMs}))
                .sort((a, b) => b.created - a.created);

            const filenames = new Set(emojiList.map(({file}) => serverId + "/" + file));
            const config = getEmojiConfig();
            const result = [];
            let changed = false;

            for (const {file} of emojiList) {
                let emojiHash = file?.split("_")[0];

                // we dont have a emoji hash so we modify the file then
                if(emojiHash?.length !== 64) emojiHash = null;
                if(!emojiHash){
                    emojiHash = getFileHash(path.join(emojiDirectory, file));
                    fs.renameSync(
                        path.join(emojiDirectory, file),
                        path.join(emojiDirectory, `${emojiHash}_${file}`),
                    );
                }

                const storedFilename = file.startsWith(emojiHash + "_") ? file : emojiHash + "_" + file;
                const filename = serverId + "/" + storedFilename;
                const saved = config[emojiHash];
                const emoji = new Emoji(filename);
                emoji.setUploader(saved?.uploader ?? member.id).setName();
                const data = emoji.object;
                result.push(data);

                // two filenames can have the same hash
                if (saved && filenames.has(saved.filename) && (saved.filename !== filename || saved.name === data.name)) continue;
                config[emojiHash] = {...data, ...saved, filename, name: data.name};
                changed = true;
            }

            if (changed) {
                fs.writeFileSync(getServerEmojiConfigPath(serverId), JSON.stringify(config, null, 4));
            }

            const defaults = member.includeDefaults === true ? getDefaultEmojis() : undefined;

            if (result.length > 0 || defaults) {
                response({
                    type: "success",
                    data: result,
                    defaults,
                    msg: "Successfully received emoji configurations"
                });
            } else {
                response({
                    type: "error",
                    data: null,
                    msg: "No emojis found"
                });
            }
        } catch (e) {
            Logger.error("Could not get emojis");
            Logger.error(e);
            response({type: "error", msg: "Could not get emojis"});
        }
    });
};
