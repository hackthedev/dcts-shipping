import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { checkMediaTypeAsync } from "../../modules/functions/mysql/helper.mjs";
import { USER, auth, baseUrl, emit, openSocket, removeFixtures, seedFixtures } from "./helpers.mjs";

let internal;
let hits = [];
let socket;

function internalUrl(path) {
    return `http://127.0.0.1:${internal.port}${path}`;
}

beforeAll(async () => {
    seedFixtures();
    socket = await openSocket();

    internal = Bun.serve({
        port: 0,
        hostname: "127.0.0.1",
        fetch(req) {
            hits.push(`${req.method} ${new URL(req.url).pathname}`);
            return new Response("internal secret", { headers: { "Content-Type": "image/png" } });
        }
    });
});

afterAll(async () => {
    internal?.stop(true);
    await removeFixtures();
});

describe("Server side requests to internal hosts", () => {
    test("the internal test service is reachable from the server process", async () => {
        const res = await fetch(internalUrl("/control"));
        expect(res.status).toBe(200);
        expect(hits).toContain("GET /control");
        hits = [];
    });

    test("checkMediaTypeAsync does not request internal urls", async () => {
        expect(await checkMediaTypeAsync(internalUrl("/media.png"))).toBe("error");
        expect(await checkMediaTypeAsync(`http://localhost:${internal.port}/media.png`)).toBe("error");
        expect(await checkMediaTypeAsync(`http://[::ffff:127.0.0.1]:${internal.port}/media.png`)).toBe("error");
        expect(hits).toEqual([]);
    });

    test("checkMediaUrlCache does not request internal urls", async () => {
        const res = await emit(socket, "checkMediaUrlCache", auth(USER, { url: internalUrl(`/socket-${Date.now()}.png`) }), 3000);
        expect(res?.mediaType).not.toBe("image");
        expect(hits).toEqual([]);
    });

    test("the proxy route does not request internal urls", async () => {
        const res = await fetch(`${baseUrl()}/proxy?url=${encodeURIComponent(internalUrl("/proxy.png"))}`);
        const body = await res.text();

        expect(res.status).not.toBe(200);
        expect(body).not.toContain("internal secret");
        expect(hits).toEqual([]);
    });

    test("the meta route does not request internal urls", async () => {
        const res = await fetch(`${baseUrl()}/meta/${encodeURIComponent(internalUrl("/meta"))}`);
        const body = await res.text();

        expect(body).not.toContain("internal secret");
        expect(hits).toEqual([]);
    });
});
