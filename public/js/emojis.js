let emojiGroups = [];
let defaultEmojis = [];
const emojisById = new Map();
const gifPreviews = new Map();
let emojiRequest;
let ac = null;

function getEmojiContainerElement() {
    return document.querySelector("#emoji-box-container");
}

function getEmojiPickerHeaderElement() {
    return document.getElementById("emoji-box-header-container");
}

async function fetchEmojis() {
    if (emojiRequest) return emojiRequest;
    if (!socket?.connected) return;

    emojiRequest = new Promise(resolve => {
        const timeout = setTimeout(() => resolve(null), 10000);

        socket.emit("getEmojis", {
            id: UserManager.getID(),
            token: UserManager.getToken(),
            includeDefaults: !defaultEmojis.length
        }, response => {
            clearTimeout(timeout);
            resolve(response);
        });
    });

    const response = await emojiRequest;
    emojiRequest = null;

    if (!response) return;
    if (response.defaults) defaultEmojis = response.defaults;

    const custom = {name: "custom", emojis: []};
    emojisById.clear();

    for (const emoji of response.data ?? []) {
        const parsed = parseEmojiFilename(emoji.filename);
        if (!parsed || emojisById.has(parsed.hash)) continue;

        emoji.name = parsed.name;
        emoji.hash = parsed.hash;
        emojisById.set(emoji.hash, emoji);
        custom.emojis.push(emoji);
    }

    emojiGroups = custom.emojis.length ? [custom, ...defaultEmojis] : defaultEmojis;

    for (const group of defaultEmojis) {
        for (const emoji of group.emojis) {
            for (const entry of [emoji, ...(emoji.variants ?? [])]) {
                entry.default = true;
                emojisById.set(entry.code, entry);
            }
        }
    }
}

function getEmojiColor(emoji) {
    if (emoji.color) return emoji.color;

    const tones = emoji.code.match(/1f3f[b-f]/g) ?? [];
    return [...new Set(tones)].join("-");
}

function getPreferredEmoji(emoji) {
    if (emoji.matchedVariant) return emoji.matchedVariant;
    if (!emoji.variants) return emoji;

    const color = localStorage.getItem(emoji.color ? "emoji-color" : "emoji-skin-tone");
    if (!color) return emoji;

    return emoji.variants.find(variant => getEmojiColor(variant) === color) ?? emoji;
}

function getEmojiSource(emoji) {
    if (emoji.default) return `/img/default_emojis/${emoji.code}.svg`;
    return `/emojis/${emoji.filename}`;
}

function searchEmojis(query) {
    query = query.toLowerCase().trim();
    const shortcode = query.replaceAll(" ", "_");

    const names = [];
    const matches = [];

    for (const emoji of emojiGroups.flatMap(group => group.emojis)) {
        const name = emoji.name.toLowerCase();
        const originalColor = emoji.color && query.includes(emoji.color);
        const match = originalColor ? {...emoji, matchedVariant: emoji} : emoji;

        if (name === shortcode) names.unshift(match);
        else if (name.startsWith(shortcode)) names.push(match);
        else if (name.includes(shortcode) || emoji.keywords?.includes(shortcode)) matches.push(match);
        else if (emoji.variants) {
            const variant = emoji.variants.find(item => item.name.includes(shortcode) || item.keywords?.includes(shortcode));
            if (variant) matches.push({...emoji, matchedVariant: variant});
        }
    }

    return names.concat(matches);
}

function getTextBeforeCursor() {
    const range = quill.getSelection();
    if (!range) return "";

    const delta = quill.getContents(0, range.index);
    let text = "";

    delta.ops.forEach(op => {
        if (typeof op.insert === "string") text += op.insert;
        else text += " ";
    });

    return text.replace(/\s+$/, "");
}

