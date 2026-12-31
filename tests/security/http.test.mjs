import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { isSafePluginName } from "../../modules/sockets/routes/plugins.mjs";
import {
    ADMIN, CHANNEL_PRIVATE, CHANNEL_VOICE, MOD, USER,
    baseUrl, removeFixtures, seedFixtures
} from "./helpers.mjs";

function memberHeaders(member) {
    return { "x-member-id": member.id, "x-member-token": member.token };
}

async function post(path, body = {}, headers = {}) {
    return await fetch(`${baseUrl()}${path}`, {
        method: "POST",
        headers: { "Content-Type": "application/json", ...headers },
        body: JSON.stringify(body)
    });
}

function tokenBody(member, channelId, extra = {}) {
    return { roomName: channelId, channelId, participantName: member.name, memberId: member.id, token: member.token, ...extra };
}

function jwtPayload(jwt) {
    return JSON.parse(Buffer.from(jwt.split(".")[1], "base64url").toString("utf8"));
}

beforeAll(() => {
    seedFixtures();
});

afterAll(async () => {
    await removeFixtures();
});

describe("Plugin endpoints", () => {
    test("listing needs a login", async () => {
        const res = await fetch(`${baseUrl()}/plugins/list`);
        expect(res.status).toBe(403);
    });

    test("actions need a login", async () => {
        for (const action of ["install", "uninstall", "update"]) {
            const res = await post(`/plugin/some-plugin/${action}`);
            expect([action, res.status]).toEqual([action, 403]);
        }
    });

    test("a member id header without token is not enough", async () => {
        const res = await post(`/plugin/some-plugin/uninstall`, {}, { "x-member-id": ADMIN.id });
        expect(res.status).toBe(403);
    });

    test("a wrong token is rejected", async () => {
        const res = await post(`/plugin/some-plugin/uninstall`, {}, { "x-member-id": ADMIN.id, "x-member-token": USER.token });
        expect(res.status).toBe(403);
    });

    test("members without the plugin permission are rejected", async () => {
        const res = await fetch(`${baseUrl()}/plugins/list`, { headers: memberHeaders(MOD) });
        expect(res.status).toBe(403);
    });

    test("administrators can list plugins", async () => {
        const res = await fetch(`${baseUrl()}/plugins/list`, { headers: memberHeaders(ADMIN) });
        expect(res.status).toBe(200);
    });

    test("path traversal in the plugin name is rejected", async () => {
        for (const name of ["..%2Fconfigs", "..%5Cconfigs", "%2E%2E", "a%2F..%2F..%2Fconfigs"]) {
            const res = await post(`/plugin/${name}/uninstall`, {}, memberHeaders(ADMIN));
            expect([name, res.status === 200]).toEqual([name, false]);
        }
    });

    test("isSafePluginName only accepts plain folder names", () => {
        for (const name of ["my-plugin", "plugin_1", "Plugin.v2", "plugin@2"]) expect([name, isSafePluginName(name)]).toEqual([name, true]);
        for (const name of ["..", "../configs", "a/b", "a\\b", "", ".hidden", "@scope", "a..b", null, undefined, 5]) {
            expect([name, isSafePluginName(name)]).toEqual([name, false]);
        }
    });
});

describe("LiveKit token endpoint", () => {
    test("needs a login", async () => {
        const res = await post("/token", { roomName: CHANNEL_VOICE, channelId: CHANNEL_VOICE, participantName: "Guest" });
        expect(res.status).toBe(401);
    });

    test("a wrong member token is rejected", async () => {
        const res = await post("/token", tokenBody(USER, CHANNEL_VOICE, { token: ADMIN.token }));
        expect(res.status).toBe(401);
    });

    test("the room has to match the channel", async () => {
        const res = await post("/token", tokenBody(USER, CHANNEL_VOICE, { roomName: CHANNEL_PRIVATE }));
        expect(res.status).toBe(403);
    });

    test("channels without access are rejected", async () => {
        const res = await post("/token", tokenBody(USER, CHANNEL_PRIVATE));
        expect(res.status).toBe(403);
    });

    test("the token identity is the authenticated member", async () => {
        const res = await post("/token", tokenBody(USER, CHANNEL_VOICE, { participantName: ADMIN.name }));
        expect(res.status).toBe(200);

        const {token, bitrate} = await res.json();
        expect(bitrate).toBe(128);

        const payload = jwtPayload(token);
        expect(payload.sub).toBe(USER.id);
        expect(payload.video.room).toBe(CHANNEL_VOICE);
    });
});
