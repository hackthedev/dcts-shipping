import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import fs from "fs";
import {
    ADMIN, MOD, NO_RESPONSE, USER,
    auth, emit, openSocket, removeFixtures, seedFixtures, waitForEvent
} from "../security/helpers.mjs";
import { pngBytes, randomHex } from "./server-helpers.mjs";
import {
    getActiveServerId,
    getServerEmojiConfigPath,
    getServerEmojiDirectory,
} from "../../modules/functions/servers.mjs";

const SERVER_ID = getActiveServerId();
const EMOJI_DIR = getServerEmojiDirectory(SERVER_ID);
const EMOJI_CONFIG = getServerEmojiConfigPath(SERVER_ID);
const HASH = randomHex(64);
const ORIGINAL = `${HASH}_secemoji.png`;
const RENAMED = `${HASH}_secrenamed.png`;

let socket;
let observer;
let createdDir = false;
let savedConfig = null;

function emojiFiles() {
    return fs.readdirSync(EMOJI_DIR).filter(file => file.startsWith(HASH));
}

beforeAll(async () => {
    seedFixtures();

    if (!fs.existsSync(EMOJI_DIR)) {
        fs.mkdirSync(EMOJI_DIR, { recursive: true });
        createdDir = true;
    }
    if (fs.existsSync(EMOJI_CONFIG)) savedConfig = fs.readFileSync(EMOJI_CONFIG, "utf8");

    fs.writeFileSync(`${EMOJI_DIR}/${ORIGINAL}`, pngBytes());

    socket = await openSocket();
    observer = await openSocket();
});

afterAll(async () => {
    for (const file of emojiFiles()) fs.unlinkSync(`${EMOJI_DIR}/${file}`);
    if (createdDir && fs.readdirSync(EMOJI_DIR).length === 0) fs.rmdirSync(EMOJI_DIR);

    if (savedConfig !== null) fs.writeFileSync(EMOJI_CONFIG, savedConfig);
    else if (fs.existsSync(EMOJI_CONFIG)) fs.unlinkSync(EMOJI_CONFIG);

    await removeFixtures();
});

describe("getEmojis", () => {
    test("members get the emoji list", async () => {
        const res = await emit(socket, "getEmojis", auth(USER));

        expect(res.type).toBe("success");
        const entry = res.data.find(emoji => emoji.filename === `${SERVER_ID}/${ORIGINAL}`);
        expect(entry).toBeDefined();
        expect(entry.name).toBe("secemoji");
        expect(entry.allowedRoles).toEqual([]);
    });

    test("the emoji is written to the emoji config", async () => {
        const config = JSON.parse(fs.readFileSync(EMOJI_CONFIG, "utf8"));

        expect(config[HASH].filename).toBe(`${SERVER_ID}/${ORIGINAL}`);
        expect(config[HASH].name).toBe("secemoji");
    });

    test("a wrong token gets no answer", async () => {
        const res = await emit(socket, "getEmojis", { id: USER.id, token: ADMIN.token }, 500);
        expect(res).toBe(NO_RESPONSE);
    });
});

