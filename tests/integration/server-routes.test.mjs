import { afterAll, afterEach, beforeAll, describe, expect, spyOn, test } from "bun:test";
import crypto from "crypto";
import fs from "fs";
import path from "path";
import * as yaml from "js-yaml";
import { AccessToken } from "livekit-server-sdk";
import { serverconfig } from "../../modules/functions/init/config.mjs";
import { queryDatabase } from "../../modules/functions/mysql/mysql.mjs";
import { getActiveServerId } from "../../modules/functions/servers.mjs";
import { removeFixtures, seedFixtures } from "../security/helpers.mjs";
import { request } from "./server-helpers.mjs";

const GITHUB = "https://raw.githubusercontent.com/";
const BADGE_TYPE = "sectype";
const BADGE = { name: "Sec Badge", icon: "sec.png", color: "#123456" };

let github;
let hits = [];
let realFetch;

function livekitKeys() {
    const file = process.env.LIVEKIT_YAML_PATH || path.join(path.resolve(), "livekit", "livekit.yaml");
    const entry = Object.entries(yaml.load(fs.readFileSync(file, "utf8")).keys || {})[0];
    return {
        key: entry?.[0] || serverconfig.serverinfo.livekit.key,
        secret: entry?.[1] || serverconfig.serverinfo.livekit.secret
    };
}

async function signWebhook(body, { key, secret } = livekitKeys()) {
    const warning = spyOn(console, "error").mockImplementation(() => {});
    try {
        const token = new AccessToken(key, secret);
        token.sha256 = crypto.createHash("sha256").update(body).digest("base64");
        return await token.toJwt();
    } finally {
        warning.mockRestore();
    }
}

async function cleanupCache() {
    await queryDatabase(`DELETE FROM cache WHERE type = ? AND identifier LIKE ?`, ["badges", `%/badges/${BADGE_TYPE}/%`]);
}

beforeAll(async () => {
    seedFixtures();
    await cleanupCache();

    github = Bun.serve({
        port: 0,
        hostname: "127.0.0.1",
        fetch(req) {
            const pathname = new URL(req.url).pathname;
            hits.push(pathname);
            if (pathname.endsWith(`/badges/${BADGE_TYPE}/secknown.json`)) return Response.json(BADGE);
            if (pathname.endsWith(`/badges/${BADGE_TYPE}/secbroken.json`)) return new Response("down", { status: 500 });
            return new Response("404: Not Found", { status: 404 });
        }
    });

    realFetch = globalThis.fetch;
    globalThis.fetch = (input, init) => {
        const url = String(input?.url ?? input);
        if (url.startsWith(GITHUB)) return realFetch(`http://127.0.0.1:${github.port}/${url.slice(GITHUB.length)}`, init);
        return realFetch(input, init);
    };
});

afterAll(async () => {
    globalThis.fetch = realFetch;
    github?.stop(true);
    await cleanupCache();
    await removeFixtures();
});

describe("GET /themes/list", () => {
    test("lists every installed theme", async () => {
        const themesDir = `./public/css/themes/${getActiveServerId()}`;
        const local = fs.existsSync(themesDir)
            ? fs.readdirSync(themesDir, { withFileTypes: true }).filter(entry => entry.isDirectory()).map(entry => entry.name)
            : [];
        const res = await request("/themes/list");
        const body = await res.json();

        expect(res.status).toBe(200);
        expect(body.ok).toBe(true);
        expect(local.length).toBeGreaterThan(0);
        for (const theme of local) expect(body.themes).toContain(theme);
        expect(new Set(body.themes).size).toBe(body.themes.length);
    });
});

describe("GET /docs/list", () => {
    test("lists the markdown files of the docs folder", async () => {
        const res = await request("/docs/list");
        const body = await res.json();

        expect(res.status).toBe(200);
        expect(body.error).toBeNull();
        expect(body.docs.length).toBeGreaterThan(0);
        expect(body.docs.map(doc => doc.path)).toContain("/docs/index.md");

        for (const doc of body.docs) {
            expect(doc.path.startsWith("/docs/")).toBe(true);
            expect(doc.path.endsWith(".md")).toBe(true);
            expect(doc.path).not.toContain("\\");
            expect(fs.statSync(`.${doc.path}`).isFile()).toBe(true);
            expect(doc.modifiedAt).toBe(fs.statSync(`.${doc.path}`).mtimeMs);
        }
    });

    test("only contains markdown files", async () => {
        const all = fs.readdirSync("docs", { recursive: true }).map(file => String(file).replaceAll("\\", "/"));
        const markdown = all.filter(file => file.endsWith(".md")).map(file => `/docs/${file}`).sort();
        const body = await (await request("/docs/list")).json();

        expect(all.length).toBeGreaterThan(markdown.length);
        expect(body.docs.map(doc => doc.path).sort()).toEqual(markdown);
    });
});

