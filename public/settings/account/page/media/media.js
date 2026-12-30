document.addEventListener("pagechange", e => {
    if (e.detail.page !== "media") return;

    const container = document.getElementById("gif-settings");
    const settings = ChatManager.Settings.getOptions("media");

    for (const key in settings) {
        const option = settings[key];

        container.appendChild(JsonEditor.getSettingElement(
            option.value,
            option.title,
            "",
            value => ChatManager.Settings.set(key, value)
        ));
    }
});
