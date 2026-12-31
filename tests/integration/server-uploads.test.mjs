import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import crypto from "crypto";
import fs from "fs";
import { serverconfig } from "../../modules/functions/init/config.mjs";
import {
    ADMIN, DEFAULT_ROLE, MOD, ROLE_HELPER, USER,
    removeFixtures, seedFixtures
} from "../security/helpers.mjs";
import { memberHeaders, pngBytes, randomHex, request } from "./server-helpers.mjs";
import {
    getActiveServerId,
    getServerEmojiDirectory,
    getServerUploadDirectory,
    getSetting, setSetting,
} from "../../modules/functions/servers.mjs";

const testServerId = getActiveServerId();
const uploadDir = getServerUploadDirectory(testServerId);
const emojiDir = getServerEmojiDirectory(testServerId);
const uploadPrefix = `secup${randomHex(8)}`;
const storageFullLimitMb = 10 / (1024 * 1024); // ten bytes

const hashes = [];
let counter = 0;
let emojiDirExisted = false;
let emojisBefore = [];
let uploadLimitBefore;

function sha256(buffer) {
    return crypto.createHash("sha256").update(buffer).digest("hex");
}

function fileId() {
    counter += 1;
    return `${uploadPrefix}${counter}`;
}

function remember(buffer) {
    const hash = sha256(buffer);
    hashes.push(hash);
    return hash;
}

function ownFiles(dir = uploadDir) {
    if (!fs.existsSync(dir)) return [];
    return fs.readdirSync(dir).filter(file => file.startsWith(uploadPrefix) || hashes.some(hash => file.startsWith(hash)));
}

function removeOwnFiles() {
    for (const dir of [uploadDir, emojiDir]) {
        for (const file of ownFiles(dir)) fs.unlinkSync(`${dir}/${file}`);
    }
}

async function upload(body, { member = null, name = "sec.png", id = fileId(), chunk = 0, total = 1, headers = {} } = {}) {
    const res = await request("/upload", {
        method: "POST",
        headers: {
            "x-file-name": encodeURIComponent(name),
            "x-chunk-index": String(chunk),
            "x-total-chunks": String(total),
            "x-file-id": id,
            ...(member ? memberHeaders(member) : {}),
            ...headers
        },
        body
    });
    return { status: res.status, body: await res.json() };
}

beforeAll(() => {
    seedFixtures();
    uploadLimitBefore = getSetting("maxUploadStorageMb");
    emojiDirExisted = fs.existsSync(emojiDir);
    emojisBefore = emojiDirExisted ? fs.readdirSync(emojiDir).sort() : [];
});

afterAll(async () => {
    await setSetting("maxUploadStorageMb", uploadLimitBefore);
    removeOwnFiles();
    await removeFixtures();
});

describe("File upload", () => {
    test("members can upload an image and download it again", async () => {
        const content = pngBytes();
        const hash = remember(content);
        const res = await upload(content, { member: USER });

        expect(res.status).toBe(200);
        expect(res.body).toEqual({ ok: true, exists: false, hash, ext: "png", path: `/upload/${hash}` });
        expect(fs.readFileSync(`${uploadDir}/${hash}.png`).equals(content)).toBe(true);
        expect(ownFiles()).toEqual([`${hash}.png`]);

        const download = await request(res.body.path);
        expect(download.status).toBe(200);
        expect(download.headers.get("content-type")).toContain("image/png");
        expect(Buffer.from(await download.arrayBuffer()).equals(content)).toBe(true);
    });

    test("media players can request part of an upload", async () => {
        const content = Buffer.concat([
            Buffer.from("RIFF"), Buffer.from([36, 0, 0, 0]), Buffer.from("WAVE"),
            Buffer.from(randomHex(32))
        ]);
        const hash = remember(content);
        fs.writeFileSync(`${uploadDir}/${hash}.wav`, content);

        for (const suffix of ["", ".wav"]) {
            const res = await request(`/upload/${hash}${suffix}`, {headers: {Range: "bytes=12-19"}});

            expect(res.status).toBe(206);
            expect(res.headers.get("accept-ranges")).toBe("bytes");
            expect(res.headers.get("content-range")).toBe(`bytes 12-19/${content.length}`);
            expect(Buffer.from(await res.arrayBuffer())).toEqual(content.subarray(12, 20));
        }
    });

    test("uploading the same content again reuses the stored file", async () => {
        const content = pngBytes();
        const hash = remember(content);

        const first = await upload(content, { member: USER });
        const second = await upload(content, { member: ADMIN, name: "sec-copy.png" });

        expect(first.body.exists).toBe(false);
        expect(second.status).toBe(200);
        expect(second.body).toEqual({ ok: true, exists: true, hash, ext: "png", path: `/upload/${hash}` });
        expect(ownFiles().filter(file => file.startsWith(hash))).toEqual([`${hash}.png`]);
        expect(ownFiles().filter(file => file.startsWith(uploadPrefix))).toEqual([]);
    });

    test("files can be uploaded in chunks", async () => {
        const content = pngBytes(randomHex(4000));
        const hash = remember(content);
        const id = fileId();
        const half = Math.floor(content.length / 2);

        const first = await upload(content.subarray(0, half), { member: USER, id, chunk: 0, total: 2 });
        expect(first.status).toBe(200);
        expect(first.body).toEqual({ ok: true, part: true });
        expect(fs.existsSync(`${uploadDir}/${hash}.png`)).toBe(false);

        const second = await upload(content.subarray(half), { member: USER, id, chunk: 1, total: 2 });
        expect(second.status).toBe(200);
        expect(second.body).toEqual({ ok: true, exists: false, hash, ext: "png", path: `/upload/${hash}` });
        expect(fs.readFileSync(`${uploadDir}/${hash}.png`).equals(content)).toBe(true);
        expect(ownFiles().filter(file => file.startsWith(uploadPrefix))).toEqual([]);
    });

    test("text files are accepted through the extension fallback", async () => {
        const content = Buffer.from(`sec plain text ${randomHex(16)}`);
        const hash = remember(content);
        const res = await upload(content, { member: USER, name: "sec notes.txt" });

        expect(res.status).toBe(200);
        expect(res.body.path).toBe(`/upload/${hash}`);
        expect(res.body.ext).toBe("txt");
        expect(fs.readFileSync(`${uploadDir}/${hash}.txt`, "utf8")).toBe(content.toString());
    });

    test("unknown downloads return 404", async () => {
        const res = await request(`/upload/${randomHex(64)}.png`);
        expect(res.status).toBe(404);
    });
});