async function initializeEmojiAutocomplete(element) {
    ac = new Autocomplete(element, {
        maxWidth: 400,
        maxHeight: 250,
        offsetY: -50,
        bg: "hsl(from var(--main) h s calc(l * 2) / 100%)",
        color: "hsl(from var(--main) h s calc(l * 10) / 100%)",
        borderColor: "hsl(from var(--main) h s calc(l * 10) / 20%)",
        highlightBg: "hsl(from var(--main) h s calc(l * 2.5))",
        highlightColor: "hsl(from var(--main) h s calc(l * 12) / 100%)",
    });

    ac.onSelect = item => {
        element.focus();
        insertEmoji(item.data);
    };

    await fetchEmojis();
    startEmojiAutocompleteListener();

    document.addEventListener("keydown", e => {
        if (e.key === "Tab" && ac && ac.container.style.display !== "none") {
            e.preventDefault();
            ac.onKey(e);
        }
    }, true);

}

function startEmojiAutocompleteListener() {
    document.addEventListener("keydown", e => {
        if (!ac) return;
        ac.onKey(e);
    });

    quill.on("text-change", () => {
        const text = getTextBeforeCursor();
        const match = text.match(/:([^\s:]*)$/);

        if (!match) {
            ac.hide();
            return;
        }

        const searchTerm = match[1];
        if (!searchTerm) {
            ac.hide();
            return;
        }

        ac.clear();

        for (const match of searchEmojis(searchTerm).slice(0, 25)) {
            const emoji = getPreferredEmoji(match);
            const html = `
                <img src="${ChatTools.Sanitize.encodePlainText(getEmojiSource(emoji))}" style="width:25px;height:25px;margin-right:8px;">
                <span>${ChatTools.Sanitize.encodePlainText(emoji.name)}</span>
            `;

            ac.addEntry(emoji.name, emoji, html, ":");
        }

        ac.showFiltered("", ":");
    });
}

function findEmojiTrigger() {
    const range = quill.getSelection();
    if (!range) return null;

    const delta = quill.getContents(0, range.index);
    let text = "";

    delta.ops.forEach(op => {
        if (typeof op.insert === "string") text += op.insert;
        else text += " ";
    });

    const match = text.match(/:([^\s:]*)$/);
    if (!match) return null;

    return {
        start: text.lastIndexOf(":"),
        end: text.length,
        search: match[1]
    };
}

function insertEmoji(emojiObj, force = false) {
    quill.focus();

    const trigger = findEmojiTrigger();
    if (!trigger && !force) return;

    let pos = 0;

    if (force) {
        const len = quill.getLength();
        const sel = quill.getSelection();
        if (sel && sel.index === len) pos = len - 1;
        else if (!sel) pos = len - 1;
        else pos = sel.index;
    } else {
        pos = trigger.start;
        quill.deleteText(trigger.start, trigger.end - trigger.start);
    }

    quill.insertEmbed(pos, "emoji", {
        src: getEmojiSource(emojiObj),
        class: emojiObj.default ? "inline-text-emoji default" : "inline-text-emoji",
        [emojiObj.default ? "data-code" : "data-filehash"]: emojiObj.code ?? emojiObj.hash
    });

    quill.setSelection(pos + 1);
}

function extractEmojiDetails(emojiObj) {
    if (!emojiObj) return null;
    return [emojiObj.code ?? emojiObj.hash, emojiObj.name];
}

function parseEmojiFilename(filename) {
    if (!filename) return null;

    filename = filename.split("/").pop();
    const dot = filename.lastIndexOf(".");
    if (dot === -1) return null;

    const base = filename.slice(0, dot);
    const idx = base.indexOf("_");
    if (idx === -1) return null;

    return {
        hash: base.slice(0, idx),
        name: base.slice(idx + 1)
    };
}

