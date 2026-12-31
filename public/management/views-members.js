function memberAvatar(member) {
    return createElement("span", {
        className: "avatar",
        text: initials(member.name),
    });
}

function memberName(member) {
    return createElement(
        "span",
        {className: "member-primary"},
        createElement("strong", {text: member.name || "Unnamed member"}),
        createElement("small", {text: `ID ${member.id}`}),
    );
}

function renderMembers() {
    const toolbar = createElement(
        "div",
        {className: "list-toolbar"},
        createElement("h2", {text: `Members (${state.members.length})`}),
        createElement("input", {
            className: "inline-search",
            attrs: {
                id: "memberSearch",
                type: "search",
                "aria-label": "Search members",
                placeholder: "Search members...",
                value: state.memberFilter,
            },
        }),
    );
    const list = createElement("div", {
        className: "member-list data-table-body",
        attrs: {id: "memberList"},
    });
    const table = createElement(
        "div",
        {className: "data-table"},
        createElement(
            "div",
            {className: "member-table-header"},
            createElement("span", {text: ""}),
            createElement("span", {text: "Member"}),
            createElement("span", {text: "Login"}),
            createElement("span", {text: "Server roles"}),
            createElement("span", {text: "State"}),
        ),
        list,
    );

    dom.viewRoot.replaceChildren(createElement(
        "div",
        {className: "view-stack"},
        toolbar,
        table,
    ));

    const search = toolbar.querySelector("#memberSearch");
    search.addEventListener("input", () => {
        state.memberFilter = search.value;
        renderMemberRows(list);
    });
    renderMemberRows(list);
}

function renderMemberRows(list) {
    const query = state.memberFilter.trim().toLowerCase();
    const members = state.members.filter(member => {
        if (!query) return true;
        return [
            member.id,
            member.name,
            member.loginName,
            member.status,
            ...(member.roles ?? []).map(role => role.name),
        ].join(" ").toLowerCase().includes(query);
    });

    list.replaceChildren();
    if (members.length === 0) {
        list.append(createElement(
            "div",
            {className: "empty-state"},
            createElement("h2", {text: query ? "No matching members" : "No members yet"}),
            query && createElement("p", {text: "Try a different name, login name or member ID."}),
        ));
        return;
    }

    for (const member of members) {
        const roles = member.roles ?? [];
        const statusParts = [];
        if (member.isOnline) statusParts.push("Online");
        if (!member.onboarding) statusParts.push("Onboarding");
        if (member.isBanned) statusParts.push("Banned");
        if (member.isMuted) statusParts.push("Timed out");

        list.append(createElement(
            "button",
            {
                className: "member-row",
                attrs: {type: "button"},
                on: {click: () => openMemberDialog(member.id)},
            },
            memberAvatar(member),
            memberName(member),
            createElement(
                "span",
                {className: "member-login"},
                member.loginName ? `@${member.loginName}` : "-",
            ),
            createElement(
                "span",
                {className: "role-pills member-roles"},
                ...(roles.length > 0
                    ? roles.slice(0, 4).map(rolePill)
                    : [createElement("span", {className: "role-pill", text: "No roles"})]),
            ),
            createElement("span", {
                className: member.isOnline && statusParts.length === 1 ? "row-end online" : "row-end",
                text: statusParts.length > 0 ? statusParts.join(", ") : "Offline",
            }),
        ));
    }
}

function rolePill(role) {
    return createElement(
        "span",
        {
            className: "role-pill",
            attrs: {title: roleLabel(role)},
            style: {color: roleColor(role)},
        },
        createElement("span", {className: "role-color-dot"}),
        roleLabel(role),
    );
}

async function openMemberDialog(memberId) {
    beginBusy();
    try {
        const serverId = state.server.id;
        const member = await state.api.getMember(serverId, memberId);

        if (state.server?.id !== serverId) return;

        const form = buildMemberForm(member);
        openDialog(member.name || "Member", form, {
            eyebrow: `Member ${member.id}`,
            wide: true,
        });
    } catch (error) {
        handleApiError(error);
    } finally {
        endBusy();
    }
}

