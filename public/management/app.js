const STORAGE_TOKEN = "dcts.management.token";
const STORAGE_SELECTED_SERVER = "dcts.management.selectedServer";
const POLL_INTERVAL = 15_000;

const state = {
    api: null,
    servers: [],
    selectedServerId: null,
    server: null,
    members: [],
    roles: [],
    caddy: null,
    management: null,
    permissions: {},
    activeTab: "overview",
    memberFilter: "",
    refreshing: false,
    busyCount: 0,
    pollTimer: null,
};

const dom = {
    connectionView: document.querySelector("#connectionView"),
    connectionForm: document.querySelector("#connectionForm"),
    connectionStatus: document.querySelector("#connectionStatus"),
    connectionCancelButton: document.querySelector("#connectionCancelButton"),
    connectButton: document.querySelector("#connectButton"),
    apiTokenInput: document.querySelector("#apiTokenInput"),
    toggleTokenVisibility: document.querySelector("#toggleTokenVisibility"),
    managementApp: document.querySelector("#managementApp"),
    serverList: document.querySelector("#serverList"),
    serverTitle: document.querySelector("#serverTitle"),
    serverMeta: document.querySelector("#serverMeta"),
    serverActions: document.querySelector("#serverActions"),
    tabs: document.querySelector("#tabs"),
    viewRoot: document.querySelector("#viewRoot"),
    syncState: document.querySelector("#syncState"),
    statusConnection: document.querySelector("#statusConnection"),
    statusServer: document.querySelector("#statusServer"),
    statusUpdated: document.querySelector("#statusUpdated"),
    progressBar: document.querySelector("#progressBar"),
    toastRegion: document.querySelector("#toastRegion"),
    appDialog: document.querySelector("#appDialog"),
    dialogEyebrow: document.querySelector("#dialogEyebrow"),
    dialogTitle: document.querySelector("#dialogTitle"),
    dialogBody: document.querySelector("#dialogBody"),
    dialogCloseButton: document.querySelector("#dialogCloseButton"),
    openCreateServerButton: document.querySelector("#openCreateServerButton"),
    refreshButton: document.querySelector("#refreshButton"),
    topRefreshButton: document.querySelector("#topRefreshButton"),
    openConnectionButton: document.querySelector("#openConnectionButton"),
    disconnectButton: document.querySelector("#disconnectButton"),
};

const missingElements = Object.entries(dom)
    .filter(([, element]) => !element)
    .map(([name]) => name);
if (missingElements.length > 0) {
    const message = `Management interface is incomplete: ${missingElements.join(", ")}`;
    console.error(message);
    document.body.textContent = message;
    throw new Error(message);
}

function storageGet(key, fallback = "") {
    try {
        return sessionStorage.getItem(key) ?? fallback;
    } catch {
        return fallback;
    }
}

function storageSet(key, value) {
    try {
        sessionStorage.setItem(key, value);
    } catch {
    }
}

function storageDelete(key) {
    try {
        sessionStorage.removeItem(key);
    } catch {
    }
}

function setConnectionStatus(message, tone = "") {
    dom.connectionStatus.textContent = message;
    dom.connectionStatus.className = `connection-status ${tone}`.trim();
}

function setSyncState(message) {
    dom.syncState.textContent = message;
    dom.statusUpdated.textContent = message;
}

function beginBusy() {
    state.busyCount += 1;
    dom.progressBar.classList.add("is-active");
}

function endBusy() {
    state.busyCount = Math.max(0, state.busyCount - 1);
    if (state.busyCount === 0) {
        dom.progressBar.classList.remove("is-active");
    }
}

function hint(tone, title, message) {
    const labels = {
        note: "NOTE",
        info: "INFO",
        warning: "WARNING",
        error: "ERROR",
    };
    return createElement(
        "div",
        {className: `notice ${tone}`},
        createElement("span", {
            className: "notice-label",
            text: labels[tone] ?? "NOTE",
        }),
        createElement("div", null,
            createElement("strong", {text: title}),
            createElement("p", {text: message}),
        ),
    );
}

