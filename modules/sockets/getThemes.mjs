import { validateMemberId } from "../functions/main.mjs";
import https from "https";
import {listThemes, getThemesBaseDir} from "./routes/themes.mjs";
import fs from "fs";
import path from "path";

function getLocalThemes() {
    const themesDir = getThemesBaseDir();
    if (!fs.existsSync(themesDir)) return [];
    const dirs = fs.readdirSync(themesDir, { withFileTypes: true });
    return dirs.filter(d => d.isDirectory()).map(d => d.name);
}

async function fetchGithubThemes() {
    return new Promise(resolve => {
        https.get(
            "https://api.github.com/repos/DCTS-Project/themes/contents/theme",
            { headers: { "User-Agent": "DCTS" } },
            res => {
                let raw = "";
                res.on("data", c => raw += c);
                res.on("end", () => {
                    try {
                        const json = JSON.parse(raw);
                        resolve(json.filter(x => x.type === "dir").map(x => x.name));
                    } catch {
                        resolve([]);
                    }
                });
            }
        ).on("error", () => resolve([]));
    });
}

function getThemeFiles(theme) {
    const base = path.join(getThemesBaseDir(), theme, path.sep);
    if (!fs.existsSync(base)) return [];
    return fs.readdirSync(base).filter(f => f.endsWith(".css"));
}

export async function getThemes(){
    return await listThemes();
}

export default (io) => (socket) => {
    socket.on("getThemes", async (member, response) => {
        if (await validateMemberId(member?.id, socket, member?.token) !== true) return;
        const themes = await getThemes();
        response({ error: null, themes: themes });
    });

    socket.on("getThemeFiles", async (theme, response) => {
        const files = getThemeFiles(theme);
        response({ error: null, files });
    });
};
