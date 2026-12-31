const gifSearchCache = new Map();

export async function searchGif(search, page = 0) {
    const limit = 20;
    const batchSize = limit * 3;
    const start = page * limit;
    if (!Number.isSafeInteger(start) || start < 0) throw new Error("Invalid GIF page");

    // cache three pages and request one extra GIF to check if there's another page
    const offset = start - start % batchSize;
    const path = search ? "search/" + encodeURIComponent(search) : "trending";
    const url = `https://gifs.dcts.community/gifs/${path}?offset=${offset}&limit=${batchSize + 1}`;
    let cached = gifSearchCache.get(url);

    if (!cached || cached.expires <= Date.now()) {
        const response = await fetch(url, {signal: AbortSignal.timeout(5_000)});
        if (!response.ok) throw new Error("Could not load GIFs");

        const result = await response.json();
        if (!Array.isArray(result?.gifs)) throw new Error("Invalid GIF response");

        cached = {gifs: result.gifs, expires: Date.now() + 2 * 60_000};
        gifSearchCache.delete(url);
        gifSearchCache.set(url, cached);

        if (gifSearchCache.size > 25) gifSearchCache.delete(gifSearchCache.keys().next().value);
    }

    const index = start - offset;
    return {
        gifs: cached.gifs.slice(index, index + limit),
        hasMore: cached.gifs.length > index + limit
    };
}
