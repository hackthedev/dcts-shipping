import {afterEach, describe, expect, test} from "bun:test";
import {loadScript} from "./setup.js";
import fs from "fs";

describe("[Frontend] Voice settings", () => {
    loadScript("../../public/js/core/voip.js", "VoIP");
    loadScript("../../public/settings/account/page/voip/voip.js", "initVoiceSettingsPanel");

    const devices = window.navigator.mediaDevices;
    const showMessage = window.showSystemMessage;
    const panel = fs.readFileSync(new URL("../../public/settings/account/page/voip/voip.html", import.meta.url), "utf8");

    afterEach(() => {
        document.dispatchEvent(new window.CustomEvent("pagechange", {detail: {page: "general"}}));
        window.navigator.mediaDevices = devices;
        window.showSystemMessage = showMessage;
        document.getElementById("vc-settings")?.remove();

        for (const key of Object.keys(VoIP.getMicSettings())) {
            window.localStorage.removeItem("settings.vc.mic." + key);
        }
        window.localStorage.removeItem("settings.vc.volume.42:user");
    });

    test("refresh keeps the selected mic and saving works without opening a stream", async () => {
        window.showSystemMessage = () => {};
        window.navigator.mediaDevices = new window.EventTarget();
        window.navigator.mediaDevices.enumerateDevices = async () => [
            {kind: "audioinput", deviceId: "usb", label: "USB microphone"}
        ];

        document.body.innerHTML = panel;
        initVoiceSettingsPanel();
        await Bun.sleep(0);

        const select = document.getElementById("vc-mic");
        select.value = "usb";
        select.dispatchEvent(new window.Event("change"));
        document.getElementById("vc-mic-echoCancellation").click();

        window.navigator.mediaDevices.dispatchEvent(new window.Event("devicechange"));
        await Bun.sleep(0);
        expect(select.value).toBe("usb");

        document.getElementById("vc-save").click();
        expect(VoIP.getMicSettings()).toEqual({
            deviceId: "usb", echoCancellation: false, noiseSuppression: true
        });
    });

    test("a channel bitrate change updates the live sender and future mic tracks", async () => {
        const call = new VoIP("ws://localhost");
        const publishDefaults = {audioPreset: {maxBitrate: 128000}};
        let applied;

        const sender = {
            getParameters: () => ({encodings: [{maxBitrate: 128000}]}),
            setParameters: params => applied = params.encodings[0].maxBitrate
        };

        call.room = {options: {publishDefaults}};
        call._micPub = {track: {sender}};

        await call.setVoiceBitrate(160);
        expect(applied).toBe(160000);
        expect(publishDefaults.audioPreset.maxBitrate).toBe(160000);
    });

    test("muting a participant survives reconnecting without muting their screen", async () => {
        const call = new VoIP("ws://localhost");
        await call.setVcVolume("42", false, 0);

        const nextCall = new VoIP("ws://localhost");
        expect(nextCall.getVolume("42", false)).toBe(0);
        expect(nextCall.getVolume("42", true)).toBe(100);
    });
});
