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

    async function refresh(button) {
        const status = await request("status");
        button.dataset.linked = status?.linked === true ? "1" : "0";
        button.textContent = status?.linked ? `Discord: ${status.username}` : "Link Discord";
        button.title = status?.linked ? "Click to unlink your Discord account" : "Link your Discord account";
    }

    async function onClick(button) {
        if (button.dataset.linked === "1") {
            if (!confirm("Unlink your Discord account?")) return;
            await request("unlink");
            notify("Discord Bridge", "Your Discord account was unlinked.");
            return refresh(button);
        }

        const result = await request("code");
        if (result?.error) return notify("Discord Bridge", result.error);

        try {
            await navigator.clipboard.writeText(result.command);
        } catch {
        }

        notify("Discord Bridge", `Send "${result.command}" to the bridge bot on Discord within 10 minutes.`, 60000);
    }

    const button = document.createElement("button");
    button.id = "discord-bridge-link";
    button.style.cssText = "position:fixed;right:12px;bottom:12px;z-index:50;padding:6px 10px;border:none;border-radius:6px;background:#5865f2;color:#fff;font-size:12px;cursor:pointer;opacity:.85;";
    button.addEventListener("click", () => onClick(button));
    button.addEventListener("mouseenter", () => refresh(button));
    document.body.appendChild(button);
    refresh(button);
})();
