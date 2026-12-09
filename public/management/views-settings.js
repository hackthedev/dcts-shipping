function field(label, input, {span = false, help = ""} = {}) {
    return createElement(
        "label",
        {className: `field ${span ? "span-2" : ""}`.trim()},
        createElement("span", {text: label}),
        input,
        help ? createElement("p", {className: "field-help", text: help}) : null,
    );
}

function textInput(name, value, {
    type = "text",
    placeholder = "",
    required = false,
    min = null,
    max = null,
    step = null,
    readonly = false,
} = {}) {
    return createElement("input", {
        attrs: {
            name,
            type,
            value: value ?? "",
            placeholder,
            required,
            min,
            max,
            step,
            readonly,
            spellcheck: type === "text" ? "false" : null,
        },
    });
}

function textArea(name, value, {
    rows = 5,
    placeholder = "",
    className = "",
    readonly = false,
} = {}) {
    return createElement("textarea", {
        className,
        text: value ?? "",
        attrs: {
            name,
            rows,
            placeholder,
            spellcheck: "false",
            readonly,
        },
    });
}

function checkbox(name, label, checked) {
    const input = createElement("input", {
        attrs: {
            name,
            type: "checkbox",
            checked: Boolean(checked),
        },
    });
    return createElement(
        "label",
        {className: "checkbox-field"},
        input,
        createElement("span", {text: label}),
    );
}

function booleanSetting(value) {
    return value === true || value === 1 || value === "1";
}

function renderSettings() {
    const server = state.server;
    const form = createElement("form", {
        className: "view-stack",
        attrs: {id: "serverSettingsForm"},
    });

    const basic = createElement(
        "section",
        {className: "content-card"},
        createElement("header", null,
            createElement("h2", {text: "General server settings"}),
            createElement("p", {
                text: "Changing a port restarts the worker automatically. Other changes are loaded into the running worker without a restart.",
            }),
        ),
        createElement(
            "div",
            {className: "form-grid"},
            field("Server name", textInput("name", server.name, {required: true})),
            field("Description", textInput("description", server.description)),
            field("Port", textInput("port", server.port, {
                type: "number",
                min: 1,
                max: 65535,
                required: true,
            })),
            field("Domain / URL", textInput("url", server.url || "localhost", {
                span: true,
                placeholder: "chat.example.com",
            }), {
                span: true,
                help: "Use a hostname without http:// or https://. Caddy uses this value for the server route.",
            }),
        ),
    );

    const limits = createElement(
        "section",
        {className: "content-card"},
        createElement("header", null,
            createElement("h2", {text: "Limits and rates"}),
            createElement("p", {
                text: "These values are stored per logical server.",
            }),
        ),
        createElement(
            "div",
            {className: "form-grid"},
            field("Upload storage (MB)", textInput("maxUploadStorageMb", server.maxUploadStorageMb, {
                type: "number",
                min: 0,
            })),
            field("Default messenger upload (MB)", textInput("messengerDefaultFileUploadLimitMB", server.messengerDefaultFileUploadLimitMB, {
                type: "number",
                min: 0,
            })),
            field("DM participant limit", textInput("maxDmParticipants", server.maxDmParticipants, {
                type: "number",
                min: 0,
            })),
            field("Member slots", textInput("slots", server.slots, {
                type: "number",
                min: 0,
            })),
            field("Login attempts", textInput("maxLoginAttempts", server.maxLoginAttempts, {
                type: "number",
                min: 0,
            })),
            field("Message load limit", textInput("messageLoadLimit", server.messageLoadLimit, {
                type: "number",
                min: 0,
            })),
            field("Rate limit", textInput("rateLimit", server.rateLimit, {
                type: "number",
                min: 0,
            })),
            field("Rate drop interval", textInput("dropInterval", server.dropInterval, {
                type: "number",
                min: 0,
            })),
            field("Proof-of-work difficulty", textInput("pow_difficulty", server.pow_difficulty, {
                type: "number",
                min: 0,
                max: 12,
            })),
            field("Inactive member timeout", textInput("inactiveMemberIgnoreTimeout", server.inactiveMemberIgnoreTimeout)),
        ),
    );

    const toggles = createElement(
        "section",
        {className: "content-card"},
        createElement("header", null,
            createElement("h2", {text: "Feature switches"}),
        ),
        createElement(
            "div",
            {className: "toggle-grid"},
            createElement("div", {className: "toggle-card"},
                checkbox("registration_enabled", "Registration enabled", booleanSetting(server.registration_enabled)),
            ),
            createElement("div", {className: "toggle-card"},
                checkbox("reportsEnabled", "Reports enabled", booleanSetting(server.reportsEnabled)),
            ),
            createElement("div", {className: "toggle-card"},
                checkbox("welcomeMessageEnabled", "Welcome message enabled", booleanSetting(server.welcomeMessageEnabled)),
            ),
            createElement("div", {className: "toggle-card"},
                checkbox("showMemberCountryCodes", "Show member country codes", booleanSetting(server.showMemberCountryCodes)),
            ),
            createElement("div", {className: "toggle-card"},
                checkbox("useCloudflareImageCDN", "Use Cloudflare image CDN", booleanSetting(server.useCloudflareImageCDN)),
            ),
        ),
    );

    const submit = button("Save server settings", {
        variant: "primary",
        type: "submit",
    });

    form.append(
        basic,
        limits,
        toggles,
        createElement("div", {className: "form-actions"}, submit),
    );

    form.addEventListener("submit", async event => {
        event.preventDefault();
        submit.disabled = true;
        submit.textContent = "Saving...";
        beginBusy();
        try {
            const patch = buildSettingsPatch(form);
            const result = await state.api.updateServer(state.server.id, patch);
            toast("Server settings saved.", "success");
            if (result?.worker?.error) {
                toast(`Settings saved, but worker synchronization failed: ${result.worker.error}`, "warning", 7_000);
            }
            await refreshAll({silent: true});
        } catch (error) {
            handleApiError(error);
        } finally {
            submit.disabled = false;
            submit.textContent = "Save server settings";
            endBusy();
        }
    });

    const side = createElement(
        "aside",
        {className: "settings-aside"},
        createElement(
            "div",
            {className: "panel"},
            createElement("div", {className: "panel-header"},
                createElement("div", null,
                    createElement("h2", {text: "Server identity"}),
                    createElement("p", {text: "Read-only database information."}),
                ),
            ),
            createElement("div", {className: "panel-body"},
                keyValueList({
                    "Server id": server.id,
                    "Configured URL": server.url || "localhost",
                    "Worker state": serverStatus(server).label,
                    "Caddy": state.caddy?.available ? "Available" : "Unavailable",
                }),
            ),
        ),
    );

    dom.viewRoot.replaceChildren(createElement(
        "div",
        {className: "settings-layout"},
        form,
        side,
    ));
}

