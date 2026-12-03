import crypto from "crypto";
import fs from "fs";
import path from "path";
import {fileURLToPath} from "url";
import Logger from "@hackthedev/terminal-logger";

const LINKS_PATH = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "links.json");
const CODE_LIFETIME = 10 * 60 * 1000;
const codes = new Map();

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

function toProfile(user, avatar) {
    return {
        username: String(user?.global_name || user?.username || "Discord User").slice(0, 80),
        avatar
    };
}

export function createLinkCode(memberId) {
    const now = Date.now();
    for (const [code, entry] of codes) {
        if (entry.memberId === String(memberId) || entry.expires < now) codes.delete(code);
    }

    const code = crypto.randomBytes(5).toString("hex").toUpperCase();
    codes.set(code, {memberId: String(memberId), expires: now + CODE_LIFETIME});
    return {code, expires: now + CODE_LIFETIME};
}

export function redeemLinkCode(code, user, avatar) {
    const key = String(code ?? "").toUpperCase();
    const entry = codes.get(key);
    codes.delete(key);
    if (!entry || entry.expires < Date.now() || !user?.id) return null;

    unlinkMember(entry.memberId, false);
    links[String(user.id)] = {memberId: entry.memberId, ...toProfile(user, avatar)};
    saveLinks();
    return entry.memberId;
}

export function getLinkedMemberId(discordUserId) {
    return links[String(discordUserId)]?.memberId ?? null;
}

export function getLinkedProfile(memberId) {
    const entry = Object.entries(links).find(([, link]) => link.memberId === String(memberId));
    return entry ? {discordUserId: entry[0], username: entry[1].username, avatar: entry[1].avatar} : null;
}

export function updateLinkedProfile(user, avatar) {
    const link = links[String(user?.id)];
    if (!link) return;

    const profile = toProfile(user, avatar);
    if (link.username === profile.username && link.avatar === profile.avatar) return;

    Object.assign(link, profile);
    saveLinks();
}

export function unlinkMember(memberId, save = true) {
    let removed = false;
    for (const [discordUserId, link] of Object.entries(links)) {
        if (link.memberId !== String(memberId)) continue;
        delete links[discordUserId];
        removed = true;
    }

    if (removed && save) saveLinks();
    return removed;
}
