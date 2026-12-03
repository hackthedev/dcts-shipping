(() => {
    function request(action) {
        return new Promise(resolve => {
            socket.emit("discordBridgeLink", {id: UserManager.getID(), token: UserManager.getToken(), action}, resolve);
        });
    }

    function notify(title, text, duration = 6000) {
        if (typeof showSystemMessage === "function") {
            showSystemMessage({title, text, icon: "info", type: "neutral", duration});
        } else {
            alert(`${title}\n${text}`);
        }
    }

    async function onClick(button) {
        const result = await request("code");
        if (result?.error) return notify("Discord Bridge", result.error);

        notify("Discord Bridge", `Send "${result.command}" to the bridge bot on Discord within 10 minutes.`, 60000);
    }

    const button = document.createElement("button");
    button.id = "discord-bridge-link";
    button.addEventListener("click", () => onClick(button));
    document.body.appendChild(button);
})();
