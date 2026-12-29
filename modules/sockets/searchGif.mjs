import {searchGif, validateMemberId} from "../functions/main.mjs";
import {stripHTML} from "../functions/sanitizing/functions.mjs";

export default (io) => (socket) => {
    let lastSearch;
    let results;

    socket.on("searchGif", async function (member, response) {
        if (await validateMemberId(member?.id, socket, member?.token) !== true) return;

        const search = member.search ? stripHTML(member.search) : null;
        const page = Number.isSafeInteger(member.page) && member.page > 0 ? member.page : 0;
        const limit = 20;
        const start = page * limit;

        try {
            if (!page || search !== lastSearch) {
                lastSearch = search;
                results = searchGif(search);
            }

            const result = await results;
            if (!Array.isArray(result?.gifs)) {
                return response({error: result?.error || "Could not load GIFs"});
            }

            const gifs = result.gifs.filter(gif => gif?.fileHash);

            response({
                error: null,
                gifs: gifs.slice(start, start + limit),
                hasMore: gifs.length > start + limit
            });
        } catch {
            response({error: "Could not load GIFs"});
        }
    });
}
