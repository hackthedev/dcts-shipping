import { describe, expect, test } from "bun:test";
import { assertSafeUrl, isBlockedIp, resolveClientIp } from "../../modules/functions/network.mjs";

describe("Network helpers", () => {
    test("isBlockedIp blocks internal ranges", () => {
        const blocked = [
            "10.0.0.1", "127.0.0.1", "0.0.0.0", "169.254.169.254", "172.16.0.1", "172.31.255.255",
            "192.168.1.1", "100.64.0.1", "192.0.0.1", "198.18.0.1", "224.0.0.1", "255.255.255.255",
            "::1", "::", "fc00::1", "fd12::1", "fe80::1", "ff02::1", "::ffff:10.0.0.1", "[::1]"
        ];

        for (const ip of blocked) expect([ip, isBlockedIp(ip)]).toEqual([ip, true]);
    });

    test("isBlockedIp allows public addresses", () => {
        const allowed = ["8.8.8.8", "1.1.1.1", "172.15.0.1", "172.32.0.1", "100.63.0.1", "2606:4700:4700::1111", "::ffff:8.8.8.8"];

        for (const ip of allowed) expect([ip, isBlockedIp(ip)]).toEqual([ip, false]);
    });

    test("isBlockedIp rejects anything that is not an ip", () => {
        expect(isBlockedIp("localhost")).toBe(true);
        expect(isBlockedIp("")).toBe(true);
        expect(isBlockedIp(null)).toBe(true);
    });

    test("assertSafeUrl accepts public http urls", async () => {
        const parsed = await assertSafeUrl("https://8.8.8.8/image.png");
        expect(parsed.hostname).toBe("8.8.8.8");
    });

    test("assertSafeUrl rejects internal targets", async () => {
        const urls = [
            "http://127.0.0.1:2052/", "http://10.0.0.5/", "http://169.254.169.254/latest/meta-data",
            "http://[::1]/", "http://localhost/", "http://192.168.0.1:8080/admin"
        ];

        for (const url of urls) await expect(assertSafeUrl(url)).rejects.toThrow();
    });

    test("assertSafeUrl rejects other protocols and garbage", async () => {
        for (const url of ["file:///etc/passwd", "ftp://8.8.8.8/", "gopher://8.8.8.8/", "not a url", ""]) {
            await expect(assertSafeUrl(url)).rejects.toThrow();
        }
    });

    test("resolveClientIp ignores forwarded headers from public peers", () => {
        expect(resolveClientIp("203.0.113.9", { "x-forwarded-for": "1.2.3.4" })).toBe("203.0.113.9");
        expect(resolveClientIp("203.0.113.9", { "x-real-ip": "1.2.3.4" })).toBe("203.0.113.9");
        expect(resolveClientIp("::ffff:203.0.113.9", { "x-forwarded-for": "1.2.3.4" })).toBe("203.0.113.9");
    });

    test("resolveClientIp trusts forwarded headers from local proxies", () => {
        expect(resolveClientIp("127.0.0.1", { "x-forwarded-for": "1.2.3.4, 10.0.0.1" })).toBe("1.2.3.4");
        expect(resolveClientIp("::ffff:10.0.0.5", { "x-real-ip": "5.6.7.8" })).toBe("5.6.7.8");
        expect(resolveClientIp("172.20.0.2", {})).toBe("172.20.0.2");
    });

    test("resolveClientIp ignores forwarded values that are not an ip", () => {
        expect(resolveClientIp("10.0.0.5", { "x-forwarded-for": "<script>" })).toBe("10.0.0.5");
    });
});
