function createElement(tagName, options = {}, ...children) {
    const {
        className = "",
        text = "",
        attrs = {},
        dataset = {},
        style = {},
        on = {},
    } = options ?? {};
    const element = document.createElement(tagName);

    if (className) element.className = className;
    if (text !== undefined && text !== null) element.textContent = String(text);

    for (const [name, value] of Object.entries(attrs)) {
        if (value === undefined || value === null || value === false) continue;
        if (value === true) element.setAttribute(name, "");
        else element.setAttribute(name, String(value));
    }

    for (const [name, value] of Object.entries(dataset)) {
        if (value !== undefined && value !== null) element.dataset[name] = String(value);
    }

    for (const [name, value] of Object.entries(style)) {
        if (value !== undefined && value !== null) element.style[name] = value;
    }

    for (const [event, handler] of Object.entries(on)) {
        element.addEventListener(event, handler);
    }

    for (const child of children.flat()) {
        if (child === null || child === undefined || child === false) continue;
        element.append(
            child instanceof Node ? child : document.createTextNode(String(child)),
        );
    }

    return element;
}

function button(label, options = {}, onClick = null) {
    const {
        variant = "secondary",
        size = "normal",
        type = "button",
        title = null,
        disabled = false,
        className = "",
    } = options;
    return createElement("button", {
        className: `button button-${variant} button-${size} ${className}`.trim(),
        text: label,
        attrs: {
            type,
            title,
            disabled,
        },
        on: onClick ? {click: onClick} : {},
    });
}

function initials(name, fallback = "?") {
    const parts = String(name ?? "")
        .trim()
        .split(/\s+/)
        .filter(Boolean)
        .slice(0, 2);
    return parts.map(part => part[0]?.toUpperCase()).join("") || fallback;
}

function formatNumber(value, fallback = "0") {
    const number = Number(value);
    return Number.isFinite(number) ? number.toLocaleString() : fallback;
}

function plural(count, singular, pluralValue = `${singular}s`) {
    return `${formatNumber(count)} ${Number(count) === 1 ? singular : pluralValue}`;
}

function roleColor(role) {
    const color = String(role?.info?.color ?? role?.color ?? "").trim();
    if (!color || color.length > 100 || /url|javascript|expression/i.test(color)) {
        return "#9ca3af";
    }
    if (/^(#000000|#000|black|rgba?\(\s*0[\s,]+0[\s,]+0(?:\s*,\s*1)?\s*\))$/i.test(color)) {
        return "#d1d5db";
    }
    return globalThis.CSS?.supports?.("color", color) ? color : "#9ca3af";
}

function roleLabel(role) {
    return role?.info?.name || role?.name || `Role ${role?.info?.id ?? role?.id ?? "?"}`;
}

function serverStatus(server) {
    const runtime = server?.runtime ?? {};
    if (runtime.ready) return {label: "Online", tone: "success"};
    if (runtime.starting) return {label: "Starting", tone: "warning"};
    if (runtime.stopping) return {label: "Stopping", tone: "warning"};
    if (runtime.running) return {label: "Running", tone: "warning"};
    return {label: "Offline", tone: "muted"};
}

function keyValueList(values) {
    const list = createElement("dl", {className: "key-value-list"});
    for (const [key, value] of Object.entries(values)) {
        list.append(createElement(
            "div",
            {className: "key-value-row"},
            createElement("dt", {text: key}),
            createElement("dd", {text: value ?? "—"}),
        ));
    }
    return list;
}

function propertyGrid(values) {
    const grid = createElement("div", {className: "property-grid"});
    for (const [label, value] of Object.entries(values)) {
        grid.append(createElement(
            "div",
            {className: "property-item"},
            createElement("span", {className: "property-label", text: label}),
            createElement("strong", {className: "property-value", text: value ?? "-"}),
        ));
    }
    return grid;
}

