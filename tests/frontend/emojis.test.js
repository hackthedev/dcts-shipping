import {afterAll, describe, expect, spyOn, test} from "bun:test";
import fs from "fs";
import {getDefaultEmojis} from "../../modules/functions/Emoji.mjs";
import {loadScript} from "./setup.js";

describe("[Frontend] Emoji picker", () => {
    const userManager = window.UserManager;
    const socket = window.socket;
    const loader = window.ElementLoader;
    const requestFrame = window.requestAnimationFrame;
    const decode = window.HTMLImageElement.prototype.decode;

    afterAll(() => {
        window.UserManager = userManager;
        window.socket = socket;
        window.ElementLoader = loader;
        window.requestAnimationFrame = requestFrame;
        window.HTMLImageElement.prototype.decode = decode;
        document.querySelector("#emoji-box-container")?.remove();
        window.localStorage.removeItem("emoji-skin-tone");
        window.localStorage.removeItem("emoji-color");
    });

    loadScript("../../public/js/core/purify.js", "DOMPurify");
    loadScript("../../public/js/libs/chat-tools/ChatTools.js", "ChatTools");
    loadScript("../../public/js/core/ChatManager.js", "ChatManager");
    loadScript("../../public/js/libs/icons/Icons.js", "Icon");
    loadScript("../../public/js/core/Client.js", "Client");
    loadScript("../../public/js/emojis.js", "getEmojis", [
        "fetchEmojis", "getGifs", "closeEmojiBox", "extractEmojiDetails", "text2Emoji", "getPreferredEmoji", "createGifEntry", "initGifEmbed",
        "getSavedGifs", "syncSavedGifs"
    ]);

    test("loaded icons stay hidden until the whole emoji picker is ready", () => {
        const picker = document.createElement("div");
        picker.style.visibility = "hidden";
        picker.innerHTML = '<img class="emoji-group-icon"><img class="emoji"><img data-ignore-img-error>';
        document.body.appendChild(picker);

        const listeners = spyOn(document, "addEventListener");
        ChatManager.registerImageErrorListener();
        const handlers = listeners.mock.calls.slice();
        listeners.mockRestore();

        try {
            for (const image of picker.querySelectorAll("img")) {
                image.dispatchEvent(new window.Event("load"));
                expect(window.getComputedStyle(image).visibility).toBe("hidden");
            }
            picker.style.visibility = "";
            expect(window.getComputedStyle(picker.firstElementChild).visibility).toBe("visible");

            const optional = picker.lastElementChild;
            optional.dispatchEvent(new window.Event("error"));
            expect(optional.style.visibility).toBe("hidden");
            optional.dispatchEvent(new window.Event("load"));
            expect(optional.style.visibility).toBe("");
        } finally {
            for (const args of handlers) document.removeEventListener(...args);
            picker.remove();
        }
    });

    test("GIF visibility and blur are independent for each category", () => {
        const settings = ChatManager.Settings.getOptions("media");
        const sensitive = {fileHash: "a", isSensitive: true};
        const nsfw = {fileHash: "b", isNSFW: true};

        expect(window.createGifEntry(sensitive, settings)).toBeNull();
        expect(window.createGifEntry(nsfw, settings)).toBeNull();

        settings.enableSensitiveGifs.value = true;
        expect(window.createGifEntry(sensitive, settings).querySelector(".notice").textContent).toBe("Sensitive");
        expect(window.createGifEntry(nsfw, settings)).toBeNull();

        settings.enableNSFWGifs.value = true;
        settings.blurSensitiveGifs.value = false;
        expect(window.createGifEntry(sensitive, settings).querySelector(".notice")).toBeNull();
        expect(window.createGifEntry(nsfw, settings).querySelector(".notice").textContent).toBe("NSFW");
    });

    test("the default list matches the local SVGs without duplicate variants", () => {
        const directory = new URL("../../public/img/default_emojis/", import.meta.url);
        const files = fs.readdirSync(directory).filter(file => file.endsWith(".svg"));
        const originals = getDefaultEmojis().flatMap(group => group.emojis);
        const emojis = originals.flatMap(emoji => [emoji, ...(emoji.variants ?? [])]);
        const codes = new Set(files.map(file => file.replace(".svg", "").replaceAll("-fe0f", "")));

        expect(emojis.length).toBe(codes.size);
        expect(emojis.every(emoji => codes.delete(emoji.code.replaceAll("-fe0f", "")))).toBe(true);
        expect(emojis.find(emoji => emoji.name === "heart").code).toBe("2764-fe0f");
        expect(originals.find(emoji => emoji.code === "1f44d").variants.length).toBe(5);
        expect(originals.find(emoji => emoji.code === "1f91d").variants.length).toBe(25);
        expect(originals.find(emoji => emoji.name === "heart").variants.some(emoji => emoji.name === "blue_heart")).toBe(true);
        expect(originals.some(emoji => /-1f3f[b-f]/.test(emoji.code))).toBe(false);
    });

    test("only the approved GIF origin skips the media proxy", () => {
        const gif = "https://gifs.dcts.community/upload/abcd_preview";
        expect(ChatManager.proxyUrl(gif)).toBe(gif);
        expect(ChatManager.proxyUrl(encodeURIComponent(gif))).toBe(gif);
        expect(ChatManager.proxyUrl("/img/default_pfp.png")).toBe("/img/default_pfp.png");

        for (const other of [
            "https://gifs.dcts.community.example.org",
            "https://gifs.dcts.community@example.org",
            "https://gifs.dcts.community:8443",
            "http://gifs.dcts.community",
            "https://another.example.org",
            "http://localhost.example.org"
        ]) {
            const url = other + "/upload/abcd_preview";
            expect(ChatManager.proxyUrl(url)).toBe("/proxy?url=" + encodeURIComponent(url));
        }
    });

    test("the chat loads at the top and the picker loads at the bottom", async () => {
        const chat = document.createElement("div");
        const picker = document.createElement("div");
        Object.defineProperty(picker, "scrollHeight", {value: 800});
        Object.defineProperty(picker, "clientHeight", {value: 300});

        let messages = 0;
        let pages = 0;
        await ChatManager.registerMessageInfiniteLoad(chat, () => messages++);
        await ChatManager.registerMessageInfiniteLoad(picker, () => pages++, "bottom");

        for (const element of [chat, picker]) {
            element.scrollTop = 500;
            element.dispatchEvent(new window.Event("scroll"));
        }

        expect(messages).toBe(0);
        expect(pages).toBe(1);

        for (const element of [chat, picker]) {
            element.scrollTop = 0;
            element.dispatchEvent(new window.Event("scroll"));
        }

        expect(messages).toBe(1);
        expect(pages).toBe(1);
    });

    test("stars save GIFs per user and never send a message", async () => {
        document.body.innerHTML = `
            <div id="emoji-box-container">
                <div id="emoji-box-header-container"></div>
                <div id="emoji-entry-container"></div>
                <div id="gif-entry-container"></div>
            </div>
        `;
        let userId = 42;
        const search = spyOn(window, "queryGifSearch").mockResolvedValue({
            gifs: [{fileHash: "cat", title: "Happy cat"}, {fileHash: "dog", title: "Dog"}],
            hasMore: false
        });
        const send = spyOn(window, "sendGif").mockImplementation(() => {});
        window.UserManager = {getID: () => userId};
        window.ElementLoader = {start() {}, stop() {}, setValue() {}};
        window.requestAnimationFrame = callback => callback();
        window.HTMLImageElement.prototype.decode = async function () {
            Object.defineProperty(this, "naturalWidth", {value: 160});
            Object.defineProperty(this, "naturalHeight", {value: 120});
        };

        try {
            await window.getGifs();
            expect(document.querySelector(".gif-upload").disabled).toBe(false);
            expect(document.querySelector("#gif-searchbar .gif-upload + .gif-saved svg")).not.toBeNull();
            const icon = document.createElement("span");
            icon.innerHTML = Icon.display("star");
            expect(document.querySelector("#gif-searchbar .gif-saved svg").isEqualNode(icon.firstChild)).toBe(true);
            const star = document.querySelector(".gif-entry-wrapper .gif-upload + .gif-star");
            expect(star.getAttribute("aria-pressed")).toBe("false");
            star.click();
            expect(star.getAttribute("aria-pressed")).toBe("true");
            expect(send).not.toHaveBeenCalled();
            window.closeEmojiBox();

            userId = 43;
            await window.getGifs();
            await document.querySelector(".gif-saved").onclick();
            expect(document.querySelector(".gif-empty")).not.toBeNull();
            window.closeEmojiBox();

            userId = 42;
            await window.getGifs();
            expect(document.querySelector(".gif-star").getAttribute("aria-pressed")).toBe("true");
            const saved = document.querySelector(".gif-saved");
            await saved.onclick();
            expect(document.querySelectorAll(".gif-entry")).toHaveLength(1);
            const input = document.getElementById("gif-searchbar-input");
            input.value = "dog";
            await input.oninput();
            expect(document.querySelectorAll(".gif-entry")).toHaveLength(0);
            input.value = "CAT";
            await input.oninput();
            expect(search).toHaveBeenCalledTimes(3);
            document.querySelector(".gif-entry").click();
            expect(send).toHaveBeenCalledWith("https://gifs.dcts.community/upload/cat");
            document.querySelector(".gif-star").click();
            expect(document.querySelector(".gif-empty")).not.toBeNull();
            expect(send).toHaveBeenCalledTimes(1);
            await saved.onclick();
            expect(document.querySelector(".gif-star").getAttribute("aria-pressed")).toBe("false");
        } finally {
            search.mockRestore();
            send.mockRestore();
            window.closeEmojiBox();
            window.localStorage.removeItem("savedGifs.42");
            window.UserManager = userManager;
            window.ElementLoader = loader;
            window.requestAnimationFrame = requestFrame;
            window.HTMLImageElement.prototype.decode = decode;
        }
    });

    test("GIF embeds share stars with the picker and keep external GIFs behind the proxy", () => {
        window.UserManager = {getID: () => 42};
        const url = "https://gifs.dcts.community/upload/" + "f".repeat(64);
        const external = "https://example.com/cat.gif?size=2";
        try {
            document.body.replaceChildren();
            for (const source of [url, url + ".gif", external, "https://example.com/pic.png"]) {
                const image = document.createElement("img");
                image.dataset.originalUrl = source;
                document.body.appendChild(image);
                window.initGifEmbed(image);
                window.initGifEmbed(image);
            }
            const stars = document.querySelectorAll(".gif-embed .gif-star");
            expect(stars).toHaveLength(3);
            expect(document.querySelectorAll(".gif-embed .gif-upload + .gif-star")).toHaveLength(3);
            stars[0].click();
            expect(stars[1].getAttribute("aria-pressed")).toBe("true");
            stars[1].click();
            expect(stars[0].getAttribute("aria-pressed")).toBe("false");
            stars[2].click();
            const saved = JSON.parse(window.localStorage.getItem("savedGifs.42"));
            expect(saved).toHaveLength(1);
            const entry = window.createGifEntry(saved[0], ChatManager.Settings.getOptions("media"));
            expect(entry.querySelector("img").getAttribute("src")).toBe("/proxy?url=" + encodeURIComponent(external));
        } finally {
            window.localStorage.removeItem("savedGifs.42");
            window.UserManager = userManager;
        }
    });

    test("saved GIFs are synced with the desktop client", async () => {
        const gifz = "https://gifs.dcts.community/upload/" + "a".repeat(64);
        const hosted = "https://gifs.example.com/upload/" + "b".repeat(64);
        const upload = "https://other.example.com/upload/" + "c".repeat(64);
        const stored = new Map([
            [gifz, {url: gifz, fileHash: "a".repeat(64), isNSFW: true}],
            [hosted, {url: hosted, fileHash: "b".repeat(64), host: "gifs.example.com"}],
            [upload, {url: upload}]
        ]);
        const urls = key => [...window.getSavedGifs(key).keys()];
        const save = (key, url) => window.localStorage.setItem(key, JSON.stringify([...window.getSavedGifs(key).values(), {url}]));
        window.UserManager = {getID: () => 42};

        try {
            save("savedGifs.42", "https://example.com/local.gif");
            await window.syncSavedGifs("savedGifs.42");
            expect(urls("savedGifs.42")).toEqual(["https://example.com/local.gif"]);

            let onRead;
            window.dcts = {
                GetStoredFavGifs: async () => {
                    const gifs = [...stored.values()];
                    onRead?.();
                    return gifs;
                },
                StoreFavGif: async (url, gif) => { stored.set(url, {...gif, url}); },
                DeleteFavGif: async url => { stored.delete(url); }
            };

            // both sides get what they're missing
            await window.syncSavedGifs("savedGifs.42");
            expect(urls("savedGifs.42")).toEqual(["https://example.com/local.gif", gifz, hosted, upload]);
            expect([...stored.keys()]).toEqual([gifz, hosted, upload, "https://example.com/local.gif"]);
            expect(window.getSavedGifs("savedGifs.42").get(gifz).isNSFW).toBe(true);

            // a gif that was removed on another server is removed here too
            stored.delete(upload);
            save("savedGifs.42", "https://example.com/new.gif");
            await window.syncSavedGifs("savedGifs.42");
            expect(urls("savedGifs.42")).toEqual(["https://example.com/local.gif", gifz, hosted, "https://example.com/new.gif"]);
            expect(stored.has("https://example.com/new.gif")).toBe(true);

            // the star itself updates the client
            document.body.innerHTML = `<img data-original-url="https://example.com/new.gif">`;
            window.initGifEmbed(document.querySelector("img"));
            const star = document.querySelector(".gif-star");
            expect(star.getAttribute("aria-pressed")).toBe("true");
            star.click();
            await window.syncSavedGifs("savedGifs.42");
            expect(stored.has("https://example.com/new.gif")).toBe(false);
            star.click();
            star.click();
            star.click();
            await window.syncSavedGifs("savedGifs.42");
            expect(stored.has("https://example.com/new.gif")).toBe(true);
            expect(urls("savedGifs.42")).toContain("https://example.com/new.gif");

            // removing a gif while a sync is running
            onRead = () => {
                onRead = null;
                star.click();
            };
            await window.syncSavedGifs("savedGifs.42");
            expect(urls("savedGifs.42")).not.toContain("https://example.com/new.gif");
            await window.syncSavedGifs("savedGifs.42");
            expect(stored.has("https://example.com/new.gif")).toBe(false);
            expect(urls("savedGifs.42")).not.toContain("https://example.com/new.gif");

            // a failing client doesn't lose anything
            const error = spyOn(window.console, "error").mockImplementation(() => {});
            window.dcts.GetStoredFavGifs = async () => { throw new Error("offline"); };
            await window.syncSavedGifs("savedGifs.42");
            error.mockRestore();
            expect(urls("savedGifs.42")).toHaveLength(3);
        } finally {
            delete window.dcts;
            document.body.replaceChildren();
            window.localStorage.removeItem("savedGifs.42");
            window.UserManager = userManager;
        }
    });

    test("GIF uploads send once, respect moderation and stop on channel changes", async () => {
        document.body.innerHTML = `
            <div id="emoji-box-container">
                <div id="emoji-box-header-container"></div>
                <div id="emoji-entry-container"></div>
                <div id="gif-entry-container"></div>
            </div>
        `;
        const search = spyOn(window, "queryGifSearch").mockResolvedValue({gifs: []});
        let channel = "chat";
        const originalSend = window.sendMessageToServer;
        const originalNotice = window.showSystemMessage;
        const notices = [];
        window.showSystemMessage = notice => notices.push(notice);
        const messages = [];
        window.sendMessageToServer = async (...args) => {
            messages.push(args);
            return true;
        };
        const hash = "a".repeat(64);
        const path = "/upload/" + hash;
        const progressUpdates = [];
        const attachment = spyOn(ChatManager, "uploadFile").mockImplementation(async (files, type, options) => {
            options.onProgress(70);
            return {ok: true, path, ext: "gif"};
        });
        window.UserManager = {
            getID: () => 42, getUsername: () => "test", getPFP: () => "",
            getGroup: () => "0", getCategory: () => "1", getChannel: () => channel
        };
        window.ElementLoader = {
            start() {}, stop() {},
            setValue(element, value) {
                if (element.classList.contains("gif-upload-progress")) progressUpdates.push(value);
            }
        };
        const originalRequest = window.XMLHttpRequest;
        const create = window.URL.createObjectURL;
        const revoke = window.URL.revokeObjectURL;
        window.URL.createObjectURL = () => "blob:test";
        let released = 0;
        window.URL.revokeObjectURL = () => released++;
        const requests = [];
        window.XMLHttpRequest = class {
            upload = {};
            open(method, url) {
                this.method = method;
                this.url = url;
            }
            send(body) {
                this.body = body;
                requests.push(this);
            }
            abort() {
                this.aborted = true;
            }
            respond(status, response) {
                this.status = status;
                this.response = response;
                return this.onload();
            }
        };

        try {
            await window.getGifs();
            const form = document.querySelector(".gif-upload-form");
            document.querySelector(".gif-upload").click();
            expect(form.hidden).toBe(false);
            const submit = form.querySelector("button[type=submit]");
            expect(submit.textContent).toBe("Upload & Send");
            const status = form.querySelector("[role=status]");
            const file = new window.File(["gif"], "cat.gif", {type: "image/gif"});
            const drop = file => form.ondrop({preventDefault() {}, stopPropagation() {}, dataTransfer: {files: [file]}});
            drop(new window.File(["text"], "test.txt"));
            expect(submit.disabled).toBe(true);

            drop(file);
            const input = form.querySelector("input[type=text]");
            const press = key => input.dispatchEvent(new window.KeyboardEvent("keydown", {key, bubbles: true, cancelable: true}));
            input.value = " Cat ";
            expect(press("Enter")).toBe(false);
            expect(input.value).toBe("");
            input.value = "CAT";
            press("Enter");
            expect(form.querySelector(".gif-tags small").textContent).toBe("1 / 20");
            input.value = "test";
            press("Enter");
            press("Backspace");
            expect(form.querySelectorAll(".gif-tags button")).toHaveLength(1);
            form.querySelector(".gif-tags button").click();
            expect(form.querySelector(".gif-tags small").textContent).toBe("0 / 20");
            input.value = "cat";
            press("Enter");
            input.value = "a&b";
            expect(requests).toHaveLength(0);
            submit.click();
            submit.click();
            expect(requests).toHaveLength(1);
            const request = requests[0];
            expect(request.method).toBe("POST");
            expect(request.url.href).toBe("https://gifs.dcts.community/upload?tags=cat%2Ca%26b");
            expect(request.body).toBe(file);
            request.upload.onprogress({lengthComputable: true, loaded: 2, total: 4});
            const progress = form.querySelector("[role=progressbar]");
            expect(progress.hidden).toBe(false);
            expect(progress.getAttribute("aria-valuenow")).toBe("50");
            expect(progressUpdates.at(-1)).toBe(50);
            expect(status.textContent).toContain("50%");
            request.respond(429, {ok: false, error: "Upload limit reached"});
            expect(status.textContent).toBe("Upload limit reached");
            expect(progress.hidden).toBe(true);
            expect(submit.disabled).toBe(false);

            for (const result of [{status: "blocked"}, {status: "approved", hash: "../bad"}]) {
                drop(file);
                submit.click();
                await requests.at(-1).respond(200, {ok: true, hash, ...result});
                expect(status.textContent).toContain("isn’t available");
            }

            drop(file);
            submit.click();
            channel = "other";
            await requests.at(-1).respond(200, {ok: true, hash, status: "approved"});
            expect(status.textContent).toContain("Channel changed");
            expect(messages).toHaveLength(0);
            expect(attachment).not.toHaveBeenCalled();
            channel = "chat";

            drop(file);
            submit.click();
            await requests.at(-1).respond(200, {ok: true, hash, exists: true, status: "approved", path: "//other.example"});
            expect(messages).toEqual([[42, "test", "", "https://gifs.dcts.community/upload/" + hash, true, {standalone: true}]]);
            expect(attachment).not.toHaveBeenCalled();
            expect(released).toBe(5);
            expect(notices[0].title).toBe("Already uploaded to GiFz");

            async function startUpload() {
                await window.getGifs();
                document.querySelector("#gif-searchbar .gif-upload").click();
                const current = document.querySelector(".gif-upload-form");
                current.ondrop({preventDefault() {}, stopPropagation() {}, dataTransfer: {files: [file]}});
                current.querySelector("button[type=submit]").click();
                return requests.at(-1);
            }

            const pending = await startUpload();
            await pending.respond(200, {ok: true, hash, status: "pending"});
            expect(attachment.mock.calls[0][0]).toEqual([file]);
            expect(progressUpdates).toContain(70);
            expect(messages[1][3]).toBe(window.location.origin + path);

            const cancelled = await startUpload();
            window.closeEmojiBox();
            expect(cancelled.aborted).toBe(true);
            await cancelled.respond(200, {ok: true, hash, status: "approved"});
            expect(messages).toHaveLength(2);
            expect(released).toBe(7);

            await window.getGifs({fileHash: hash});
            document.querySelector(".gif-back").click();
            document.querySelector("#gif-searchbar .gif-upload").click();
            expect(document.querySelector(".gif-upload-form button[type=submit]").textContent).toBe("Upload & Send");
            window.closeEmojiBox();

            for (const status of ["pending", "approved"]) {
                const picker = document.getElementById("emoji-box-container");
                picker.style.display = "flex";
                await window.getGifs({fileHash: hash});
                const embed = document.querySelector(".gif-upload-form");
                expect(embed.hidden).toBe(false);
                expect(embed.querySelector(".gif-attachment-note").hidden).toBe(true);
                embed.ondrop({preventDefault() {}, stopPropagation() {}, dataTransfer: {files: [file]}});
                const upload = embed.querySelector("button[type=submit]");
                expect(upload.textContent).toBe("Upload");
                upload.click();
                expect(requests.at(-1).body).toBe(file);
                await requests.at(-1).respond(429, {ok: false, error: "Upload limit reached"});
                expect(picker.style.display).toBe("flex");
                expect(embed.querySelector("[role=status]").textContent).toBe("Upload limit reached");
                upload.click();
                const exists = status === "approved";
                await requests.at(-1).respond(200, {ok: true, hash, status, exists});
                expect(picker.style.display).toBe("none");
                expect(embed.isConnected).toBe(false);
                expect(notices.at(-1).title).toBe(exists ? "Already uploaded to GiFz" : "Uploaded to GiFz");
                expect(notices.at(-1).text).toBe(status === "pending" ? "Awaiting approval." : "");
                expect(messages).toHaveLength(2);
                expect(attachment).toHaveBeenCalledTimes(1);
            }
        } finally {
            search.mockRestore();
            attachment.mockRestore();
            window.sendMessageToServer = originalSend;
            window.showSystemMessage = originalNotice;
            window.XMLHttpRequest = originalRequest;
            window.URL.createObjectURL = create;
            window.URL.revokeObjectURL = revoke;
            window.UserManager = userManager;
            window.ElementLoader = loader;
        }
    });

    test("scrolling past filtered or repeated GIFs reaches the next page", async () => {
        document.body.innerHTML = `
            <div id="emoji-box-container">
                <div id="emoji-box-header-container"></div>
                <div id="emoji-entry-container"></div>
                <div id="gif-entry-container"></div>
            </div>
        `;
        const pages = [["first"], [], ["first"], ["second", "third"]];
        const search = spyOn(window, "queryGifSearch").mockImplementation(async (query, page) => ({
            gifs: pages[page].map(fileHash => ({fileHash})),
            hasMore: page < pages.length - 1
        }));
        window.UserManager = {getID: () => 42};
        window.ElementLoader = {start() {}, stop() {}, setValue() {}};
        window.requestAnimationFrame = callback => callback();
        window.HTMLImageElement.prototype.decode = async function () {
            Object.defineProperty(this, "naturalWidth", {value: 160});
            Object.defineProperty(this, "naturalHeight", {value: 120});
        };

        try {
            await window.getGifs();
            const results = document.querySelector(".gif-entries-scroll");
            expect(results.querySelectorAll(".gif-entry")).toHaveLength(1);
            results.scrollTop = 1;
            results.dispatchEvent(new window.Event("scroll"));
            for (let i = 0; i < 100 && results.infiniteLoad; i++) await Bun.sleep(5);
            expect(search.mock.calls.map(args => args[1])).toEqual([0, 1, 2, 3]);
            expect(results.querySelectorAll(".gif-entry")).toHaveLength(3);
            expect(results.infiniteLoad).toBeNull();
        } finally {
            window.closeEmojiBox();
            search.mockRestore();
            window.UserManager = userManager;
            window.ElementLoader = loader;
            window.requestAnimationFrame = requestFrame;
            window.HTMLImageElement.prototype.decode = decode;
        }
    });

    test("scrolling loads more images and search includes unloaded emojis", async () => {
        document.body.innerHTML = `
            <div id="emoji-box-container">
                <div id="emoji-box-header-container"></div>
                <div id="emoji-entry-container"></div>
                <div id="gif-entry-container"></div>
            </div>
        `;

        const hash = "a".repeat(64);
        const progress = [];

        window.requestAnimationFrame = callback => callback();
        window.ElementLoader = {
            start(header, options) {
                progress.push(options.value);
            },
            setValue(header, value) {
                progress.push(value);
            },
            stop() {}
        };

        window.UserManager = {getID: () => 1, getToken: () => "test"};
        window.socket = {
            connected: true,
            emit(event, member, callback) {
                if (event === "searchGif") {
                    const gifs = Array.from({length: 30}, (_, fileHash) => ({fileHash: String(fileHash)}));
                    const start = member.page * 20;
                    return callback({gifs: gifs.slice(start, start + 20), hasMore: member.page === 0});
                }

                if (member.includeDefaults) {
                    return callback({defaults: structuredClone(getDefaultEmojis()), data: []});
                }

                callback({data: [{filename: `0/${hash}_banana.png`}]});
            }
        };

        let selected;
        window.HTMLImageElement.prototype.decode = () => new Promise(() => {});

        const opened = getEmojis(emoji => selected = emoji);
        const picker = document.querySelector("#emoji-box-container");
        expect(picker.style.visibility).toBe("");
        expect(document.activeElement).toBe(picker.querySelector(".emoji-search-input"));
        await opened;

        const firstImage = picker.querySelector(".emoji-entry img");
        expect(firstImage.classList.contains("loaded")).toBe(false);
        firstImage.dispatchEvent(new window.Event("load"));
        expect(firstImage.classList.contains("loaded")).toBe(true);

        const content = document.querySelector(".emoji-group-content");
        const firstPage = content.children.length;
        expect(firstPage).toBeGreaterThan(0);

        content.scrollTop = 1;
        content.dispatchEvent(new window.Event("scroll"));
        await Bun.sleep(0);
        expect(content.children.length).toBeGreaterThan(firstPage);

        const input = document.querySelector(".emoji-search-input");
        input.value = "blue heart";
        await input.oninput();
        expect(content.querySelector("img").getAttribute("src")).toBe("/img/default_emojis/1f499.svg");

        input.value = "🇦🇹";
        await input.oninput();
        expect(content.children.length).toBe(1);
        expect(content.scrollTop).toBe(0);

        let finishPage;
        let previews = new Promise(resolve => finishPage = resolve);

        window.HTMLImageElement.prototype.decode = function () {
            Object.defineProperty(this, "naturalWidth", {value: 160});
            Object.defineProperty(this, "naturalHeight", {value: 120});
            return previews;
        };

        const firstGifs = window.getGifs();
        const gifs = document.querySelector(".gif-entries-scroll");
        await Bun.sleep(0);
        expect(gifs.childElementCount).toBe(0);

        finishPage();
        await firstGifs;
        await Bun.sleep(0);
        expect(gifs.querySelector(".gif-entries").style.opacity).toBe("1");
        expect(gifs.textContent).not.toContain("Loading...");
        expect(progress).toHaveLength(21);
        expect(progress[0]).toBe(0);
        expect(progress[10]).toBe(50);
        expect(progress[20]).toBe(100);
        expect(gifs.querySelectorAll("img").length).toBe(20);
        const preview = gifs.querySelector("img");
        expect(preview.src).toBe("https://gifs.dcts.community/upload/0_preview");
        expect(gifs.querySelector("img").dataset.proxied).toBe("1");
        expect(gifs.querySelector("img").dataset.originalUrl).toBe("https://gifs.dcts.community/upload/0");

        previews = new Promise(resolve => finishPage = resolve);
        gifs.scrollTop = 1;
        const nextPage = gifs.infiniteLoad();
        gifs.dispatchEvent(new window.Event("scroll"));
        await Bun.sleep(0);
        expect(gifs.querySelectorAll("img").length).toBe(20);

        finishPage();
        await nextPage;
        expect(gifs.querySelectorAll(".gif-column").length).toBe(2);
        expect(gifs.querySelectorAll("img").length).toBe(30);
        expect(gifs.querySelectorAll("img[src$='_preview']").length).toBe(30);
        expect(progress.slice(21)).toHaveLength(11);
        expect(gifs.infiniteLoad).toBeNull();

        const sendGif = spyOn(window, "sendGif").mockImplementation(() => {});
        gifs.querySelector("img[data-original-url$='/20']").click();
        expect(sendGif).toHaveBeenCalledWith("https://gifs.dcts.community/upload/20");
        sendGif.mockRestore();

        await getEmojis();
        await window.getGifs();
        expect(document.querySelector(".gif-entry")).toBe(preview);

        await getEmojis();
        content.firstElementChild.click();
        expect(selected.code).toBe("1f1e6-1f1f9");
        expect(selected.default).toBe(true);

        await getEmojis(emoji => selected = emoji);
        const search = document.querySelector(".emoji-search-input");
        search.value = "thumbsup";
        await search.oninput();

        const entry = document.querySelector(".emoji-entry");
        expect(document.querySelectorAll(".emoji-entry").length).toBe(1);

        const contextMenu = new window.MouseEvent("contextmenu", {bubbles: true, cancelable: true});
        entry.querySelector("img").dispatchEvent(contextMenu);
        expect(contextMenu.defaultPrevented).toBe(false);
        expect(document.querySelector(".emoji-variants")).toBeNull();

        await entry.showVariants();

        const variants = document.querySelectorAll(".emoji-variants button");
        expect(variants.length).toBe(6);
        variants[3].click();
        expect(selected.code).toBe("1f44d-1f3fd");
        expect(selected.default).toBe(true);
        expect(window.localStorage.getItem("emoji-skin-tone")).toBe("1f3fd");
        expect(await window.text2Emoji(":1f44d-1f3ff:")).toContain("1f44d-1f3ff.svg");

        await getEmojis(emoji => selected = emoji);
        const reopened = document.querySelector(".emoji-search-input");
        reopened.value = "wave";
        await reopened.oninput();
        document.querySelector(".emoji-entry").click();
        expect(selected.code).toBe("1f44b-1f3fd");

        await getEmojis(emoji => selected = emoji);
        const hearts = document.querySelector(".emoji-search-input");
        hearts.value = "heart";
        await hearts.oninput();
        await document.querySelector(".emoji-entry").showVariants();
        document.querySelector('.emoji-variants button[title="blue_heart"]').click();
        expect(window.localStorage.getItem("emoji-color")).toBe("blue");

        const originals = getDefaultEmojis().flatMap(group => group.emojis);
        function preferred(code) {
            return window.getPreferredEmoji(originals.find(emoji => emoji.code === code)).code;
        }

        expect(preferred("1f534")).toBe("1f535");
        expect(preferred("1f7e5")).toBe("1f7e6");
        expect(preferred("1f34e")).toBe("1f34e");
        expect(preferred("1f44f")).toBe("1f44f-1f3fd");
        expect(preferred("1f9d1-200d-1f91d-200d-1f9d1")).toBe("1f9d1-1f3fd-200d-1f91d-200d-1f9d1-1f3fd");

        await window.fetchEmojis();
        await getEmojis(emoji => selected = emoji);
        expect(document.querySelector(".emoji-entry").showVariants).toBeUndefined();
        document.querySelector(".emoji-entry").click();
        expect(window.extractEmojiDetails(selected)).toEqual([hash, "banana"]);
        expect(await window.text2Emoji(":1f1e6-1f1f9:")).toContain("1f1e6-1f1f9.svg");
    });
});
