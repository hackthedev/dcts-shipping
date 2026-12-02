import fs from "fs";
import path from "path";
import {fileURLToPath} from "url";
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