function toast(message, tone = "info", duration = 4_500) {
    const close = createElement("button", {
        className: "toast-close",
        text: "×",
        attrs: {"aria-label": "Dismiss message"},
    });
    const entry = createElement(
        "div",
        {className: `toast ${tone}`},
        createElement("span", {className: "toast-dot"}),
        createElement("div", {text: message}),
        close,
    );
    const remove = () => entry.remove();
    close.addEventListener("click", remove);
    dom.toastRegion.append(entry);
    setTimeout(remove, duration);
}

function showConnectionView({cancelable = false} = {}) {
    dom.connectionView.hidden = false;
    dom.managementApp.hidden = true;
    dom.connectionCancelButton.hidden = !cancelable;
    dom.apiTokenInput.value = state.api?.token || storageGet(STORAGE_TOKEN);
    setConnectionStatus("");
    dom.apiTokenInput.focus();
}

function showManagementApp() {
    dom.connectionView.hidden = true;
    dom.managementApp.hidden = false;
}

function disconnect({message = "", clearToken = true} = {}) {
    stopPolling();
    state.api = null;
    state.servers = [];
    state.selectedServerId = null;
    state.server = null;
    state.members = [];
    state.roles = [];
    state.caddy = null;
    state.management = null;
    state.permissions = {};
    dom.statusConnection.textContent = "Disconnected";
    dom.statusConnection.classList.remove("is-connected");
    dom.statusServer.textContent = "No server selected";
    if (clearToken) storageDelete(STORAGE_TOKEN);
    dom.apiTokenInput.value = "";
    showConnectionView();
    if (message) setConnectionStatus(message, "error");
}

function handleApiError(error, {disconnectOnUnauthorized = true} = {}) {
    if (error instanceof ManagementApiError && error.status === 401 && disconnectOnUnauthorized) {
        disconnect({message: "This management token is no longer valid. Restart DCTS and copy the new token."});
        return;
    }

    const message = error?.message || "The request failed";
    toast(message, "error", 6_000);
}

async function connect(event) {
    event?.preventDefault();
    const candidate = new ManagementApi(dom.apiTokenInput.value);

    dom.connectButton.disabled = true;
    dom.connectButton.textContent = "Connecting...";
    setConnectionStatus("Checking the management session token...");
    beginBusy();

    try {
        const [result, permissions] = await Promise.all([
            candidate.verifyConnection(),
            candidate.getPermissions().catch(() => ({})),
        ]);
        state.api = candidate;
        state.permissions = permissions ?? {};
        dom.statusConnection.textContent = "Connected";
        dom.statusConnection.classList.add("is-connected");
        storageSet(STORAGE_TOKEN, candidate.token);
        setConnectionStatus(
            `Connected to ${result.health?.service || "DCTS management"}.`,
            "success",
        );
        showManagementApp();
        await refreshAll();
        startPolling();
    } catch (error) {
        const message = error instanceof ManagementApiError && error.status === 401
            ? "Token rejected. Copy the current Management API session token and try again."
            : error?.message || "Could not connect";
        setConnectionStatus(message, "error");
        dom.apiTokenInput.focus();
    } finally {
        dom.connectButton.disabled = false;
        dom.connectButton.textContent = "Connect";
        endBusy();
    }
}

function selectedServerSummary() {
    return state.servers.find(server => String(server.id) === String(state.selectedServerId))
        ?? state.server;
}

