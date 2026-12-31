import {searchGif, validateMemberId} from "../functions/main.mjs";
import {stripHTML} from "../functions/sanitizing/functions.mjs";

export default (io) => (socket) => {
    socket.on("searchGif", async function (member, response) {
        if (await validateMemberId(member?.id, socket, member?.token) !== true) return;

        const search = member.search ? stripHTML(member.search) : null;
        const page = Number.isSafeInteger(member.page) && member.page > 0 ? member.page : 0;

        try {
            const result = await searchGif(search, page);
            const gifs = result.gifs.filter(gif => {
                if (!gif?.fileHash) return false;
                if (gif.isNSFW) return member.enableNSFW === true;
                if (gif.isSensitive) return member.enableSensitive === true;

                return true;
            });

            response({
                error: null,
                gifs,
                hasMore: result.hasMore
            });
        } catch {
            response({error: "Could not load GIFs"});
        }
    });
}
