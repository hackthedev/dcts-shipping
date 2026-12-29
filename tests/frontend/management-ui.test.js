import fs from "fs";
import path from "path";
import {describe, expect, test} from "bun:test";

function loadManagementPage({fetchImpl = null} = {}) {
    const root = path.resolve(import.meta.dir, "../../public/management");
    const html = fs.readFileSync(path.join(root, "index.html"), "utf8");

    document.open();
    document.write(html);
    document.close();

    globalThis.Node = window.Node;
    globalThis.HTMLButtonElement = window.HTMLButtonElement;
    globalThis.sessionStorage = window.sessionStorage;
    globalThis.CSS = window.CSS;

    window.sessionStorage.clear();
    if (fetchImpl) window.fetch = fetchImpl;
    window.eval([
        fs.readFileSync(path.join(root, "api.js"), "utf8"),
        fs.readFileSync(path.join(root, "utils.js"), "utf8"),
        fs.readFileSync(path.join(root, "app.js"), "utf8"),
        fs.readFileSync(path.join(root, "views-settings.js"), "utf8"),
        fs.readFileSync(path.join(root, "views-overview.js"), "utf8"),
        fs.readFileSync(path.join(root, "views-members.js"), "utf8"),
        fs.readFileSync(path.join(root, "views-caddy.js"), "utf8"),
        fs.readFileSync(path.join(root, "dialogs.js"), "utf8"),
        fs.readFileSync(path.join(root, "main.js"), "utf8"),
    ].join("\n"));
}

function submitConnection(token) {
    document.querySelector("#apiTokenInput").value = token;
    document.querySelector("#connectionForm").dispatchEvent(
        new window.Event("submit", {bubbles: true, cancelable: true}),
    );
}

describe("[Frontend] Management interface", () => {
    test("loads the connection view with classic public scripts", () => {
        loadManagementPage();

        expect(document.querySelector("#connectionView").hidden).toBe(false);
        expect(document.querySelector("#managementApp").hidden).toBe(true);
        expect(document.querySelector("#apiUrlInput")).toBeNull();
        expect(document.querySelector("#apiTokenInput")).not.toBeNull();
        expect(document.querySelector(".brand-mark")).toBeNull();
        expect(window.eval("typeof ManagementApi")).toBe("function");
        expect(window.eval("typeof createElement")).toBe("function");
        expect(window.eval('createElement("div", null, "content").textContent'))
            .toBe("content");
        expect(window.eval('roleColor({info: {color: "#000"}})'))
            .toBe("#d1d5db");
    });

    test("shows a rejected token without leaving the page", async () => {
        loadManagementPage({
            fetchImpl: async function (url) {
                if (this !== window) throw new TypeError("Illegal invocation");
                if (String(url).endsWith("/health")) {
                    return Response.json({status: "ok", service: "dcts-management"});
                }
                return Response.json({
                    error: {code: "unauthorized", message: "A valid management token is required"},
                }, {status: 401});
            },
        });

        submitConnection("wrong-token");
        await new Promise(resolve => setTimeout(resolve, 20));

        expect(document.querySelector("#connectionStatus").textContent)
            .toBe("Token rejected. Copy the current Management API session token and try again.");
        expect(document.querySelector("#connectionView").hidden).toBe(false);
        expect(document.querySelector("#managementApp").hidden).toBe(true);
    });

    test("connects with a valid token and opens the management view", async () => {
        loadManagementPage({
            fetchImpl: async function (url) {
                if (this !== window) throw new TypeError("Illegal invocation");
                const pathname = String(url);
                if (pathname.endsWith("/health")) {
                    return Response.json({status: "ok", service: "dcts-management"});
                }
                if (pathname.endsWith("/session")) {
                    return Response.json({authenticated: true});
                }
                if (pathname.endsWith("/management")) {
                    return Response.json({
                        loopbackOnly: true,
                        ipWhitelist: ["127.0.0.1", "::1"],
                    });
                }
                if (pathname.endsWith("/permissions")) {
                    return Response.json({
                        readMessages: {
                            name: "Read Messages",
                            type: "checkbox",
                            category: ["serverRoles"],
                            description: "",
                        },
                    });
                }
                if (pathname.endsWith("/servers")) {
                    return Response.json([{
                        id: "0",
                        name: "Test server",
                        port: 2052,
                        url: "localhost",
                        runtime: {running: true, ready: true},
                    }]);
                }
                if (pathname.endsWith("/servers/0")) {
                    return Response.json({
                        id: "0",
                        name: "Test server",
                        description: "Testing",
                        port: 2052,
                        url: "localhost",
                        maxUploadStorageMb: 1024,
                        settings: {},
                    });
                }
                if (pathname.includes("/servers/0/members")) {
                    return Response.json(Array.from({length: 6}, (_, i) => ({
                        id: String(i),
                        name: `Member ${i}`,
                        joined: 1700000000000 + i,
                    })));
                }
                if (pathname.includes("/servers/0/roles")) {
                    return Response.json([]);
                }
                if (pathname.includes("/servers/0/caddy")) {
                    return Response.json({enabled: false, available: false});
                }
                return Response.json({}, {status: 404});
            },
        });

        submitConnection("valid-management-token");
        await new Promise(resolve => setTimeout(resolve, 20));

        expect(document.querySelector("#connectionStatus").textContent)
            .toBe("Connected to dcts-management.");
        expect(document.querySelector("#connectionView").hidden).toBe(true);
        expect(document.querySelector("#managementApp").hidden).toBe(false);
        expect(document.querySelector("#serverTitle").textContent).toBe("Test server");
        expect(document.querySelectorAll(".recent-member").length).toBe(5);
        expect(document.querySelector(".recent-member strong").textContent).toBe("Member 5");

        document.querySelector('[data-tab="members"]').click();

        const search = document.querySelector("#memberSearch");
        search.value = "Member 3";
        search.dispatchEvent(new window.Event("input"));
        expect(document.querySelectorAll(".member-row").length).toBe(1);

        document.querySelector('[data-tab="overview"]').click();
        document.querySelector(".recent-members header button").click();
        expect(document.querySelector("#memberSearch").value).toBe("");
        expect(document.querySelectorAll(".member-row").length).toBe(6);

        document.querySelector('[data-tab="settings"]').click();
        expect(document.querySelector("#serverSettingsForm .danger-zone").type).toBe("button");

        document.querySelector("#disconnectButton").click();
    });
});
