function renderOverview() {
    const server = state.server;
    const runtime = selectedServerSummary()?.runtime;

    const details = createElement(
        "section",
        {className: "content-card"},
        createElement("header", null,
            createElement("h2", {text: "Server details"}),
            server.description && createElement("p", {text: server.description}),
        ),
        keyValueList({
            "Server ID": server.id,
            "Worker port": server.port,
            "Worker thread": runtime?.threadId ?? "—",
            "Upload storage": `${formatNumber(server.maxUploadStorageMb)} MB`,
            "Registration": booleanSetting(server.registration_enabled) ? "Open" : "Closed",
            "Caddy": caddyStatus(),
        }),
    );

    const roles = createElement(
        "section",
        {className: "content-card"},
        createElement("h2", {text: `Server roles (${state.roles.length})`}),
        createElement("div", {className: "role-pills"}, sortedRoles().map(rolePill)),
    );

    const members = createElement(
        "section",
        {className: "content-card recent-members"},
        createElement("header", null,
            createElement("h2", {text: "Recently joined"}),
            state.members.length > 0 && button(`View all (${state.members.length})`, {
                className: "text-button",
            }, () => {
                state.memberFilter = "";
                setActiveTab("members");
            }),
        ),
    );

    if (!state.members.length) {
        members.append(createElement("p", {text: "No members yet."}));
    }

    for (const member of state.members.slice(-5).reverse()) {
        members.append(createElement(
            "button",
            {
                className: "recent-member",
                attrs: {type: "button"},
                on: {click: () => openMemberDialog(member.id)},
            },
            memberAvatar(member),
            memberName(member),
            createElement("span", {text: member.joined ? new Date(member.joined).toLocaleDateString() : ""}),
        ));
    }

    dom.viewRoot.replaceChildren(createElement(
        "div",
        {className: "view-stack"},
        createElement("div", {className: "overview"},
            createElement("div", {className: "view-stack"}, details, state.roles.length > 0 && roles),
            members,
        ),
        caddyWarning(),
    ));
}