function memberModeration(member) {
    const server = state.server;
    const section = createElement("fieldset", {className: "member-moderation"});
    const error = createElement("p", {attrs: {role: "alert"}});
    const reason = textInput("reason", "", {placeholder: "Reason (optional)"});
    reason.maxLength = 500;
    reason.setAttribute("aria-label", "Moderation reason");

    const duration = createElement("select", {attrs: {"aria-label": "Timeout duration"}});

    const durations = {
        1: "1 minute",
        5: "5 minutes",
        10: "10 minutes",
        30: "30 minutes",
        60: "1 hour",
        1440: "1 day",
        10080: "7 days",
    };

    for (const [minutes, label] of Object.entries(durations)) {
        duration.append(createElement("option", {text: label, attrs: {value: minutes}}));
    }

    duration.value = "10";
    reason.addEventListener("keydown", event => {
        if (event.key === "Enter") event.preventDefault();
    });

    async function run(action, remove = false) {
        const name = member.name || member.id;

        if (action === "ban" && !remove && !confirm(`Ban ${name} from ${server.name} until unbanned?`)) return;
        if (action === "kick" && !confirm(`Disconnect ${name} from ${server.name}? They can reconnect.`)) return;

        section.disabled = true;
        error.textContent = "";
        beginBusy();

        try {
            const result = await state.api.moderateMember(server.id, member.id, action, {
                remove,
                reason: reason.value.trim(),
                minutes: action === "timeout" ? Number(duration.value) : undefined,
            });

            closeDialog();

            if (result.worker?.error) {
                toast("Saved, but the server did not confirm the update.", "warning");
            } else if (action === "kick") {
                toast(`${name} was kicked.`, "success");
            } else if (action === "ban") {
                toast(remove ? "Ban removed." : `${name} was banned.`, "success");
            } else {
                toast(remove ? "Timeout ended." : `${name} was timed out.`, "success");
            }

            await refreshAll({silent: true});
        } catch (err) {
            if (err.status === 401) {
                closeDialog();
                handleApiError(err);
            } else {
                error.textContent = err.message;
            }
        } finally {
            section.disabled = false;
            endBusy();
        }
    }

    const actions = createElement("div", {className: "moderation-actions"});

    if (member.isMuted) {
        const until = member.timeoutUntil > 0 ? new Date(member.timeoutUntil).toLocaleString() : null;

        actions.append(
            createElement("span", {text: until ? `Timed out until ${until}` : "Muted"}),
            button("End timeout", {}, () => run("timeout", true)),
        );
    } else if (!member.isBanned) {
        actions.append(
            duration,
            button("Timeout", {}, () => run("timeout")),
        );
    }

    if (member.isBanned) {
        actions.append(button("Unban", {}, () => run("ban", true)));
    } else {
        actions.append(
            button("Kick", {}, () => run("kick")),
            button("Ban", {variant: "danger"}, () => run("ban")),
        );
    }

    section.append(createElement("legend", {text: `Moderation · ${server.name}`}));

    if (!member.isBanned) section.append(reason);
    section.append(actions, error);

    return section;
}