function showEmojiPicker(x, y, callback, reverseHeight = false) {
    var emojiBox = document.getElementById("emoji-box-container");
    if (!emojiBox) {
        emojiBox = document.createElement("div");
        emojiBox.id = "emoji-box-container";
        emojiBox.innerHTML = ` 
                    <div id="emoji-box-header-container">
                        <div class='emoji-box-header' id="emoji-box-emojis"
                             onclick="getEmojis(); selectEmojiTab(this);">
                            <h2>Emojis</h2>
                        </div>
                        <div class='emoji-box-header' id="emoji-box-gifs" onclick="getGifs(); selectEmojiTab(this);">
                            <h2>GIFs</h2>
                        </div>
                    </div>

                    <div id="emoji-entry-container"></div>
                    <div id="gif-entry-container"></div>`;

        document.body.appendChild(emojiBox);
    }

    if (!emojiBox) return;

    if (emojiBox.style.display === "flex") {
        closeEmojiBox();
    } else {
        emojiBox.style.display = "flex";
        selectEmojiTab(document.getElementById("emoji-box-emojis"))
        getEmojis(callback)
        emojiBox.style.position = "fixed";

        const margin = 8;
        let top, left;

        if (reverseHeight) {
            top = y + 40;
            left = x - (emojiBox.offsetWidth / 2);
        } else {
            top = y - emojiBox.offsetHeight - 40;
            left = x - emojiBox.offsetWidth;
        }

        const maxTop = window.innerHeight - emojiBox.offsetHeight - margin;
        const maxLeft = window.innerWidth - emojiBox.offsetWidth - margin;

        emojiBox.style.top = Math.max(margin, Math.min(top, maxTop)) + "px";
        emojiBox.style.left = Math.max(margin, Math.min(left, maxLeft)) + "px";
    }
}

function closeEmojiBox() {
    const emojiBox = getEmojiContainerElement();
    if (!emojiBox) return;

    ElementLoader.stop(getEmojiPickerHeaderElement());
    emojiBox.style.display = "none";
    emojiBox.querySelector("#emoji-entry-container").replaceChildren();
    clearGifContainer(emojiBox.querySelector("#gif-entry-container"));
}

function isOnlyText(html) {
    const temp = document.createElement("div");
    temp.innerHTML = html;

    const segmenter = new Intl.Segmenter(undefined, {granularity: "grapheme"});

    let out = "";
    for (const {segment} of segmenter.segment(temp.textContent || "")) {
        const isEmoji =
            /\p{Extended_Pictographic}|\u20e3/u.test(segment) ||
            /\p{Regional_Indicator}{2}/u.test(segment) ||
            /\p{Emoji_Presentation}/u.test(segment);

        if (!isEmoji) out += segment;
    }

    out = out.replace(/\s+/g, "").replace(/:([a-fA-F0-9]+(?:-[a-fA-F0-9]+)*):/g, "");
    return out.length === 0;
}


function emojiCodeToImg(str, forceSmall = false, returnSource = false) {
    if (!str) return str;

    const tags = [];
    str = str.replace(/<[^>]+>/g, m => {
        tags.push(m);
        return `__TAG_${tags.length - 1}__`;
    });

    const segmenter = new Intl.Segmenter(undefined, {granularity: "grapheme"});
    let out = "";

    for (const {segment} of segmenter.segment(str)) {
        const isEmoji =
            /\p{Extended_Pictographic}|\u20e3/u.test(segment) ||
            /\p{Regional_Indicator}{2}/u.test(segment) ||
            /\p{Emoji_Presentation}/u.test(segment);


        if (isEmoji) {
            let code = Array.from(segment, c =>
                c.codePointAt(0).toString(16).toLowerCase()
            ).join("-");

            const shortCode = code.replaceAll("-fe0f", "");
            if (emojisById.has(shortCode)) code = shortCode;

            if (code === "2122") continue;

            const file = code + ".svg";
            if(returnSource) return `/img/default_emojis/${file}`;

            const big = forceSmall ? "" : isOnlyText(str) ? "big" : "";
            out += `<img src="/img/default_emojis/${file}" alt="${segment}" data-code="${code}" class="inline-text-emoji ${big} default">`;
        } else {
            out += segment;
        }
    }

    return out.replace(/__TAG_(\d+)__/g, (_, i) => tags[i]);
}


