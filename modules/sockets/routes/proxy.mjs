import path from "path";
import crypto from "crypto";
import fetch from "node-fetch";
import {rateLimit} from "../../functions/ratelimit.mjs";
import {app} from "../../functions/init/web.mjs";
import fs from "fs";
import Logger from "../../functions/logger.mjs";
import {assertSafeHost, isBlockedIp, safeAgent} from "../../functions/network.mjs";

export {assertSafeHost, isBlockedIp};

const CACHE_DIR = "./cache/proxy";
const TTL = 1000 * 60 * 60 * 24;
const MAX_BYTES = 10 * 1024 * 1024;

setInterval(() => {
    if (!fs.existsSync(CACHE_DIR)) return;

    const now = Date.now();
    for (const f of fs.readdirSync(CACHE_DIR)) {
        if (f.endsWith(".type")) continue;

        const file = path.join(CACHE_DIR, f);

        try {
            const age = now - fs.statSync(file).mtimeMs;
            if (age > TTL) {
                fs.unlinkSync(file);
                if (fs.existsSync(file + ".type")) fs.unlinkSync(file + ".type");
            }
        } catch {}
    }
}, 1000 * 60 * 30);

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

    if (!["http:", "https:"].includes(parsed.protocol)) {
        return res.status(400).send("Invalid URL");
    }

    if (!fs.existsSync(CACHE_DIR)) fs.mkdirSync(CACHE_DIR, { recursive: true });

    const hash = crypto.createHash("sha1").update(parsed.toString()).digest("hex");
    const file = path.join(CACHE_DIR, hash);
    const typefile = file + ".type";

    try {
        await assertSafeHost(parsed.hostname);

        if (fs.existsSync(file) && fs.existsSync(typefile)) {
            const age = Date.now() - fs.statSync(file).mtimeMs;

            if (age < TTL) {
                const type = normalizeType(fs.readFileSync(typefile, "utf8"));
                if (!isAllowedImageType(type)) {
                    try { fs.unlinkSync(file); } catch {}
                    try { fs.unlinkSync(typefile); } catch {}
                    return res.status(415).send("Blocked content type");
                }

                res.setHeader("Content-Type", type);
                res.setHeader("X-Content-Type-Options", "nosniff");
                return fs.createReadStream(file).pipe(res);
            }

            try { fs.unlinkSync(file); } catch {}
            try { fs.unlinkSync(typefile); } catch {}
        }

        const r = await fetch(parsed.toString(), {
            timeout: 7000,
            redirect: "error",
            agent: safeAgent(parsed),
            size: MAX_BYTES
        });

        if (!r.ok) {
            Logger.debug(`Discord CDN returned ${r.status}: ${r.statusText}`);
            return res.status(r.status).send("Fetch failed");
        }

        const type = normalizeType(r.headers.get("content-type"));
        if (!isAllowedImageType(type)) {
            return res.status(415).send("Blocked content type");
        }

        const ws = fs.createWriteStream(file);
        await new Promise((resolve, reject) => {
            r.body.pipe(ws);
            r.body.on("error", reject);
            ws.on("error", reject);
            ws.on("finish", resolve);
        });

        fs.writeFileSync(typefile, type);

        res.setHeader("Content-Type", type);
        res.setHeader("X-Content-Type-Options", "nosniff");
        fs.createReadStream(file).pipe(res);
    } catch (Err){
        Logger.debug(Err)
        res.status(500).send("Proxy error");
    }
});

export default (io) => (socket) => {};