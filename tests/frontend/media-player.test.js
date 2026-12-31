import {describe, expect, test} from "bun:test";
import {loadScript} from "./setup.js";

describe("[Frontend] Media player", () => {
    loadScript("../../public/js/core/MediaPlayer.js", "initMediaPlayer");

    for (const tag of ["video", "audio"]) {
        test(`${tag} only seeks when the slider is released`, () => {
            const container = document.createElement("div");
            const media = document.createElement(tag);

            container.appendChild(media);
            initMediaPlayer(media);

            const seek = container.querySelector(".seek-bar");
            expect(seek.disabled).toBe(true);

            Object.defineProperty(media, "duration", {value: 120});
            media.dispatchEvent(new window.Event("durationchange"));

            expect(seek.disabled).toBe(false);
            expect(container.querySelector(".duration").textContent).toBe("2:00");

            media.currentTime = 10;
            seek.value = 83;
            seek.dispatchEvent(new window.Event("input"));
            media.dispatchEvent(new window.Event("timeupdate"));

            expect(media.currentTime).toBe(10);
            expect(seek.valueAsNumber).toBe(83);
            expect(container.querySelector(".elapsed").textContent).toBe("1:23");

            seek.dispatchEvent(new window.Event("change"));
            expect(media.currentTime).toBe(83);
            expect(media.paused).toBe(true);

            seek.value = 15;
            seek.dispatchEvent(new window.Event("input"));
            seek.dispatchEvent(new window.Event("pointercancel"));

            expect(seek.valueAsNumber).toBe(83);
            expect(media.currentTime).toBe(83);
        });
    }
});