function renderServerList() {
    dom.serverList.replaceChildren();

    if (state.servers.length === 0) {
        dom.serverList.append(createElement("div", {
            className: "empty-state",
            style: {minHeight: "130px", padding: "18px"},
        }, createElement("p", {text: "No servers found."})));
        return;
    }

    for (const server of state.servers) {
        const status = serverStatus(server);
        const active = String(server.id) === String(state.selectedServerId);
        const entry = createElement(
            "button",
            {
                className: `server-entry ${active ? "is-active" : ""}`.trim(),
                attrs: {
                    type: "button",
                    title: `${server.name || "DCTS Server"} · Port ${server.port}`,
                },
                on: {
                    click: () => selectServer(server.id),
                },
            },
            createElement("span", {
                className: `server-entry-status ${status.tone}`,
            }),
            createElement(
                "span",
                {className: "server-entry-copy"},
                createElement("span", {
                    className: "server-entry-name",
                    text: server.name || "DCTS Server",
                }),
                createElement("span", {
                    className: "server-entry-meta",
                    text: `#${server.id} · ${server.url || "localhost"} · :${server.port}`,
                }),
            ),
        );
        dom.serverList.append(entry);
    }
}

function renderServerHeader() {
    const server = selectedServerSummary();
    dom.serverActions.replaceChildren();

    if (!server) {
        dom.serverTitle.textContent = "No server selected";
        dom.serverMeta.replaceChildren();
        dom.statusServer.textContent = "No server selected";
        return;
    }

    const status = serverStatus(server);
    dom.serverTitle.textContent = server.name || "DCTS Server";
    dom.statusServer.textContent = `Server ${server.id}: ${server.name || "DCTS Server"}`;
    dom.serverMeta.replaceChildren(
        createElement("span", {
            className: `server-meta-item ${status.tone}`,
            text: status.label,
        }),
        createElement("span", {
            className: "server-meta-item",
            text: `Server ID ${server.id}`,
        }),
        createElement("span", {
            className: "server-meta-item",
            text: `Port ${server.port}`,
        }),
        createElement("span", {
            className: "server-meta-item",
            text: server.url || "localhost",
        }),
    );

    const runtime = server.runtime ?? {};
    if (runtime.running) {
        dom.serverActions.append(
            button("Restart", {
                variant: "secondary",
                size: "small",
            }, () => runServerAction("restart")),
            button("Stop", {
                variant: "danger",
                size: "small",
            }, () => runServerAction("stop")),
        );
    } else {
        dom.serverActions.append(
            button("Start", {
                variant: "success",
                size: "small",
            }, () => runServerAction("start")),
        );
    }

    dom.serverActions.append(
        button("Settings", {
            variant: "secondary",
            size: "small",
        }, () => setActiveTab("settings")),
        button("Members", {
            variant: "secondary",
            size: "small",
        }, () => setActiveTab("members")),
        button("Caddy", {
            variant: "secondary",
            size: "small",
        }, () => setActiveTab("caddy")),
    );

    dom.serverActions.append(
        button("Delete server", {
            variant: "danger",
            size: "small",
        }, deleteSelectedServer),
    );
}

function renderTabs() {
    for (const tab of dom.tabs.querySelectorAll("[data-tab]")) {
        tab.classList.toggle("is-active", tab.dataset.tab === state.activeTab);
    }
}

function renderCurrentView() {
    renderTabs();
    if (state.activeTab === "access") {
        renderManagementAccess();
        return;
    }
    if (!state.server) {
        renderNoServers();
        return;
    }

    const views = {
        overview: renderOverview,
        settings: renderSettings,
        members: renderMembers,
        caddy: renderCaddy,
        access: renderManagementAccess,
    };
    (views[state.activeTab] ?? renderOverview)();
}

function renderNoServers() {
    dom.viewRoot.replaceChildren(createElement(
        "div",
        {className: "empty-state"},
        createElement("h2", {text: "No DCTS servers yet"}),
        createElement("p", {
            text: "Create the first logical server. Its database rows, worker and optional Caddy route will be created together.",
        }),
        button("Create server", {
            variant: "primary",
        }, openCreateServerDialog),
    ));
}

