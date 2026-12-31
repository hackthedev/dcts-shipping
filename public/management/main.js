function setActiveTab(tab) {
    state.activeTab = tab;
    dom.viewRoot.scrollTop = 0;
    renderCurrentView();
}

function startPolling() {
    stopPolling();
    state.pollTimer = setInterval(async () => {
        if (!state.api || state.refreshing || dom.appDialog.open || document.hidden) return;
        try {
            const servers = await state.api.getServers();
            const previousThread = selectedServerSummary()?.runtime?.threadId;
            state.servers = Array.isArray(servers) ? servers : [];

            renderServerList();
            renderServerHeader();

            const threadChanged = previousThread !== selectedServerSummary()?.runtime?.threadId;

            if (threadChanged && state.server && state.activeTab === "overview") {
                renderOverview();
            }

            setSyncState(`Updated ${new Date().toLocaleTimeString()}`);
        } catch (error) {
            handleApiError(error);
        }
    }, POLL_INTERVAL);
}

function stopPolling() {
    if (state.pollTimer) clearInterval(state.pollTimer);
    state.pollTimer = null;
}

function setTokenVisibility(reveal) {
    dom.apiTokenInput.type = reveal ? "text" : "password";
    dom.toggleTokenVisibility.textContent = reveal ? "Hide" : "Show";
    dom.toggleTokenVisibility.setAttribute(
        "aria-label",
        reveal ? "Hide session token" : "Show session token",
    );
}

dom.connectionForm.addEventListener("submit", connect);

dom.toggleTokenVisibility.addEventListener("click", () => {
    setTokenVisibility(dom.apiTokenInput.type === "password");
});

dom.connectionCancelButton.addEventListener("click", () => {
    if (!state.api) return;
    showManagementApp();
});

dom.serverMenu.addEventListener("click", () => {
    const expanded = dom.serverMenu.getAttribute("aria-expanded") === "true";
    dom.serverMenu.setAttribute("aria-expanded", String(!expanded));
});

dom.openCreateServerButton.addEventListener("click", () => {
    dom.serverMenu.setAttribute("aria-expanded", "false");
    openCreateServerDialog();
});

dom.refreshButton.addEventListener("click", () => refreshAll());
dom.openConnectionButton.addEventListener("click", () => {
    showConnectionView({cancelable: Boolean(state.api)});
});

dom.disconnectButton.addEventListener("click", () => disconnect());
dom.dialogCloseButton.addEventListener("click", closeDialog);
dom.appDialog.addEventListener("click", event => {
    if (event.target === dom.appDialog) closeDialog();
});

dom.tabs.addEventListener("click", event => {
    const tab = event.target.closest("[data-tab]");
    if (tab) setActiveTab(tab.dataset.tab);
});

dom.apiTokenInput.value = storageGet(STORAGE_TOKEN);
state.selectedServerId = storageGet(STORAGE_SELECTED_SERVER) || null;

if (dom.apiTokenInput.value) {
    connect();
} else {
    showConnectionView();
}