async function text2Emoji(text, returnCodeOnly = false, forceSmall = false) {
    if (!emojiGroups.length && emojiRequest) await emojiRequest;

    text = emojiCodeToImg(text, forceSmall);

    let replacedText = text.replace(/:([a-fA-F0-9]+(?:-[a-fA-F0-9]+)*):/g, (match, emojiId) => {
        const emojiObject = findEmojiByID(emojiId);
        if (!emojiObject) return match;

        const sendBigEmoji = forceSmall === false ? isOnlyText(text) ? "big" : "" : "";

        if (emojiObject.code) {
            return `<img title="${emojiObject.name}" data-code="${emojiObject.code}" onerror="this.src='/img/error.png'" class="inline-text-emoji ${sendBigEmoji} default" src="/img/default_emojis/${emojiObject.code}.svg">`;
        }

        return `<img title="${ChatTools.Sanitize.encodePlainText(emojiObject.name)}"
            data-filehash="${emojiObject.hash}"
            onerror="this.src='/img/error.png'"
            class="inline-text-emoji ${sendBigEmoji}"
            src="${ChatTools.Sanitize.encodePlainText(getEmojiSource(emojiObject))}">`;
    });

    if (!forceSmall && isOnlyText(replacedText)) {
        replacedText = replacedText.replace(/class="inline-text-emoji([^"]*)"/g, (m, rest) => {
            if (rest.includes("big")) return m;
            return `class="inline-text-emoji big${rest}"`;
        });
    }

    return replacedText;
}

function findEmojiByID(emojiId) {
    return emojisById.get(emojiId) ?? null;
}

async function queryGifSearch(search, page, settings) {
    return new Promise(resolve => {
        socket.emit("searchGif", {
            id: UserManager.getID(),
            token: UserManager.getToken(),
            search,
            page,
            enableSensitive: settings.enableSensitiveGifs.value,
            enableNSFW: settings.enableNSFWGifs.value
        }, function (response) {
            if (!response.error) {
                resolve(response);
            } else {
                showSystemMessage({
                    title: response.error || "",
                    text: "",
                    icon: response.type,
                    img: null,
                    type: response.type,
                    duration: 1000
                });
                resolve({gifs: []});
            }
        });
    })
}

function selectEmojiTab(element) {
    var parentnode = element.parentNode.children;

    for (let i = 0; i < parentnode.length; i++) {
        if (parentnode[i].classList.contains("SelectedTab")) {
            parentnode[i].classList.remove("SelectedTab");
        }
    }

    element.classList.add("SelectedTab");
}

function sendGif(url) {

    if (document.querySelector('.ql-editor').innerHTML.replaceAll(" ", "").length >= 1) {
        sendMessageToServer(UserManager.getID(), UserManager.getUsername(), UserManager.getPFP(), document.querySelector('.ql-editor').innerHTML);
    }
    sendMessageToServer(UserManager.getID(), UserManager.getUsername(), UserManager.getPFP(), url, true);
    closeEmojiBox();
    focusEditor()
}


async function waitForPickerImages(container, onProgress = null) {
    const images = container.querySelectorAll("img");
    let loaded = 0;

    await Promise.allSettled([...images].map(async image => {
        try {
            await image.decode();
        } finally {
            loaded++;
            if (onProgress) onProgress(loaded / images.length * 100);
        }
    }));
}

function loadPickerEntries(container, loadPage, displayPage = batch => container.appendChild(batch)) {
    container.replaceChildren();

    let page = 0;
    let loading = false;

    async function loadMore() {
        if (loading || !container.isConnected) return;
        loading = true;

        const batch = document.createDocumentFragment();
        const hasMore = await loadPage(batch, page);
        if (!container.isConnected || container.infiniteLoad !== loadMore) return;

        if (batch.childElementCount) {
            await displayPage(batch);
            if (container.infiniteLoad !== loadMore) return;
        } else if (!container.childElementCount && !hasMore) {
            container.textContent = "No results found";
        }

        page++;
        loading = false;

        if (!hasMore) {
            container.infiniteLoad = null;
        } else if (container.clientHeight && container.scrollHeight <= container.clientHeight) {
            await loadMore();
        }
    }

    ChatManager.registerMessageInfiniteLoad(container, loadMore, "bottom");
    return loadMore();
}

