import fs from "fs";
import path from "path";
import {fileURLToPath} from "url";
import Logger from "@hackthedev/terminal-logger";

const LINKS_PATH = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "links.json");
let links = loadLinks();

function loadLinks() {
    try {
        const stored = JSON.parse(fs.readFileSync(LINKS_PATH, "utf8"));
        return stored && typeof stored === "object" ? stored : {};
    } catch {
        return {};
    }
}

function saveLinks() {
    try {
        fs.writeFileSync(LINKS_PATH, JSON.stringify(links, null, 2));
    } catch (error) {
        Logger.warn(`Discord bridge: could not save links.json (${error.message})`);
    }
}