function buildMemberForm(member) {
    const form = createElement("form", {className: "dialog-section"});
    const roleSelection = createElement("div", {className: "selection-list"});
    const assignedIds = new Set((member.roles ?? []).map(role => String(role.id)));
    for (const role of sortedRoles()) {
        const input = createElement("input", {
            attrs: {
                type: "checkbox",
                name: "roleIds",
                value: role.info.id,
                checked: assignedIds.has(String(role.info.id)),
                disabled: String(role.info.id) === "0",
            },
        });
        roleSelection.append(createElement(
            "label",
            {className: "selection-row"},
            input,
            createElement(
                "span",
                {className: "selection-copy"},
                createElement("strong", {
                    text: roleLabel(role),
                    style: {color: roleColor(role)},
                }),
                createElement("small", {
                    text: `Role ${role.info.id} · ${plural(role.members?.length ?? 0, "member")}`,
                }),
            ),
        ));
    }

    const saveButton = button("Save member", {
        variant: "primary",
        type: "submit",
    });
    const deleteButton = button("Delete global account", {
        variant: "danger",
        className: "danger-zone",
    }, async () => {
        const confirmation = prompt(
            `This deletes the global account "${member.id}". Type the member id to continue.`,
        );
        if (confirmation !== String(member.id)) return;

        beginBusy();
        try {
            await state.api.deleteMember(member.id);
            closeDialog();
            toast("Member account deleted.", "success");
            await refreshAll({silent: true});
        } catch (error) {
            handleApiError(error);
        } finally {
            endBusy();
        }
    });
    const publicKeyField = textArea("publicKey", member.publicKey ?? "", {
        rows: 6,
        className: "span-2",
        readonly: true,
    });
    const clearPublicKeyButton = button("Clear public key", {
        variant: "danger",
        size: "small",
        type: "button",
    }, async () => {
        if (!confirm("Remove the public key from this global account?")) return;
        clearPublicKeyButton.disabled = true;
        beginBusy();
        try {
            const result = await state.api.clearMemberPublicKey(
                state.server.id,
                member.id,
            );
            publicKeyField.value = "";
            if (result?.workerSync?.some(worker => worker.error)) {
                toast("Public key cleared, but a worker did not reload.", "warning");
            } else {
                toast("Public key cleared.", "success");
            }
            await refreshAll({silent: true});
        } catch (error) {
            handleApiError(error);
        } finally {
            clearPublicKeyButton.disabled = publicKeyField.value.length === 0;
            endBusy();
        }
    });
    clearPublicKeyButton.disabled = String(member.publicKey ?? "").length === 0;

    form.append(
        keyValueList({
            "Member ID": member.id,
            "Login name": member.loginName ? `@${member.loginName}` : "-",
            "Account scope": "Global",
        }),
        memberModeration(member),
        createElement("div", {className: "toggle-grid"},
            createElement("div", {className: "toggle-card"},
                checkbox("onboarding", "Onboarding completed", member.onboarding),
            ),
        ),
        field("Public key", publicKeyField, {
            span: true,
            help: "Public keys are read-only and can only be cleared.",
        }),
        createElement("div", {className: "form-actions"}, clearPublicKeyButton),
        createElement("hr", {className: "section-divider"}),
        createElement("div", null,
            createElement("h3", {text: "Server roles"}),
            createElement("p", {
                text: "Role assignments are scoped to the currently selected server.",
            }),
        ),
        roleSelection,
        createElement(
            "div",
            {className: "dialog-footer"},
            deleteButton,
            saveButton,
        ),
    );

    form.addEventListener("submit", async event => {
        event.preventDefault();
        saveButton.disabled = true;
        saveButton.textContent = "Saving...";
        beginBusy();
        try {
            const patch = {
                onboarding: form.elements.namedItem("onboarding").checked,
            };
            const roleIds = [...form.querySelectorAll('input[name="roleIds"]:checked')]
                .map(input => input.value);
            if (!roleIds.includes("0")) roleIds.push("0");

            await state.api.updateMember(state.server.id, member.id, patch);
            await state.api.setMemberRoles(state.server.id, member.id, roleIds);
            closeDialog();
            toast("Member access and roles saved.", "success");
            await refreshAll({silent: true});
        } catch (error) {
            handleApiError(error);
        } finally {
            saveButton.disabled = false;
            saveButton.textContent = "Save member";
            endBusy();
        }
    });

    return form;
}

function sortedRoles() {
    return [...state.roles].sort((a, b) => {
        const sortDifference = Number(b.info?.sortId ?? 0) - Number(a.info?.sortId ?? 0);
        return sortDifference || roleLabel(a).localeCompare(roleLabel(b));
    });
}

