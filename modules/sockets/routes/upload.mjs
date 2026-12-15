import crypto from "crypto";
import {
    getActiveServerId,
    getServerUploadDirectory,
} from "../../functions/servers.mjs";

export const UPLOAD_DIR = getServerUploadDirectory(getActiveServerId());

function sha256(b) {
    return crypto.createHash("sha256").update(b).digest("hex");
}

export function getFileHash(path){
    const finalBuf = fs.readFileSync(path);
    return sha256(finalBuf);
}



export default (io) => (socket) => {


};
