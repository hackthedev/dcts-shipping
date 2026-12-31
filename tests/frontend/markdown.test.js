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

    test("new and old upload responses produce the same video link", async () => {
        const original = window.fetch;
        const user = window.UserManager;
        const path = "/upload/" + "a".repeat(64);
        window.UserManager = {getID: () => 42, getToken: () => "test"};
        try {
            for (const result of [{path, ext: "mp4"}, {path: path + ".mp4"}]) {
                window.fetch = async () => ({json: async () => ({ok: true, ...result})});
                const file = new File(["video"], "movie.mp4");
                const upload = await ChatManager.uploadFile([file], "upload", {onProgress() {}});
                expect(upload.path).toBe(path);
                expect(upload.ext).toBe("mp4");
            }
        } finally {
            window.UserManager = user;
            window.fetch = original;
        }
    });

    test("local hash links use the content type and only GIFs get GIF actions", async () => {
        const original = window.fetch;
        const user = window.UserManager;
        window.UserManager = {getID: () => 42};
        try {
            for (const [id, mime, tag] of [["a", "video/mp4", "VIDEO"], ["b", "image/gif", "IMG"], ["c", "image/png", "IMG"]]) {
                const url = window.location.origin + "/upload/" + id.repeat(64);
                window.fetch = async (target, options) => {
                    expect(target).toBe(url);
                    expect(options.method).toBe("HEAD");
                    return new Response(null, {headers: {"Content-Type": mime}});
                };
                const element = await render(url);
                expect(element.tagName).toBe(tag);
                expect(element.dataset.originalUrl).toBe(url);
                if (tag === "IMG") {
                    window.initGifEmbed(element);
                    expect(!!element.parentElement.querySelector(".gif-upload")).toBe(mime === "image/gif");
                }
                window.localStorage.removeItem("uploadType_" + url);
            }
        } finally {
            window.UserManager = user;
            window.fetch = original;
        }
    });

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
