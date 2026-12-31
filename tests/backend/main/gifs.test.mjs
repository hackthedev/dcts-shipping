import {expect, spyOn, test} from "bun:test";
import {searchGif} from "../../../modules/functions/gifs.mjs";

test("trending and search load more GIFs across cached pages", async () => {
    const requests = [];
    const fetchGifs = spyOn(globalThis, "fetch").mockImplementation(async url => {
        const {pathname, searchParams} = new URL(url);
        const offset = Number(searchParams.get("offset"));
        const limit = Number(searchParams.get("limit"));
        requests.push([pathname, offset]);
        const total = pathname === "/gifs/trending" ? 201 : 80;
        const gifs = Array.from({length: total}, (_, index) => ({fileHash: String(index)}));
        return Response.json({gifs: gifs.slice(offset, offset + limit)});
    });

    try {
        for (const [query, total] of [["", 201], ["cute cat", 80]]) {
            const hashes = [];
            for (let page = 0; page < Math.ceil(total / 20); page++) {
                const {gifs, hasMore} = await searchGif(query, page);
                hashes.push(...gifs.map(gif => gif.fileHash));
                expect(hasMore).toBe(hashes.length < total);
            }
            expect(hashes).toEqual(Array.from({length: total}, (_, index) => String(index)));
        }

        expect(requests).toEqual([
            ["/gifs/trending", 0], ["/gifs/trending", 60], ["/gifs/trending", 120], ["/gifs/trending", 180],
            ["/gifs/search/cute%20cat", 0], ["/gifs/search/cute%20cat", 60]
        ]);
    } finally {
        fetchGifs.mockRestore();
    }
});
