function renderCaddy() {
    const caddy = state.caddy ?? {};
    const statusText = !caddy.enabled
        ? "Disabled"
        : caddy.available
            ? "Available"
            : "Unavailable";
    const form = createElement("form", {className: "dialog-section"});
    const saveButton = button("Save route", {
        variant: "primary",
        type: "submit",
    });
    const domainInput = textInput("domain", caddy.domain || state.server.url || "localhost", {
        required: true,
        placeholder: "chat.example.com",
    });

    form.append(
        createElement("div", null,
            createElement("h3", {text: "Server route"}),
            createElement("p", {
                text: "Changing this domain also updates the server URL in the database and reloads its worker.",
            }),
        ),
        field("Domain", domainInput),
        hint(
            "note",
            "Proxy target",
            caddy.target || `127.0.0.1:${state.server.port}`,
        ),
        createElement("div", {className: "dialog-footer"},
            button("Reload Caddy", {
                variant: "secondary",
            }, async () => {
                beginBusy();
                try {
                    const result = await state.api.reloadCaddy();
                    toast(result?.reloaded ? "Caddy reloaded." : "Caddy reload is unavailable.", result?.reloaded ? "success" : "warning");
                    await refreshAll({silent: true});
                } catch (error) {
                    handleApiError(error);
                } finally {
                    endBusy();
                }
            }),
            button("Remove route", {
                variant: "danger",
            }, async () => {
                if (!confirm("Remove this server's Caddy route and reset its URL to localhost?")) return;
                beginBusy();
                try {
                    await state.api.removeCaddy(state.server.id);
                    toast("Caddy route removed.", "success");
                    await refreshAll({silent: true});
                } catch (error) {
                    handleApiError(error);
                } finally {
                    endBusy();
                }
            }),
            saveButton,
        ),
    );

    form.addEventListener("submit", async event => {
        event.preventDefault();
        saveButton.disabled = true;
        beginBusy();
        try {
            await state.api.setCaddy(state.server.id, domainInput.value);
            toast("Caddy route saved.", "success");
            await refreshAll({silent: true});
        } catch (error) {
            handleApiError(error);
        } finally {
            saveButton.disabled = false;
            endBusy();
        }
    });

    const code = caddy.config || "# No generated route for this server.";
    dom.viewRoot.replaceChildren(createElement(
        "div",
        {className: "view-stack"},
        !caddy.enabled || !caddy.available
            ? hint(
                "warning",
                `Caddy is ${statusText.toLowerCase()}`,
                caddy.enabled
                    ? "The API cannot access the configured Caddyfile or the caddy executable."
                    : "DCTS was started with --skip-caddy. Database settings still work.",
            )
            : null,
        createElement(
            "div",
            {className: "caddy-grid"},
            createElement(
                "section",
                {className: "content-card"},
                createElement("header", null,
                    createElement("h2", {text: "Caddy" }),
                    createElement("p", {text: `Status: ${statusText}`}),
                ),
                form,
            ),
            createElement(
                "section",
                {className: "content-card"},
                createElement("header", null,
                    createElement("h2", {text: "Generated configuration"}),
                    createElement("p", {
                        text: `Config id: ${caddy.configId || "—"}`,
                    }),
                ),
                createElement("pre", {
                    className: "code-block",
                    text: code,
                }),
            ),
        ),
    ));
}