describe("Upload validation", () => {
    test("the upload headers are required", async () => {
        const content = pngBytes();
        const cases = [
            ["x-file-name", "missing_filename"],
            ["x-chunk-index", "missing_chunkIndex"],
            ["x-total-chunks", "missing_totalChunks"],
            ["x-file-id", "missing_fileId"]
        ];

        for (const [header, error] of cases) {
            const headers = {
                "x-file-name": "sec.png", "x-chunk-index": "0", "x-total-chunks": "1", "x-file-id": fileId(),
                ...memberHeaders(USER)
            };
            delete headers[header];

            const res = await request("/upload", { method: "POST", headers, body: content });
            expect([header, res.status, (await res.json()).error]).toEqual([header, 400, error]);
        }

        expect(fs.readdirSync(uploadDir).some(file => file.startsWith(sha256(content)))).toBe(false);
    });

    test("invalid file ids are rejected", async () => {
        const content = pngBytes();

        for (const id of ["short", "sec..%2F..%2Fescape", "sec id with spaces"]) {
            const res = await upload(content, { member: USER, id });
            expect([id, res.status, res.body.error]).toEqual([id, 400, "invalid_fileId"]);
        }

        expect(fs.readdirSync(uploadDir).some(file => file.startsWith(sha256(content)))).toBe(false);
    });

    test("file types that are not allowed are rejected", async () => {
        const text = Buffer.from(`sec executable ${randomHex(16)}`);
        const bitmap = Buffer.concat([Buffer.from("BM"), Buffer.alloc(64), Buffer.from(randomHex(16))]);

        const unknown = await upload(text, { member: USER, name: "sec.exe" });
        const disguised = await upload(bitmap, { member: USER, name: "sec.png" });

        expect(unknown.status).toBe(415);
        expect(disguised.status).toBe(415);
        expect(disguised.body.error).toContain("image/bmp");
        expect(fs.readdirSync(uploadDir).some(file => file.startsWith(sha256(text)) || file.startsWith(sha256(bitmap)))).toBe(false);
        expect(ownFiles().filter(file => file.startsWith(uploadPrefix))).toEqual([]);
    });

    test("the allowed types come from the server settings", async () => {
        const saved = getSetting("uploadFileTypes");
        const content = pngBytes();

        try {
            await setSetting("uploadFileTypes", { allowed: ["image/jpeg"], fallback: {} });
            const res = await upload(content, { member: USER });

            expect(res.status).toBe(415);
            expect(fs.readdirSync(uploadDir).some(file => file.startsWith(sha256(content)))).toBe(false);
        } finally {
            await setSetting("uploadFileTypes", saved);
        }
    });
});

