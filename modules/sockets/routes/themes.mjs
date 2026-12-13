import path from "path";
import fs from "fs";

import Logger from "../../functions/logger.mjs";
import {queryDatabase} from "../../functions/mysql/mysql.mjs";
import DateTools from "@hackthedev/datetools"
import JSONTools from "@hackthedev/json-tools";

import unzipper from "unzipper";
import {Readable} from "stream";
import {getThemes} from "../getThemes.mjs";
import {getCache, setCache} from "../../functions/ip-cache.mjs";
import {app} from "../../functions/init/web.mjs";
import {getActiveServerId} from "../../functions/servers.mjs";

const CENTRAL_THEMES_DIR = path.resolve("public", "css", "themes");
const BUNDLED_THEMES = ["default", "hacker", "kawaii"];

export function getThemesBaseDir(serverId = getActiveServerId()) {
    return path.join(CENTRAL_THEMES_DIR, String(serverId));
}

export function ensureServerThemes(serverId = getActiveServerId()) {
    const baseDir = getThemesBaseDir(serverId);
    fs.mkdirSync(baseDir, {recursive: true});

    for (const theme of BUNDLED_THEMES) {
        const source = path.join(CENTRAL_THEMES_DIR, theme);
        const target = path.join(baseDir, theme);

        if (fs.existsSync(source) && !fs.existsSync(target)) {
            fs.cpSync(source, target, {recursive: true});
        }
    }
}

export async function loadThemeCache(force = false){
    return await getCache("theme_cache", "theme_cache")
}

export async function saveThemeCache(data){
    await setCache("theme_cache", "theme_cache", data);
}

export async function listThemes() {
    let cachedGithub = await loadThemeCache();
    let githubThemes = cachedGithub?.data;

    if (typeof githubThemes === "string") {
        try {
            githubThemes = JSON.parse(githubThemes);
        } catch {
            githubThemes = [];
        }
    }

    if (!Array.isArray(githubThemes) || !githubThemes.length) {
        githubThemes = []
    }

    ensureServerThemes();

    const localDir = getThemesBaseDir();
    const localThemes = fs.existsSync(localDir)
        ? fs.readdirSync(localDir, { withFileTypes: true })
            .filter(d => d.isDirectory())
            .map(d => d.name)
        : [];

    const a = Array.isArray(localThemes) ? localThemes : [];
    const b = Array.isArray(githubThemes) ? githubThemes : [];

    return Array.from(new Set([...a, ...b]));
}

export async function downloadTheme(themeName){
    if(!themeName) throw new Error("Missing theme name");

    const zipUrl = "https://api.github.com/repos/DCTS-Project/themes/zipball/main";
    const themesDir = getThemesBaseDir();
    const targetDir = path.join(themesDir, themeName);
    const cssPath = path.join(targetDir, `${themeName}.css`);
    const configPath = path.join(targetDir, "config.json");

    if(typeof themeName !== "string" || !/^[a-zA-Z0-9][a-zA-Z0-9 ._-]{0,99}$/.test(themeName) || themeName.includes("..") || cssPath.includes("..")) return {
        error: "Malicious filename"
    }

    if(!fs.existsSync(targetDir)){
        fs.mkdirSync(themesDir, { recursive: true });

        const res = await fetch(zipUrl, {
            headers: { "User-Agent": "DCTS" }
        });
        if(!res.ok) throw new Error("zip download failed");

        const nodeStream = Readable.fromWeb(res.body);

        await new Promise((resolve, reject) => {
            nodeStream
                .pipe(unzipper.Parse())
                .on("entry", entry => {
                    const rel = entry.path.split("/").slice(1).join("/");

                    if(!rel.startsWith(`theme/${themeName}/`)){
                        entry.autodrain();
                        return;
                    }

                    const outPath = path.join(
                        themesDir,
                        rel.replace(`theme/${themeName}/`, `${themeName}/`)
                    );

                    if(!path.resolve(outPath).startsWith(path.resolve(themesDir) + path.sep)){
                        entry.autodrain();
                        return;
                    }

                    if(entry.type === "Directory"){
                        fs.mkdirSync(outPath, { recursive: true });
                        entry.autodrain();
                    } else {
                        fs.mkdirSync(path.dirname(outPath), { recursive: true });
                        entry.pipe(fs.createWriteStream(outPath));
                    }
                })
                .on("close", resolve)
                .on("error", reject);
        });
    }

    let config = null;

    if(configPath.includes("..")) return {
        error: "Malicious filename"
    }

    if(cssPath.includes("..")) return {
        error: "Malicious filename"
    }

    if(fs.existsSync(configPath)){
        config = JSONTools.tryParse(fs.readFileSync(configPath, "utf8"));
    }

    return {
        css: fs.existsSync(cssPath) ? cssPath : null,
        config
    };
}

ensureServerThemes();

app.get("/themes/list", async (req, res) => {
    let themes = await listThemes();
    return res.status(200).json({ ok: true, themes });
});

app.get("/themes/download{/:theme}", async (req, res) => {
    const {theme} = req.params;
    if(!theme) return res.status(404).json({ok: false, error: "Missing theme parameter"});

    const data = await downloadTheme(theme);

    return res.status(200).json({
        ok: true,
        theme,
        css: data.css,
        config: data.config
    });
});



export default (io) => (socket) => {};