describe("Management web client", () => {
    test("serves the management interface and API client", async () => {
        const page = await request("/management/");
        const html = await page.text();
        const script = await request("/management/app.js");
        const source = await script.text();

        expect(page.status).toBe(200);
        expect(page.headers.get("content-type")).toContain("text/html");
        expect(html).toContain("<title>DCTS Management</title>");
        expect(html).toMatch(/src="\/management\/api\.js\?v=[^"]+"/);
        expect(html).toMatch(/src="\/management\/app\.js\?v=[^"]+"/);
        expect(html).not.toContain('id="apiUrlInput"');
        expect(html).toContain('id="apiTokenInput"');
        expect(html).not.toContain('data-tab="roles"');
        expect(html).not.toContain("brand-mark");

        expect(script.status).toBe(200);
        expect(script.headers.get("content-type")).toMatch(/javascript|ecmascript/);
        expect(source).toContain("const state");
        expect(source.toLowerCase()).not.toContain("json");

        for (const file of [
            "views-settings.js",
            "views-overview.js",
            "views-members.js",
            "views-caddy.js",
            "dialogs.js",
            "main.js",
        ]) {
            expect(html).toMatch(new RegExp(`src="/management/${file.replace(".", "\\.")}\\?v=[^"]+"`));
            const response = await request(`/management/${file}`);
            expect(response.status).toBe(200);
        }
    });
});

describe("GET /badges/:type/:id", () => {
    test("returns the badges of a known id", async () => {
        hits = [];
        const res = await request(`/badges/${BADGE_TYPE}/secknown`);

        expect(res.status).toBe(200);
        expect(await res.json()).toEqual({ error: null, badges: BADGE });
        expect(hits.length).toBe(1);
        expect(hits[0].endsWith(`/badges/${BADGE_TYPE}/secknown.json`)).toBe(true);

        const rows = await queryDatabase(`SELECT data FROM cache WHERE type = ? AND identifier LIKE ?`, ["badges", `%/badges/${BADGE_TYPE}/secknown.json`]);
        expect(rows.length).toBe(1);
        expect(JSON.parse(rows[0].data)).toEqual(BADGE);
    });

    test("returns no badges for an unknown id", async () => {
        hits = [];
        const res = await request(`/badges/${BADGE_TYPE}/secunknown`);

        expect(res.status).toBe(200);
        expect(await res.json()).toEqual({ error: null, badges: {} });
        expect(hits.length).toBe(1);

        const rows = await queryDatabase(`SELECT data FROM cache WHERE type = ? AND identifier LIKE ?`, ["badges", `%/badges/${BADGE_TYPE}/secunknown.json`]);
        expect(rows.length).toBe(0);
    });

    test("returns no badges when the badge source fails", async () => {
        const res = await request(`/badges/${BADGE_TYPE}/secbroken`);

        expect(res.status).toBe(200);
        expect(await res.json()).toEqual({ error: null, badges: {} });
    });
});

describe("POST /livekit/webhook", () => {
    const body = JSON.stringify({ event: "room_started", id: "EV_sec_integration", room: { name: "sec-webhook-room" } });
    let logSpy;
    let errorSpy;

    function watch() {
        logSpy = spyOn(console, "log").mockImplementation(() => {});
        errorSpy = spyOn(console, "error").mockImplementation(() => {});
    }

    function received() {
        return logSpy.mock.calls.filter(call => call[0]?.id === "EV_sec_integration" && call[0]?.room?.name === "sec-webhook-room");
    }

    afterEach(() => {
        logSpy?.mockRestore();
        errorSpy?.mockRestore();
    });

    test("accepts an event signed with the LiveKit key", async () => {
        const authorization = await signWebhook(body);
        watch();
        const res = await request("/livekit/webhook", { method: "POST", headers: { "Content-Type": "application/webhook+json", Authorization: authorization }, body });

        expect(res.status).toBe(200);
        expect(received().length).toBe(1);
        expect(received()[0][0].event).toBe("room_started");
        expect(errorSpy.mock.calls.length).toBe(0);
    });

    test("ignores an event without a signature", async () => {
        watch();
        const res = await request("/livekit/webhook", { method: "POST", headers: { "Content-Type": "application/webhook+json" }, body });

        expect(res.status).toBe(200);
        expect(received().length).toBe(0);
        expect(errorSpy.mock.calls.length).toBe(1);
    });

    test("ignores an event signed with a different secret", async () => {
        const authorization = await signWebhook(body, { key: livekitKeys().key, secret: "sec-wrong-secret-sec-wrong-secret-sec-wrong" });
        watch();
        const res = await request("/livekit/webhook", { method: "POST", headers: { "Content-Type": "application/webhook+json", Authorization: authorization }, body });

        expect(res.status).toBe(200);
        expect(received().length).toBe(0);
        expect(errorSpy.mock.calls.length).toBe(1);
    });

    test("ignores a signed event whose body was changed", async () => {
        const authorization = await signWebhook(body);
        const tampered = body.replace("sec-webhook-room", "sec-webhook-evil");
        watch();
        const res = await request("/livekit/webhook", { method: "POST", headers: { "Content-Type": "application/webhook+json", Authorization: authorization }, body: tampered });

        expect(res.status).toBe(200);
        expect(logSpy.mock.calls.filter(call => call[0]?.id === "EV_sec_integration").length).toBe(0);
        expect(errorSpy.mock.calls.length).toBe(1);
    });
});
