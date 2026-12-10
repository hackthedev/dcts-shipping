import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {afterAll, beforeAll, describe, expect, test} from "bun:test";
import {
    CaddyManager,
    validateCaddyDomain,
} from "../../modules/functions/init/caddyManager.mjs";

let directory;
let caddyfilePath;
let manager;

beforeAll(() => {
    directory = fs.mkdtempSync(path.join(os.tmpdir(), "dcts-caddy-"));
    caddyfilePath = path.join(directory, "Caddyfile");
    fs.writeFileSync(caddyfilePath, "");
    manager = new CaddyManager({
        enabled: true,
        caddyfilePath,
    });
    manager.available = true;
});

afterAll(() => {
    fs.rmSync(directory, {recursive: true, force: true});
});

describe("Caddy domain validation", () => {
    test("accepts hostnames and normalizes case", () => {
        expect(validateCaddyDomain("Chat.Example.org")).toBe("chat.example.org");
        expect(validateCaddyDomain("*.example.org")).toBe("*.example.org");
    });

    test("rejects schemes, paths and route injection", () => {
        expect(() => validateCaddyDomain("https://example.org")).toThrow();
        expect(() => validateCaddyDomain("example.org/chat")).toThrow();
        expect(() => validateCaddyDomain("example.org {")).toThrow();
    });
});

describe("Per-server Caddy routes", () => {
    test("writes an isolated route for each server", async () => {
        await manager.syncServer({
            id: "server-a",
            url: "a.example.org",
            port: 3001,
        }, {reload: false});
        await manager.syncServer({
            id: "server-b",
            url: "b.example.org",
            port: 3002,
        }, {reload: false});

        const first = await manager.getServerRoute("server-a");
        const second = await manager.getServerRoute("server-b");
        const file = fs.readFileSync(caddyfilePath, "utf8");

        expect(first).toContain("a.example.org");
        expect(first).toContain("reverse_proxy 127.0.0.1:3001");
        expect(second).toContain("b.example.org");
        expect(second).toContain("reverse_proxy 127.0.0.1:3002");
        expect(file).toContain("# BEGIN-dcts:server-server-a");
        expect(file).toContain("# BEGIN-dcts:server-server-b");
    });

    test("updates the target port without duplicating the route", async () => {
        await manager.syncServer({
            id: "server-a",
            url: "new.example.org",
            port: 3101,
        }, {reload: false});

        const route = await manager.getServerRoute("server-a");
        const file = fs.readFileSync(caddyfilePath, "utf8");

        expect(route).toContain("new.example.org");
        expect(route).toContain("reverse_proxy 127.0.0.1:3101");
        expect(file.match(/# BEGIN-dcts:server-server-a/g)).toHaveLength(1);
    });

    test("localhost removes only the selected route", async () => {
        await manager.syncServer({
            id: "server-a",
            url: "localhost",
            port: 3101,
        }, {reload: false});

        expect(await manager.getServerRoute("server-a")).toBeNull();
        expect(await manager.getServerRoute("server-b")).not.toBeNull();
    });
});
