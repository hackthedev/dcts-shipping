let closeVoiceSettings;

document.addEventListener("pagechange", e => {
    closeVoiceSettings?.();
    closeVoiceSettings = null;

    if (e.detail.page === "voip") initVoiceSettingsPanel();
});

window.addEventListener("pagehide", () => closeVoiceSettings?.());

function initVoiceSettingsPanel() {
    const mic = document.getElementById("vc-mic");
    const echo = document.getElementById("vc-mic-echoCancellation");
    const noise = document.getElementById("vc-mic-noiseSuppression");
    const save = document.getElementById("vc-save");
    const test = document.getElementById("vc-test");
    const audio = document.getElementById("vc-loopback");
    const devices = navigator.mediaDevices;

    const settings = VoIP.getMicSettings();
    echo.checked = settings.echoCancellation;
    noise.checked = settings.noiseSuppression;

    let deviceId = settings.deviceId;
    let refresh = 0;

    function getSettings() {
        return {
            deviceId,
            echoCancellation: echo.checked,
            noiseSuppression: noise.checked
        };
    }

    async function renderMicOptions() {
        const request = ++refresh;
        let inputs = [];

        try {
            const list = await devices.enumerateDevices();
            inputs = list.filter(device => device.kind === "audioinput" && device.deviceId);
        } catch (error) {
            console.warn("Could not list microphones:", error);
        }

        if (!mic.isConnected || request !== refresh) return;

        mic.replaceChildren(new Option("System Default", ""));

        for (const input of inputs) {
            mic.add(new Option(input.label || "Microphone", input.deviceId));
        }

        if (deviceId && !inputs.some(input => input.deviceId === deviceId)) {
            mic.add(new Option("Selected microphone (unavailable)", deviceId));
        }

        mic.value = deviceId;
    }

    function stopTest() {
        if (!audio.srcObject) return;

        audio.pause();
        audio.srcObject.getTracks().forEach(track => track.stop());
        audio.srcObject = null;
        test.textContent = "Mic Test";
    }

    test.onclick = async () => {
        if (audio.srcObject) return stopTest();

        test.disabled = true;

        try {
            const stream = await devices.getUserMedia({
                audio: VoIP.getMicCaptureOptions(getSettings())
            });

            if (!mic.isConnected) {
                stream.getTracks().forEach(track => track.stop());
                return;
            }

            audio.srcObject = stream;
            await audio.play();
            test.textContent = "Stop Test";
            renderMicOptions();
        } catch (error) {
            stopTest();
            showSystemMessage({title: "Could not start microphone test", text: error.message, type: "error"});
        } finally {
            test.disabled = false;
        }
    };

    save.onclick = () => {
        try {
            const values = getSettings();

            for (const key in values) {
                localStorage.setItem("settings.vc.mic." + key, values[key]);
            }

            save.disabled = true;
            showSystemMessage({title: "Saved settings!", type: "success"});
        } catch (error) {
            showSystemMessage({title: "Could not save voice settings", text: error.message, type: "error"});
        }
    };

    mic.onchange = () => {
        deviceId = mic.value;
        stopTest();
        save.disabled = false;
    };

    echo.onchange = noise.onchange = () => {
        stopTest();
        save.disabled = false;
    };

    document.getElementById("vc-refresh").onclick = renderMicOptions;
    devices?.addEventListener("devicechange", renderMicOptions);

    closeVoiceSettings = () => {
        devices?.removeEventListener("devicechange", renderMicOptions);
        stopTest();
    };

    renderMicOptions();
}
