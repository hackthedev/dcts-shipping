import {describe, expect, test} from "bun:test";
import {loadScript} from "./setup.js";

describe("[Frontend] Markdown embeds", () => {
    loadScript("../../public/js/core/purify.js", "DOMPurify");
    loadScript("../../public/js/libs/chat-tools/ChatTools.js", "ChatTools");
    loadScript("../../public/js/core/ChatManager.js", "ChatManager");
    loadScript("../../public/js/libs/icons/Icons.js", "Icon");
    loadScript("../../public/js/emojis.js", "getGifFromUrl");
    loadScript("../../public/js/markdown.js", "markdown");

    async function render(url, media, meta = {}) {
        const storage = window.localStorage;
        storage.setItem("mediaType_cache_" + url, media);
        storage.setItem("urlMetaJson_" + url, JSON.stringify({meta}));
        try {
            const result = await window.markdown(url, "msg-42");
            const wrapper = document.createElement("div");
            wrapper.innerHTML = ChatTools.Sanitize.forRender(result.message);
            return wrapper.firstElementChild;
        } finally {
            storage.removeItem("mediaType_cache_" + url);
            storage.removeItem("urlMetaJson_" + url);
        }
    }

    test("media embeds preserve original and proxied URLs without global escape helpers", async () => {
        for (const media of ["image", "audio", "video"]) {
            const url = "https://example.com/file?price=$&size=2&amp;name=test";
            const element = await render(url, media);
            expect(element.dataset.mediaType).toBe(media);
            expect(element.dataset.originalUrl).toBe(url);
            expect(element.getAttribute("src")).toBe("/proxy?url=" + encodeURIComponent(url));
        }
    });

    test("links keep their query string and strip markup from preview text", async () => {
        const url = "https://example.com/page?a=1&copy=2";
        const link = await render(url, "link");
        expect(link.getAttribute("href")).toBe(url);
        expect(link.textContent.trim()).toBe(url);

        const preview = await render(url, "link", {title: "<b>Title</b>", description: "<i>Details</i>"});
        expect(preview.querySelector("a").dataset.originalUrl).toBe(url);
        expect(preview.querySelector(".title").innerHTML.trim()).toBe("Title");
        expect(preview.querySelector(".description").innerHTML.trim()).toBe("Details");
    });
});