async function refreshAll({silent = false} = {}) {
    if (!state.api || state.refreshing) return;
    state.refreshing = true;
    if (!silent) beginBusy();
    setSyncState("Refreshing...");

    try {
        const servers = await state.api.getServers();
        state.servers = Array.isArray(servers) ? servers : [];

        const storedSelection = storageGet(STORAGE_SELECTED_SERVER);
        const preferredId = state.selectedServerId ?? storedSelection;
        const selected = state.servers.find(server => String(server.id) === String(preferredId))
            ?? state.servers[0]
            ?? null;

        state.selectedServerId = selected ? String(selected.id) : null;
        renderServerList();

        if (!selected) {
            state.server = null;
            state.detail = null;
            renderServerHeader();
            renderCurrentView();
            setSyncState("No servers");
            return;
        }

        storageSet(STORAGE_SELECTED_SERVER, state.selectedServerId);
        await loadSelectedServerData(state.selectedServerId);
        setSyncState(`Updated ${new Date().toLocaleTimeString()}`);
    } catch (error) {
        handleApiError(error);
    } finally {
        state.refreshing = false;
        if (!silent) endBusy();
    }
}

async function loadSelectedServerData(serverId = state.selectedServerId) {
    if (!state.api || !serverId) return;
    const requestedId = String(serverId);

    const [detail, members, roles, caddy, management] = await Promise.all([
        state.api.getServer(requestedId),
        state.api.getMembers(requestedId),
        state.api.getRoles(requestedId),
        state.api.getCaddy(requestedId),
        state.api.getManagementSettings(),
    ]);

    if (String(state.selectedServerId) !== requestedId) return;

    state.server = {
        ...detail,
        runtime: state.servers.find(server => String(server.id) === requestedId)?.runtime,
    };
    state.detail = detail;
    state.members = Array.isArray(members) ? members : [];
    state.roles = Array.isArray(roles) ? roles : [];
    state.caddy = caddy;
    state.management = management;

    renderServerList();
    renderServerHeader();
    renderCurrentView();
}

async function selectServer(serverId) {
    const id = String(serverId);
    if (id === String(state.selectedServerId) && state.server) return;

    state.selectedServerId = id;
    state.server = null;
    state.members = [];
    state.roles = [];
    state.caddy = null;
    storageSet(STORAGE_SELECTED_SERVER, id);
    renderServerList();
    renderServerHeader();
    dom.viewRoot.replaceChildren(createElement(
        "div",
        {className: "empty-state"},
        createElement("h2", {text: "Loading server..."}),
    ));

    beginBusy();
    try {
        await loadSelectedServerData(id);
    } catch (error) {
        handleApiError(error);
    } finally {
        endBusy();
    }
}

async function runServerAction(action) {
    const server = selectedServerSummary();
    if (!server || !state.api) return;

    beginBusy();
    try {
        if (action === "start") await state.api.startServer(server.id);
        if (action === "stop") await state.api.stopServer(server.id);
        if (action === "restart") await state.api.restartServer(server.id);
        toast(`Server ${action} request completed.`, "success");
        await refreshAll({silent: true});
    } catch (error) {
        handleApiError(error);
    } finally {
        endBusy();
    }
}

async function deleteSelectedServer() {
    const server = selectedServerSummary();
    if (!server || !state.api) return;

    const confirmation = prompt(
        `Type the server id "${server.id}" to delete this server and all of its server-scoped data.`,
    );
    if (confirmation !== String(server.id)) {
        if (confirmation !== null) toast("Server id did not match.", "warning");
        return;
    }

    beginBusy();
    try {
        await state.api.deleteServer(server.id);
        state.selectedServerId = null;
        storageDelete(STORAGE_SELECTED_SERVER);
        toast("Server deleted.", "success");
        await refreshAll({silent: true});
    } catch (error) {
        handleApiError(error);
    } finally {
        endBusy();
    }
}

