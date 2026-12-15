function renderOverview() {
    const server = state.server;
    const status = serverStatus(server);
    const runtime = server.runtime ?? {};

    const summary = createElement(
        "section",
        {className: "content-card"},
        createElement("header", null,
            createElement("h2", {text: server.name || "DCTS Server"}),
            createElement("p", {
                text: server.description || "No description has been configured for this server.",
            }),
        ),
        createElement(
            "div",
            {className: "panel-body"},
            propertyGrid({
                "Server ID": server.id,
                "State": status.label,
                "Worker port": server.port,
                "URL": server.url || "localhost",
                "Worker thread": runtime.threadId ?? "-",
                "Members": state.members.length,
                "Roles": state.roles.length,
                "Upload storage": `${server.maxUploadStorageMb} MB`,
            }),
        ),
    );

    const notices = [];
    if (!state.caddy?.enabled) {
        notices.push(hint(
            "warning",
            "Caddy is disabled",
            "DCTS was started with --skip-caddy. Routes can still be stored, but no Caddyfile entries will be written.",
        ));
    } else if (!state.caddy?.available) {
        notices.push(hint(
            "warning",
            "Caddy is unavailable",
            "The management API is connected, but the configured Caddyfile could not be opened.",
        ));
    }

    dom.viewRoot.replaceChildren(createElement(
        "div",
        {className: "view-stack"},
        summary,
        ...notices,
    ));
}

