import {pipeline} from "node:stream/promises";
import fetch from "node-fetch";
import {rateLimit} from "../../functions/ratelimit.mjs";
import {app} from "../../functions/init/web.mjs";
import {assertSafeHost, isBlockedIp, safeAgent} from "../../functions/network.mjs";

export {assertSafeHost, isBlockedIp};

const MAX_BYTES = 10 * 1024 * 1024;

async function* limitImageSize(body) {
    let size = 0;

    for await (let chunk of body) {
        size += chunk.length;
        if (size > MAX_BYTES) throw new Error("Image too large");

        yield chunk;
    }
}

function normalizeType(type) {
    return String(type || "").split(";")[0].trim().toLowerCase();
}

function isAllowedImageType(type) {
    if (!type.startsWith("image/")) return false;
    if (type === "image/svg+xml") return false;
    return true;
}

const proxyLimiter = rateLimit({
    windowMs: 60_000,
    ipLimit: 200,
    sigLimit: 2_000,
    trustProxy: true
});

app.get("/proxy", proxyLimiter, async (req, res) => {
    const url = req.query.url;
    if (!url || typeof url !== "string") return res.status(400).send("Invalid URL");

    let parsed;
    try {
        parsed = new URL(url);
    } catch {
        return res.status(400).send("Invalid URL");
    }

    if (!["http:", "https:"].includes(parsed.protocol) || parsed.username || parsed.password) {
        return res.status(400).send("Invalid URL");
    }

    const controller = new AbortController();
    res.once("close", () => controller.abort());

    try {
        await assertSafeHost(parsed.hostname);

        const response = await fetch(parsed, {
            method: req.method,
            redirect: "error",
            agent: safeAgent(parsed),
            signal: AbortSignal.any([controller.signal, AbortSignal.timeout(7000)])
        });

        if (!response.ok) {
            response.body.destroy();
            return res.status(response.status).send("Fetch failed");
        }

        const type = normalizeType(response.headers.get("content-type"));
        if (!isAllowedImageType(type)) {
            response.body.destroy();
            return res.status(415).send("Blocked content type");
        }

        if (Number(response.headers.get("content-length")) > MAX_BYTES) {
            response.body.destroy();
            return res.status(413).send("Image too large");
        }

        res.setHeader("Content-Type", type);
        res.setHeader("X-Content-Type-Options", "nosniff");
        res.setHeader("Cache-Control", "no-store");

        if (req.method === "HEAD") return res.end();

        await pipeline(response.body, limitImageSize, res);
    } catch (error) {
        if (res.destroyed) return;
        if (res.headersSent) return res.destroy();

        res.status(error.name === "AbortError" ? 504 : 502).send("Proxy error");
    }
});

export default (io) => (socket) => {};