function clearGifContainer(container) {
    let expires = Date.now() + 5 * 60_000;

    for (let image of container.querySelectorAll(".gif-entries:nth-child(-n+2) img.gif-entry")) {
        if (!image.naturalWidth) continue;

        image.remove();
        gifPreviews.set(image.dataset.originalUrl, {image, expires});
    }

    while (gifPreviews.size > 40) {
        gifPreviews.delete(gifPreviews.keys().next().value);
    }

    container.replaceChildren();
}

function createGifEntry(gif, settings) {
    const type = gif.isNSFW ? "NSFW" : gif.isSensitive ? "Sensitive" : null;
    if (type && !settings[`enable${type}Gifs`].value) return null;

    const server = gif.host ? `https://${gif.host}` : ChatManager.gifServer;
    const url = ChatTools.Sanitize.stripHTML(`${server}/upload/${gif.fileHash}`);

    const wrapper = document.createElement("div");
    wrapper.className = "gif-entry-wrapper";

    let cached = gifPreviews.get(url);
    gifPreviews.delete(url);

    let image = cached?.image;
    if (!image || cached.expires <= Date.now()) {
        image = document.createElement("img");
        image.className = "gif-entry";
        image.referrerPolicy = "no-referrer";
        image.src = ChatManager.proxyUrl(`${url}_preview`);
        image.dataset.proxied = "1";
        image.dataset.originalUrl = url;
        image.onclick = () => sendGif(url);
    }

    wrapper.appendChild(image);

    if (type && settings[`blur${type}Gifs`].value) {
        wrapper.classList.add(type.toLowerCase());

        const notice = document.createElement("span");
        notice.className = `notice ${type.toLowerCase()}`;
        notice.textContent = type;
        wrapper.appendChild(notice);
    }

    return wrapper;
}

window.addEventListener("storage", event => {
    if (ChatManager.Settings.options[event.key]?.section !== "media") return;

    const input = document.getElementById("gif-searchbar-input");
    if (!input) return;

    clearGifContainer(document.querySelector("#gif-entry-container .gif-entries-scroll"));
    input.oninput();
});

function getGifs() {
    const header = getEmojiPickerHeaderElement();
    const gifContainer = document.getElementById("gif-entry-container");
    getEmojiContainerElement().querySelector(".emoji-variants")?.remove();
    document.getElementById("emoji-entry-container").style.display = "none";
    gifContainer.style.display = "flex";

    let existingSearch = gifContainer.querySelector("#gif-searchbar-input");
    if (existingSearch) return existingSearch.focus();

    gifContainer.innerHTML = `
        <div id="gif-searchbar">
            <input autocomplete="off" id="gif-searchbar-input" placeholder="Search GIFs..." type="text">
        </div>

        <div class="gif-entries-scroll"></div>
    `;

    const input = gifContainer.querySelector("#gif-searchbar-input");
    const results = gifContainer.querySelector(".gif-entries-scroll");
    let searchTimeout;
    let request = 0;

    async function displayGifsInPicker(batch) {
        if (!results.childElementCount) {
            results.innerHTML = `
                <div class="gif-column"></div>
                <div class="gif-column"></div>
            `;
        }

        const columns = Array.from(results.children, column => ({
            element: column,
            height: column.offsetHeight,
            list: document.createElement("div")
        }));

        const width = columns[0].element.clientWidth;
        const gap = parseFloat(getComputedStyle(results).columnGap) || 0;

        for (const image of batch.querySelectorAll("img")) {
            if (!image.naturalWidth) continue;

            const column = columns[0].height <= columns[1].height ? columns[0] : columns[1];

            column.list.appendChild(image.parentElement);
            column.height += width * image.naturalHeight / image.naturalWidth + gap;
        }

        await Promise.all(columns.map(async column => {
            if (!column.list.childElementCount) return;

            column.list.className = "gif-entries";
            await ChatTools.Dom.hideElement(column.list, 0);
            await ChatTools.Dom.showElement(column.list, 0);

            column.element.appendChild(column.list);
        }));
    }

    function search() {
        if (!input.isConnected) return;

        const query = input.value.trim();
        const settings = ChatManager.Settings.getOptions("media");
        let allGifs;

        if (results.childElementCount) clearGifContainer(results);

        return loadPickerEntries(results, async (batch, page) => {
            const current = ++request;
            ElementLoader.start(header, {
                style: "linear",
                color: "hsl(from var(--main) h s calc(l * 8))",
                value: 0
            });

            const response = allGifs ?? await queryGifSearch(query, page, settings);
            if (!input.isConnected || current !== request) return;

            let {gifs, hasMore} = response;
            if (!gifs?.length) {
                ElementLoader.stop(header);
                return;
            }

            if (hasMore == null) {
                allGifs = response;
                const start = page * 20;
                hasMore = gifs.length > start + 20;
                gifs = gifs.slice(start, start + 20);
            }

            for (const gif of gifs) {
                if (!gif?.fileHash) continue;

                const entry = createGifEntry(gif, settings);
                if (entry) batch.appendChild(entry);
            }

            await waitForPickerImages(batch, percent => {
                if (input.isConnected && current === request) ElementLoader.setValue(header, percent);
            });

            if (!input.isConnected || current !== request) return;
            ElementLoader.stop(header);

            return hasMore;
        }, displayGifsInPicker);
    }

    input.oninput = () => {
        request++;
        results.infiniteLoad = null;
        ElementLoader.stop(header);
        clearTimeout(searchTimeout);
        searchTimeout = setTimeout(search, 400);
    };

    input.focus();
    return search();
}

