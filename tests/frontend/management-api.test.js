import {describe, expect, test} from "bun:test";
import {loadScript} from "./setup.js";

loadScript(
    "../../public/management/api.js",
    "ManagementApi",
    ["ManagementApiError", "parseJsonValue", "parseJsonObject"],
);

const {
    ManagementApiError,
    parseJsonValue,
    parseJsonObject,
} = window;

describe("[Frontend] Management API client", () => {
    test("parses JSON values and requires objects where needed", () => {
        expect(window.eval(`parseJsonValue('["::1"]', "IPs")`)).toEqual(["::1"]);
        expect(window.eval(`parseJsonObject('{"enabled":true}', "Settings")`))
            .toEqual({enabled: true});
        expect(() => window.eval(`parseJsonObject("[1,2]", "Settings")`)).toThrow();
    });

    test("sends the bearer token and JSON body", async () => {
        let captured;
        const api = new ManagementApi("session-token", {
            fetchImpl: async (url, options) => {
                captured = {url, options};
                return Response.json({ok: true});
            },
        });

        const result = await api.updateServer("server-a", {name: "Test"});

        expect(result).toEqual({ok: true});
        expect(captured.url).toBe("/management/api/servers/server-a");
        expect(captured.options.method).toBe("PATCH");
        expect(captured.options.headers.Authorization).toBe("Bearer session-token");
        expect(JSON.parse(captured.options.body)).toEqual({name: "Test"});
    });

    test("returns null for an empty successful response", async () => {
        const api = new ManagementApi("session-token", {
            fetchImpl: async () => new Response(null, {status: 204}),
        });

        expect(await api.deleteServer("0")).toBeNull();
    });

    test("turns API errors into ManagementApiError", async () => {
        const api = new ManagementApi("session-token", {
            fetchImpl: async () => Response.json({
                error: {
                    code: "last_administrator",
                    message: "At least one administrator must remain assigned",
                },
            }, {status: 409}),
        });

        try {
            await api.getServer("0");
            throw new Error("Expected the request to fail");
        } catch (error) {
            expect(error).toBeInstanceOf(ManagementApiError);
            expect(error.status).toBe(409);
            expect(error.code).toBe("last_administrator");
        }
    });

    test("builds encoded member and role endpoints", async () => {
        const urls = [];
        const api = new ManagementApi("session-token", {
            fetchImpl: async url => {
                urls.push(url);
                return Response.json([]);
            },
        });

        await api.getMember("server-a", "123456789012");
        await api.getRole("server-a", "role-1");
        await api.getMembers("server-a", {includeSystem: true});

        expect(urls).toEqual([
            "/management/api/servers/server-a/members/123456789012",
            "/management/api/servers/server-a/roles/role-1",
            "/management/api/servers/server-a/members?includeSystem=true",
        ]);
    });

    test("sends management access settings through the same-origin proxy", async () => {
        let captured;
        const api = new ManagementApi("session-token", {
            fetchImpl: async (url, options) => {
                captured = {url, options};
                return Response.json({ipWhitelist: ["127.0.0.1"]});
            },
        });

        await api.updateManagementSettings(["127.0.0.1", "203.0.113.10"]);

        expect(captured.url).toBe("/management/api/management");
        expect(captured.options.method).toBe("PATCH");
        expect(JSON.parse(captured.options.body)).toEqual({
            ipWhitelist: ["127.0.0.1", "203.0.113.10"],
        });
    });

    test("loads permission definitions for the role editor", async () => {
        let capturedUrl;
        const api = new ManagementApi("session-token", {
            fetchImpl: async url => {
                capturedUrl = url;
                return Response.json({administrator: {type: "checkbox"}});
            },
        });

        const result = await api.getPermissions();

        expect(capturedUrl).toBe("/management/api/permissions");
        expect(result.administrator.type).toBe("checkbox");
    });

    test("clears a member public key via the dedicated endpoint", async () => {
        let captured;
        const api = new ManagementApi("session-token", {
            fetchImpl: async (url, options) => {
                captured = {url, options};
                return Response.json({member: {publicKey: null}});
            },
        });

        await api.clearMemberPublicKey("server-a", "123456789012");

        expect(captured.url)
            .toBe("/management/api/servers/server-a/members/123456789012/public-key");
        expect(captured.options.method).toBe("DELETE");
    });
});
