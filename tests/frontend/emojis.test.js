import {afterAll, describe, expect, test} from "bun:test";
import fs from "fs";
import {getDefaultEmojis} from "../../modules/functions/Emoji.mjs";
import {loadScript} from "./setup.js";

describe("[Frontend] Emoji picker", () => {
    const userManager = window.UserManager;
    const socket = window.socket;
    const decode = window.HTMLImageElement.prototype.decode;

    afterAll(() => {
        window.UserManager = userManager;
        window.socket = socket;
        window.HTMLImageElement.prototype.decode = decode;
        document.querySelector("#emoji-box-container")?.remove();
        window.localStorage.removeItem("emoji-skin-tone");
        window.localStorage.removeItem("emoji-color");
    });

    loadScript("../../public/js/core/purify.js", "DOMPurify");
    loadScript("../../public/js/libs/chat-tools/ChatTools.js", "ChatTools");
    loadScript("../../public/js/emojis.js", "getEmojis", [
        "fetchEmojis", "getGifs", "closeEmojiBox", "extractEmojiDetails", "text2Emoji", "getPreferredEmoji"
    ]);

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

    test("scrolling loads more images and search includes unloaded emojis", async () => {
        document.body.innerHTML = `
            <div id="emoji-box-container">
                <div id="emoji-entry-container"></div>
                <div id="gif-entry-container"></div>
            </div>
        `;

        const hash = "a".repeat(64);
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
        await content.onscroll();
        expect(content.children.length).toBeGreaterThan(firstPage);

        const input = document.querySelector(".emoji-search-input");
        input.value = "blue heart";
        await input.oninput();
        expect(content.querySelector("img").getAttribute("src")).toBe("/img/default_emojis/1f499.svg");

        input.value = "🇦🇹";
        await input.oninput();
        expect(content.children.length).toBe(1);
        expect(content.scrollTop).toBe(0);

        await window.getGifs();
        const gifs = document.querySelector(".gif-entries-scroll");
        expect(gifs.querySelectorAll("img").length).toBe(20);
        gifs.scrollTop = 1;
        await gifs.onscroll();
        expect(gifs.querySelectorAll("img").length).toBe(30);
        expect(gifs.onscroll).toBeNull();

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