const NUMBER_FIELDS = new Set([
    "port",
    "webPort",
    "maxUploadStorageMb",
    "messengerDefaultFileUploadLimitMB",
    "maxDmParticipants",
    "slots",
    "maxLoginAttempts",
    "messageLoadLimit",
    "rateLimit",
    "dropInterval",
    "pow_difficulty",
]);

const BOOLEAN_FIELDS = new Set([
    "registration_enabled",
    "reportsEnabled",
    "welcomeMessageEnabled",
    "showMemberCountryCodes",
    "useCloudflareImageCDN",
]);

function buildSettingsPatch(form) {
    const patch = {};

    for (const [name, fieldElement] of new FormData(form).entries()) {
        if (NUMBER_FIELDS.has(name)) {
            if (String(fieldElement).trim() !== "") patch[name] = Number(fieldElement);
        } else {
            patch[name] = fieldElement;
        }
    }

    for (const name of BOOLEAN_FIELDS) {
        patch[name] = Boolean(form.elements.namedItem(name)?.checked);
    }

    return patch;
}

function renderManagementAccess() {
    const form = createElement("form", {className: "view-stack"});
    const entries = createElement("div", {className: "access-list"});
    const loopback = new Set(["127.0.0.1", "::1"]);

    function addEntry(value = "") {
        const input = textInput("allowedIp", value, {
            placeholder: "203.0.113.10 or 203.0.113.0/24",
        });
        const remove = button("Remove", {
            variant: "danger",
            size: "small",
            type: "button",
        }, () => row.remove());
        const row = createElement(
            "div",
            {className: "access-row"},
            input,
            loopback.has(value) ? createElement("span", {
                className: "meta-chip",
                text: "Always allowed",
            }) : remove,
        );
        if (loopback.has(value)) input.readOnly = true;
        entries.append(row);
        return input;
    }

    const initial = state.management?.ipWhitelist ?? ["127.0.0.1", "::1"];
    for (const value of initial) addEntry(value);

    const addButton = button("Add address", {
        variant: "secondary",
        type: "button",
    }, () => addEntry().focus());
    const save = button("Save access list", {
        variant: "primary",
        type: "submit",
    });

    form.append(
        createElement(
            "section",
            {className: "content-card"},
            createElement("header", null,
                createElement("h2", {text: "Management access"}),
                createElement("p", {
                    text: "These addresses may use the management interface through this DCTS server.",
                }),
            ),
            hint(
                "note",
                "Loopback stays enabled",
                "127.0.0.1 and ::1 cannot be removed. The management API itself never binds to a public interface.",
            ),
            createElement("div", {className: "access-toolbar"},
                createElement("span", {
                    className: "field-label",
                    text: "Allowed IP addresses and CIDR ranges",
                }),
                addButton,
            ),
            entries,
            createElement("div", {className: "form-actions"}, save),
        ),
    );

    form.addEventListener("submit", async event => {
        event.preventDefault();
        save.disabled = true;
        beginBusy();
        try {
            const ipWhitelist = [...form.querySelectorAll('input[name="allowedIp"]')]
                .map(input => input.value.trim())
                .filter(Boolean);
            state.management = await state.api.updateManagementSettings(ipWhitelist);
            toast("Management access list saved.", "success");
            renderManagementAccess();
        } catch (error) {
            handleApiError(error);
        } finally {
            save.disabled = false;
            endBusy();
        }
    });

    dom.viewRoot.replaceChildren(form);
}