async function showEmojiVariants(entry, emoji, select) {
    const picker = getEmojiContainerElement();
    const container = picker.querySelector("#emoji-entry-container");
    if (!entry.isConnected || container.querySelector(".emoji-variants")) return;

    const menu = document.createElement("div");
    menu.className = "emoji-variants";
    menu.style.visibility = "hidden";
    menu.setAttribute("role", "group");
    menu.setAttribute("aria-label", "Emoji variants");

    const selected = getPreferredEmoji(emoji);

    for (const variant of [emoji, ...emoji.variants]) {
        const button = document.createElement("button");
        button.type = "button";
        button.title = variant.name;
        button.setAttribute("aria-pressed", variant.code === selected.code);

        const image = document.createElement("img");
        image.src = getEmojiSource(variant);
        image.alt = variant.name;
        button.appendChild(image);

        button.onclick = () => {
            const key = emoji.color ? "emoji-color" : "emoji-skin-tone";
            const color = getEmojiColor(variant);

            if (color) localStorage.setItem(key, color);
            else localStorage.removeItem(key);

            select(variant);
        };

        menu.appendChild(button);
    }

    container.appendChild(menu);
    await waitForPickerImages(menu);
    if (!menu.isConnected) return;

    const box = picker.getBoundingClientRect();
    const rect = entry.getBoundingClientRect();
    const left = rect.left - box.left + (rect.width - menu.offsetWidth) / 2;
    const above = rect.top - box.top - 12;
    const below = box.bottom - rect.bottom - 12;
    const openAbove = menu.offsetHeight > below && above > below;

    menu.style.maxHeight = Math.max(52, openAbove ? above : below) + "px";
    const top = openAbove ? above + 6 - menu.offsetHeight : rect.bottom - box.top + 6;

    menu.style.left = Math.max(6, Math.min(left, picker.clientWidth - menu.offsetWidth - 6)) + "px";
    menu.style.top = Math.max(6, Math.min(top, picker.clientHeight - menu.offsetHeight - 6)) + "px";
    menu.style.visibility = "";
    menu.querySelector('[aria-pressed="true"]').focus({preventScroll: true});
}

function registerEmojiVariants(entry, emoji, select) {
    entry.classList.add("has-variants");
    entry.title += " · Right-click or hold to change color";
    entry.showVariants = () => showEmojiVariants(entry, emoji, select);

    let hold;
    let held = false;

    entry.oncontextmenu = () => {
        clearTimeout(hold);
        held = true;
    };

    entry.onpointerdown = event => {
        if (event.pointerType !== "touch") return;
        held = false;

        hold = setTimeout(() => {
            entry.dispatchEvent(new MouseEvent("contextmenu", {
                bubbles: true,
                clientX: event.clientX,
                clientY: event.clientY
            }));
        }, 500);
    };

    entry.ontouchend = event => {
        if (held) event.preventDefault();
    };

    entry.onpointerup = entry.onpointercancel = entry.onpointerleave = () => clearTimeout(hold);
}