describe("Upload limits", () => {
    test("uploads without a login are rejected", async () => {
        const content = pngBytes();
        const hash = sha256(content);

        const anonymous = await upload(content);
        const wrongToken = await upload(content, { headers: { "x-member-id": ADMIN.id, "x-member-token": USER.token } });

        expect([anonymous.status, anonymous.body.ok]).toEqual([413, false]);
        expect([wrongToken.status, wrongToken.body.ok]).toEqual([413, false]);
        expect(fs.readdirSync(uploadDir).some(file => file.startsWith(hash))).toBe(false);

        const download = await request(`/upload/${hash}.png`);
        expect(download.status).toBe(404);

        removeOwnFiles();
    });

    test("the upload size limit of the member roles is enforced", async () => {
        const roles = serverconfig.serverroles;
        const saved = [DEFAULT_ROLE, ROLE_HELPER].map(id => [id, roles[id].permissions.maxUpload]);
        const tooLarge = pngBytes(randomHex(64).repeat(16400));
        const allowed = pngBytes(randomHex(64).repeat(8000));
        const allowedHash = remember(allowed);

        try {
            roles[DEFAULT_ROLE].permissions.maxUpload = 1;
            roles[ROLE_HELPER].permissions.maxUpload = 1;

            expect(tooLarge.length).toBeGreaterThan(1024 * 1024);
            expect(allowed.length).toBeLessThan(1024 * 1024);

            const rejected = await upload(tooLarge, { member: USER });
            expect(rejected.status).toBe(413);
            expect(rejected.body).toEqual({ ok: false, error: "file_too_large" });
            expect(fs.readdirSync(uploadDir).some(file => file.startsWith(sha256(tooLarge)))).toBe(false);

            const accepted = await upload(allowed, { member: USER });
            expect(accepted.status).toBe(200);
            expect(fs.statSync(`${uploadDir}/${allowedHash}.png`).size).toBe(allowed.length);
        } finally {
            for (const [id, value] of saved) {
                if (value === undefined) delete roles[id].permissions.maxUpload;
                else roles[id].permissions.maxUpload = value;
            }
            removeOwnFiles();
        }
    });

    test("the size limit also applies across chunks", async () => {
        const roles = serverconfig.serverroles;
        const saved = [DEFAULT_ROLE, ROLE_HELPER].map(id => [id, roles[id].permissions.maxUpload]);
        const content = pngBytes(randomHex(64).repeat(16400));
        const id = fileId();
        const half = Math.floor(content.length / 2);

        try {
            roles[DEFAULT_ROLE].permissions.maxUpload = 1;
            roles[ROLE_HELPER].permissions.maxUpload = 1;

            const first = await upload(content.subarray(0, half), { member: USER, id, chunk: 0, total: 2 });
            const second = await upload(content.subarray(half), { member: USER, id, chunk: 1, total: 2 });

            expect(first.body).toEqual({ ok: true, part: true });
            expect(second.status).toBe(413);
            expect(fs.readdirSync(uploadDir).some(file => file.startsWith(sha256(content)))).toBe(false);
        } finally {
            for (const [id, value] of saved) {
                if (value === undefined) delete roles[id].permissions.maxUpload;
                else roles[id].permissions.maxUpload = value;
            }
            removeOwnFiles();
        }
    });

    test("uploads are refused when the storage is full", async () => {
        const saved = {
            maxUploadStorageMb: getSetting("maxUploadStorageMb"),
        };
        const existing = pngBytes();
        const blocked = pngBytes();
        remember(existing);

        try {
            expect((await upload(existing, { member: USER })).status).toBe(200);

            await setSetting("maxUploadStorageMb", storageFullLimitMb);
            const res = await upload(blocked, { member: USER });

            expect(res.status).toBe(507);
            expect(res.body).toEqual({ ok: false, error: "storage_full" });
            expect(fs.readdirSync(uploadDir).some(file => file.startsWith(sha256(blocked)))).toBe(false);
        } finally {
            await setSetting("maxUploadStorageMb", saved.maxUploadStorageMb);
        }
    });
});

describe("Emoji upload permission", () => {
    function emojiFiles() {
        return fs.existsSync(emojiDir) ? fs.readdirSync(emojiDir).sort() : [];
    }

    test("members without manageEmojis cannot upload an emoji", async () => {
        const content = pngBytes();
        const hash = sha256(content);

        for (const member of [USER, MOD]) {
            const res = await upload(content, { member, name: "secemoji.png", headers: { "x-upload-type": "emoji" } });
            expect([member.name, res.status, res.body.ok]).toEqual([member.name, 403, false]);
        }

        expect(emojiFiles()).toEqual(emojisBefore);
        expect(fs.readdirSync(uploadDir).some(file => file.startsWith(hash))).toBe(false);
        expect(ownFiles().filter(file => file.startsWith(uploadPrefix))).toEqual([]);
    });

    test("emoji uploads need a valid login", async () => {
        const content = pngBytes();
        const hash = sha256(content);

        const anonymous = await upload(content, { name: "secemoji.png", headers: { "x-upload-type": "emoji" } });
        const wrongToken = await upload(content, {
            name: "secemoji.png",
            headers: { "x-upload-type": "emoji", "x-member-id": ADMIN.id, "x-member-token": USER.token }
        });
        const idOnly = await upload(content, { name: "secemoji.png", headers: { "x-upload-type": "emoji", "x-member-id": ADMIN.id } });

        expect(anonymous.status).toBe(403);
        expect(wrongToken.status).toBe(403);
        expect(idOnly.status).toBe(403);
        expect(emojiFiles()).toEqual(emojisBefore);
        expect(fs.readdirSync(uploadDir).some(file => file.startsWith(hash))).toBe(false);
    });

    test("the same member can still upload a normal file", async () => {
        const content = pngBytes();
        const hash = remember(content);
        const res = await upload(content, { member: USER, headers: { "x-upload-type": "upload" } });

        expect(res.status).toBe(200);
        expect(fs.existsSync(`${uploadDir}/${hash}.png`)).toBe(true);
        expect(emojiFiles()).toEqual(emojisBefore);
    });
});
