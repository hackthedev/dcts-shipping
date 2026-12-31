import fs from "fs";
import emojis from "emojibase-data/en/compact.json" with {type: "json"};
import messages from "emojibase-data/en/messages.json" with {type: "json"};
import shortcodes from "emojibase-data/en/shortcodes/emojibase.json" with {type: "json"};

let defaultEmojis;
let lastModified;

export function getDefaultEmojis() {
    const directory = new URL("../../public/img/default_emojis/", import.meta.url);
    const modified = fs.statSync(directory).mtimeMs;
    if (modified === lastModified) return defaultEmojis;

    const files = new Map();
    for (const file of fs.readdirSync(directory)) {
        if (!/^[a-f0-9]+(-[a-f0-9]+)*\.svg$/.test(file)) continue;

        const code = file.replace(".svg", "");
        const id = code.replaceAll("-fe0f", "");
        if (!files.has(id) || code.length > files.get(id).length) files.set(id, code);
    }

    const groups = messages.groups.map(group => ({name: group.message, emojis: []}));
    const other = {name: "other", emojis: []};
    const originals = new Map();

    function addEmoji(group, id, emoji) {
        const original = originals.get(id);
        if (original) {
            original.variants ??= [];
            original.variants.push(emoji);
            return;
        }

        originals.set(id, emoji);
        group.emojis.push(emoji);
    }

    function getId(entry) {
        return entry.hexcode.toLowerCase().replace(/^0+/, "").replaceAll("-fe0f", "");
    }

    for (const emoji of emojis) {
        const group = groups[emoji.group] ?? other;
        const color = emoji.label.match(/\b(red|orange|yellow|green|light blue|blue|purple|pink|brown|black|white|grey|gray) /)?.[1];
        const originalId = !emoji.skins && color ? `color-${emoji.label.replace(color + " ", "")}` : getId(emoji);

        for (const entry of [emoji, ...(emoji.skins ?? [])]) {
            const id = getId(entry);
            const code = files.get(id);
            if (!code) continue;

            const names = [shortcodes[entry.hexcode] ?? entry.label].flat();

            addEmoji(group, originalId, {
                code,
                color: emoji.skins ? undefined : color,
                name: names[0],
                keywords: [entry.unicode, ...names.slice(1), ...(entry.tags ?? [])].join(" ").toLowerCase()
            });

            files.delete(id);
        }
    }

    for (const id of [...files.keys()].sort((a, b) => a.length - b.length)) {
        const code = files.get(id);
        const originalId = id.replace(/-1f3f[b-f]/g, "");
        addEmoji(other, originalId, {code, name: code});
    }

    defaultEmojis = [...groups, other].filter(group => group.emojis.length);
    lastModified = modified;
    return defaultEmojis;
}

export class Emoji {
    constructor(filename) {
        // init all the shit so we always have a complete object at least.
        // doesnt matter if some shit is null
        this.filename = filename;
        this.name = null;
        this.uploader = null;
        this.user_reaction = null;
        this.userReactionLimit = null;
        this.allowedRoles = [];
        this.group = null;
        this.group_icon = null;
        this.audio = {
            src: null,
            volume: null,
            random_pitch: null,
        };
    }


    parseEmojiFilename(filename) {
        filename = String(filename).split("/").pop();
        const dot = filename.lastIndexOf(".");
        if (dot === -1) return null;

        const base = filename.slice(0, dot);
        const idx = base.indexOf("_");
        if (idx === -1) return null;

        return {
            hash: base.slice(0, idx),
            name: base.slice(idx + 1)
        };
    }

    setName(value) {
        let parsed = this.parseEmojiFilename(this.filename);
        this.name = parsed.name;
        return this;
    }

    setUploader(value) {
        this.uploader = value  || "";
        return this;
    }

    setUserReaction(value) {
        this.user_reaction = !!value || false;
        return this;
    }

    setUserReactionLimit(value) {
        this.userReactionLimit = value || 0;
        return this;
    }

    setAllowedRoles(value) {
        this.allowedRoles = value || [];
        return this;
    }

    setGroup(value) {
        this.group = value;
        return this;
    }

    setGroupIcon(src) {
        this.group_icon = src;
        return this;
    }

    setAudioSource(value) {
        this.audio.src = value;
        return this;
    }

    setAudioVolume(value) {
        this.audio.volume = value;
        return this;
    }

    enableRandomAudioPitch(value) {
        this.audio.random_pitch = !!value;
        return this;
    }

    #toPlain(obj) {
        const result = {};

        for (const [key, value] of Object.entries(obj)) {
            if (typeof value === "function") continue;

            if (value && typeof value === "object" && !Array.isArray(value)) {
                result[key] = this.#toPlain(value);
            } else {
                result[key] = value;
            }
        }

        return result;
    }

    get object() {
        return this.#toPlain(this)
    }

    toJSON() {
        return this.object;
    }

    toString() {
        return JSON.stringify(this.object, null, 4);
    }
}