describe("updateEmoji", () => {
    test("members without manageEmojis cannot rename an emoji", async () => {
        for (const member of [USER, MOD]) {
            const res = await emit(socket, "updateEmoji", auth(member, { filehash: HASH, emojiName: "sechijacked" }));
            expect([member.name, res?.type]).toEqual([member.name, "error"]);
        }

        expect(emojiFiles()).toEqual([ORIGINAL]);
    });

    test("invalid names are rejected", async () => {
        for (const emojiName of ["sec name", "sec/../name", "sec_name", "a".repeat(65)]) {
            const res = await emit(socket, "updateEmoji", auth(ADMIN, { filehash: HASH, emojiName }));
            expect([emojiName, res?.type]).toEqual([emojiName, "error"]);
        }

        expect(emojiFiles()).toEqual([ORIGINAL]);
    });

    test("invalid file hashes are rejected", async () => {
        for (const filehash of ["secemoji", `../${HASH}`, HASH.slice(1)]) {
            const res = await emit(socket, "updateEmoji", auth(ADMIN, { filehash, emojiName: "sechijacked" }));
            expect([filehash, res?.type]).toEqual([filehash, "error"]);
        }

        expect(emojiFiles()).toEqual([ORIGINAL]);
    });

    test("unknown emojis are reported", async () => {
        const res = await emit(socket, "updateEmoji", auth(ADMIN, { filehash: randomHex(64), emojiName: "secmissing" }));

        expect(res).toEqual({ type: "error", msg: "Emoji not found" });
        expect(emojiFiles()).toEqual([ORIGINAL]);
    });

    test("emoji managers can rename an emoji", async () => {
        const res = await emit(socket, "updateEmoji", auth(ADMIN, { filehash: HASH, emojiName: "secrenamed" }));

        expect(res.type).toBe("success");
        expect(emojiFiles()).toEqual([RENAMED]);

        const list = await emit(socket, "getEmojis", auth(USER));
        const entry = list.data.find(emoji => emoji.filename === `${SERVER_ID}/${RENAMED}`);
        expect(entry.name).toBe("secrenamed");
        expect(list.data.some(emoji => emoji.filename === `${SERVER_ID}/${ORIGINAL}`)).toBe(false);
    });

    test("a wrong token gets no answer and renames nothing", async () => {
        const res = await emit(socket, "updateEmoji", { id: ADMIN.id, token: USER.token, filehash: HASH, emojiName: "sechijacked" }, 500);

        expect(res).toBe(NO_RESPONSE);
        expect(emojiFiles()).toEqual([RENAMED]);
    });
});

describe("uploadedEmoji", () => {
    test("emoji managers notify every client", async () => {
        const event = waitForEvent(observer, "updatedEmojis");
        socket.emit("uploadedEmoji", auth(ADMIN));

        expect(await event).not.toBe(NO_RESPONSE);
    });

    test("members without manageEmojis notify nobody", async () => {
        const event = waitForEvent(observer, "updatedEmojis", () => true, 500);
        socket.emit("uploadedEmoji", auth(USER));
        socket.emit("uploadedEmoji", auth(MOD));
        socket.emit("uploadedEmoji", { id: ADMIN.id, token: USER.token });

        expect(await event).toBe(NO_RESPONSE);
    });
});

describe("deleteEmoji", () => {
    test("members without manageEmojis cannot delete an emoji", async () => {
        for (const member of [USER, MOD]) {
            const res = await emit(socket, "deleteEmoji", auth(member, { filename: RENAMED }));
            expect([member.name, res?.type]).toEqual([member.name, "error"]);
        }

        expect(emojiFiles()).toEqual([RENAMED]);
    });

    test("a wrong token gets no answer and deletes nothing", async () => {
        const res = await emit(socket, "deleteEmoji", { id: ADMIN.id, token: USER.token, filename: RENAMED }, 500);

        expect(res).toBe(NO_RESPONSE);
        expect(emojiFiles()).toEqual([RENAMED]);
    });

    test("file names with parent folders are ignored", async () => {
        const res = await emit(socket, "deleteEmoji", auth(ADMIN, { filename: `../emojis/${RENAMED}` }), 500);

        expect(res).toBe(NO_RESPONSE);
        expect(emojiFiles()).toEqual([RENAMED]);
    });

    test("emoji managers can delete an emoji", async () => {
        const res = await emit(socket, "deleteEmoji", auth(ADMIN, { filename: RENAMED }));

        expect(res.type).toBe("success");
        expect(emojiFiles()).toEqual([]);

        const list = await emit(socket, "getEmojis", auth(USER));
        expect((list.data ?? []).some(emoji => emoji.filename.startsWith(HASH))).toBe(false);
    });

    test("deleting a missing emoji reports an error", async () => {
        const res = await emit(socket, "deleteEmoji", auth(ADMIN, { filename: RENAMED }));
        expect(res.type).toBe("error");
    });
});
