function openCreateServerDialog() {
    const form = createElement("form", {className: "dialog-section"});
    const submit = button("Create server", {
        variant: "primary",
        type: "submit",
    });

    form.append(
        createElement("div", null,
            createElement("h3", {text: "New logical server"}),
            createElement("p", {
                text: "The server ID and port can be left empty. DCTS chooses the next available values.",
            }),
        ),
        createElement(
            "div",
            {className: "form-grid"},
            field("Server id", textInput("id", "", {
                placeholder: "2",
            })),
            field("Name", textInput("name", "DCTS Server", {
                required: true,
            })),
            field("Description", textInput("description", ""), {span: true}),
            field("Server port", textInput("port", "", {
                type: "number",
                min: 1,
                max: 65535,
                placeholder: "auto",
            }), {
                help: "Leave empty to use the next free port.",
            }),
            field("Domain / URL", textInput("url", "localhost", {
                placeholder: "chat.example.com",
            })),
            field("Upload storage (MB)", textInput("maxUploadStorageMb", 1024, {
                type: "number",
                min: 0,
            })),
            createElement("div", {className: "toggle-card"},
                checkbox("start", "Start worker immediately", true),
            ),
        ),
        createElement("div", {className: "dialog-footer"}, submit),
    );

    form.addEventListener("submit", async event => {
        event.preventDefault();
        submit.disabled = true;
        submit.textContent = "Creating...";
        beginBusy();
        try {
            const data = new FormData(form);
            const payload = {
                name: String(data.get("name") ?? "").trim(),
                description: String(data.get("description") ?? "").trim(),
                url: String(data.get("url") ?? "localhost").trim() || "localhost",
                maxUploadStorageMb: Number(data.get("maxUploadStorageMb") ?? 1024),
                start: form.elements.namedItem("start").checked,
            };
            const id = String(data.get("id") ?? "").trim();
            const port = String(data.get("port") ?? "").trim();
            if (id) payload.id = id;
            if (port) payload.port = Number(port);

            const result = await state.api.createServer(payload);
            const serverId = String(result.server.id);
            closeDialog();
            state.selectedServerId = serverId;
            storageSet(STORAGE_SELECTED_SERVER, serverId);
            toast("Server created.", "success");
            await refreshAll({silent: true});
            state.activeTab = "overview";
            renderCurrentView();
        } catch (error) {
            handleApiError(error);
        } finally {
            submit.disabled = false;
            submit.textContent = "Create server";
            endBusy();
        }
    });

    openDialog("Create server", form, {
        eyebrow: "Multi-server setup",
        wide: true,
    });
}

function openDialog(title, content, {
    eyebrow = "Management",
    wide = false,
} = {}) {
    dom.dialogEyebrow.textContent = eyebrow;
    dom.dialogTitle.textContent = title;
    dom.dialogBody.replaceChildren(content);
    dom.appDialog.classList.toggle("is-wide", wide);

    if (typeof dom.appDialog.showModal === "function") {
        if (!dom.appDialog.open) dom.appDialog.showModal();
    } else {
        dom.appDialog.setAttribute("open", "");
    }
}

function closeDialog() {
    if (typeof dom.appDialog.close === "function" && dom.appDialog.open) {
        dom.appDialog.close();
    } else {
        dom.appDialog.removeAttribute("open");
    }
    dom.dialogBody.replaceChildren();
}

