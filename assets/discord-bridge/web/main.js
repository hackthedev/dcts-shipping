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

})();
