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
    loadScript("../../public/js/emojis.js", "getEmojis", [
        "fetchEmojis", "getGifs", "closeEmojiBox", "extractEmojiDetails", "text2Emoji", "getPreferredEmoji", "createGifEntry"
    ]);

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

        let selected, finishLoading;
        const loading = new Promise(resolve => finishLoading = resolve);
        window.HTMLImageElement.prototype.decode = () => loading;

        const opened = getEmojis(emoji => selected = emoji);
        const picker = document.querySelector("#emoji-box-container");
        expect(picker.style.visibility).toBe("hidden");
        finishLoading();
        await opened;
        expect(picker.style.visibility).toBe("");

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