async function getEmojis(callback = null) {
    ElementLoader.stop(getEmojiPickerHeaderElement());

    const gifContainer = document.getElementById("gif-entry-container");
    const emojiContainer = document.getElementById("emoji-entry-container");
    gifContainer.style.display = "none";
    clearGifContainer(gifContainer);
    emojiContainer.style.display = "flex";

    const existingSearch = emojiContainer.querySelector(".emoji-search-input");
    if (existingSearch) {
        existingSearch.focus();
        return;
    }

    const emojiBox = getEmojiContainerElement();
    emojiBox.style.visibility = "hidden";
    emojiContainer.innerHTML = `
        <div class="emoji-group-bar"></div>
        <div class="emoji-search-wrap">
            <input class="emoji-search-input" type="text" placeholder="Search emojis..." autocomplete="off">
        </div>
        <div class="emoji-group-content"></div>
    `;

    const groupBar = emojiContainer.querySelector(".emoji-group-bar");
    const input = emojiContainer.querySelector(".emoji-search-input");
    const content = emojiContainer.querySelector(".emoji-group-content");

    if (!emojiGroups.length) await fetchEmojis();
    if (!input.isConnected) return;

    let activeGroup = emojiGroups[0];

    function closeVariants() {
        emojiContainer.querySelector(".emoji-variants")?.remove();
    }

    emojiContainer.onpointerdown = event => {
        if (!event.target.closest(".emoji-variants")) closeVariants();
    };

    emojiContainer.onkeydown = event => {
        if (event.key !== "Escape" || !emojiContainer.querySelector(".emoji-variants")) return;
        event.stopPropagation();
        closeVariants();
        input.focus();
    };

    function selectEmoji(emoji) {
        closeEmojiBox();
        if (callback) return callback(emoji);

        insertEmoji(emoji, true);
        if (!MobilePanel.isMobile()) focusEditor();
    }

    function displayEmojis() {
        const query = input.value.trim();
        const entries = query ? searchEmojis(query) : activeGroup?.emojis ?? [];
        const limit = 72;

        return loadPickerEntries(content, async (batch, page) => {
            closeVariants();
            const start = page * limit;

            for (const emoji of entries.slice(start, start + limit)) {
                const selected = getPreferredEmoji(emoji);
                const entry = document.createElement("div");
                entry.className = "emoji-entry";
                entry.title = selected.name;

                const image = document.createElement("img");
                image.className = "emoji";
                image.src = getEmojiSource(selected);
                image.alt = selected.name;
                image.draggable = false;
                entry.appendChild(image);

                if (emoji.variants) registerEmojiVariants(entry, emoji, selectEmoji);

                entry.onclick = () => {
                    if (emojiContainer.querySelector(".emoji-variants")) return;
                    selectEmoji(selected);
                };

                batch.appendChild(entry);
            }

            await waitForPickerImages(batch);
            return entries.length > start + limit;
        });
    }

    for (const group of emojiGroups) {
        const tab = document.createElement("div");
        tab.className = "emoji-group-tab";
        tab.title = group.name;

        if (group === activeGroup) tab.classList.add("active");

        const icon = document.createElement("img");
        icon.className = "emoji-group-icon";
        icon.src = group.name === "custom" ? "/img/default_pfp.png" : getEmojiSource(getPreferredEmoji(group.emojis[0]));
        tab.appendChild(icon);

        tab.onclick = () => {
            groupBar.querySelector(".active")?.classList.remove("active");
            tab.classList.add("active");

            activeGroup = group;
            input.value = "";
            displayEmojis();
        };

        groupBar.appendChild(tab);
    }

    input.oninput = displayEmojis;
    await Promise.all([waitForPickerImages(groupBar), displayEmojis()]);

    if (!input.isConnected) return;
    emojiBox.style.visibility = "";
    input.focus();
}
