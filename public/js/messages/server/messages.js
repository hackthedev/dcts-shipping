var editorContainer;
var editorToolbar;
var editorHints;

document.addEventListener("DOMContentLoaded", function () {
    editorContainer = document.querySelector('.editor-container');
    editorToolbar = document.getElementById("editor-toolbar");
    editorHints = document.getElementById("editor-hints");

    ContextMenu.registerContextMenu(
        "memberprofile",
        [
            ".memberlist-container",
            ".memberlist-container .name",
            ".memberlist-container .status",
            ".memberlist-img",
            ".mention.member",
            // vc container
            ".vc-container .participant",
            ".vc-container .participant img",
            ".user-container .user-icon",
            ".message-container .icon",
            ".message-container .username",
            // vc user from channels
            "#channeltree .category .participants .participant",
            "#channeltree .category .participants .participant .avatar",
        ],
        [
            {
                icon: "&#9878;",
                text: "Ban Member",
                callback: async (data) => {
                    let memberId = data.element.getAttribute("data-member-id");
                    if (!memberId) {
                        console.warn("Couldnt ban member because memberid wasnt found");
                        return;
                    }

                    ModActions.banUser(memberId)
                },
                condition: async (data) => {
                    let memberId = data.element.getAttribute("data-member-id");
                    if (!memberId) {
                        console.warn("Couldnt ban member because memberid wasnt found");
                        return;
                    }
                    return await UserManager.checkPermission("banMember") === true && (memberId !== UserManager.getID())
                },
                type: "error"
            },
            {
                icon: "&#9873;",
                text: "Kick Member",
                callback: async (data) => {
                    let memberId = data.element.getAttribute("data-member-id");
                    if (!memberId) {
                        console.warn("Couldnt kick member because memberid wasnt found");
                        return;
                    }

                    ModActions.kickUser(memberId)
                },
                condition: async (data) => {
                    let memberId = data.element.getAttribute("data-member-id");
                    if(!memberId) return false;
                    return await UserManager.checkPermission("kickUsers") === true && (memberId !== UserManager.getID())
                },
                type: "error"
            },
            {
                icon: "&#9873;",
                text: "Mute Member",
                callback: async (data) => {
                    let memberId = data.element.getAttribute("data-member-id");
                    if (!memberId) {
                        console.warn("Couldnt mute member because memberid wasnt found");
                        return;
                    }

                    ModActions.muteUser(memberId)
                },
                condition: async (data) => {
                    let memberId = data.element.getAttribute("data-member-id");
                    if(!memberId) return false;
                    return await UserManager.checkPermission("muteUsers") === true &&
                        (memberId !== UserManager.getID()) &&
                        data.element.querySelectorAll(".mutedMember").length === 0
                },
                type: "error"
            },
            {
                icon: "&#9873;",
                text: "Unmute Member",
                callback: async (data) => {
                    let memberId = data.element.getAttribute("data-member-id");
                    if (!memberId) {
                        console.warn("Couldnt mute member because memberid wasnt found");
                        return;
                    }

                    ModActions.unmuteUser(memberId)
                },
                condition: async (data) => {
                    let memberId = data.element.getAttribute("data-member-id");
                    if(!memberId) return false;

                    return await UserManager.checkPermission("muteUsers") === true &&
                        (memberId !== UserManager.getID()) &&
                        data.element.querySelectorAll(".mutedMember").length !== 0
                },
                type: "error"
            },
            {
                icon: "&#9741;",
                text: "Disconnect Member",
                callback: async (data) => {
                    let memberId = data.element.getAttribute("data-member-id");
                    if (!memberId) {
                        console.warn("Couldnt disconnect member because memberid wasnt found");
                        return;
                    }

                    ModActions.disconnectUser(memberId)
                },
                condition: async (data) => {
                    let memberId = data.element.getAttribute("data-member-id");
                    if(!memberId) return false;
                    return  await UserManager.checkPermission("disconnectUsers") === true && (memberId !== UserManager.getID())
                },
                type: "error"
            },
            {
                icon: "&#9741;",
                text: "Remove from Group",
                callback: async (data) => {
                    let memberId = data.element.getAttribute("data-member-id");
                    if (!memberId) {
                        console.warn("Couldnt disconnect member because memberid wasnt found");
                        return;
                    }

                    if(typeof promptRemoveDmParticipant === "function"){
                        promptRemoveDmParticipant(memberId);
                    }
                },
                condition: async (data) => {
                    return typeof promptRemoveDmParticipant === "function"
                },
                type: "error"
            },
            {
                icon: "&#10070;",
                text: "Copy ID",
                callback: async (data) => {
                    let memberId = data.element.getAttribute("data-member-id");
                    if (!memberId) {
                        console.warn("Couldnt copy member because memberid wasnt found");
                        return;
                    }

                    navigator.clipboard.writeText(memberId)
                }
            }
        ])

    ContextMenu.registerContextMenu(
        "servermessage",
        [
            ".contentRows .content",
            ".contentRows .content p",
            ".contentRows .content a",
            ".contentRows .content .iframe-container",
            ".contentRows .content span",
            ".message-container",
            ".message-container .row",
            ".message-container div"
        ],
        [
            {
                icon: "&#9998;",
                text: "Edit Message",
                callback: async (data) => {
                    let element = data.element;
                    let messageId = getMessageIdFromElement(element);
                    editMessage(messageId);
                },
                condition: async (data) => {
                    let element = data.element;
                    let memberId = getMemberIdFromElement(element);

                    return (memberId === UserManager.getID())
                },
                type: "ok"
            },
            {
                icon: "&#128465;",
                text: "Delete Message",
                callback: async (data) => {
                    let element = data.element;
                    let messageId = getMessageIdFromElement(element) || data.element?.getAttribute("data-message-id");
                    let isDM = !!document.querySelector(".threadArea")
                    let messageType = findAttributeUp(element, "data-message-type");

                    deleteMessageFromChat(messageId, messageType);
                },
                condition: async (data) => {
                    let element = data.element;
                    let memberId = getMemberIdFromElement(element);
                    return ((memberId === UserManager.getID()) || await UserManager.checkPermission("manageMessages") === true)
                },
                type: "error"
            },
            {
                icon: "&#9888;",
                text: "Report Message",
                callback: async (data) => {
                    let element = data.element;
                    let messageId = getMessageIdFromElement(element);

                    let isDM = !!document.querySelector(".dms")
                    let plainText = decodeURIComponent(element?.closest(".content")?.getAttribute("data-plain-text"))
                    UserReports.reportMessage(messageId, isDM ? "dm" : "message", plainText)
                },
                condition: async (data) => {
                    let element = data.element;
                    let memberId = getMemberIdFromElement(element);
                    return (memberId !== UserManager.getID())
                },
                type: "warning"
            }
        ])

    ContextMenu.registerContextMenu(
        "urlembed",
        [
            ".markdown-urlEmbed-container > *",
        ],
        [
            {
                icon: "&#9998;",
                text: "Copy URL",
                callback: async (data) => {
                    let element = data.element;
                    if(!element) return false;

                    let containerElement = element.closest(".markdown-urlEmbed-container");
                    let linkElement = containerElement.querySelector("a");

                    let url = linkElement.getAttribute("data-original-url");
                    await navigator.clipboard.writeText(url);
                },
                condition: async (data) => {
                    let element = data.element;
                    if(!element) return false;

                    let containerElement = element.closest(".markdown-urlEmbed-container");
                    let linkElement = containerElement.querySelector("a");

                    let url = linkElement.getAttribute("data-original-url");
                    return !!url;
                }
            }
        ])

    ContextMenu.registerDoubleClickEvent(
        "openProfileDbl",
        [".content"],
        async (data) => {
            if (data?.element) {
                let contentDiv = data.element.closest(".content:not(.reply)");
                if (!contentDiv) return;

                let messageId = contentDiv.getAttribute("data-message-id");
                let memberId = contentDiv.getAttribute("data-member-id");
                if (!messageId) return;

                // if we double click our message, lets edit it,
                // otherwise reply to it
                if (memberId === UserManager.getID()) {
                    editMessage(messageId)
                } else {
                    replyToMessage(messageId)
                }
            }
        }
    );


    ContextMenu.registerClickEvent(
        "embedImagePopup",
        [
            ".message-container .image-embed-container .image-embed",
            ".message-container .content img",
        ],
        async (data) => {
            let src = data.element.getAttribute("src");
            if (!src) {
                console.warn("Couldnt get img embed src");
                return;
            }

            // no img viewer on reactions
            if (data.element.parentNode?.classList?.contains("message-reaction-entry")) return console.warn("Reaction entry");
            showImagePopup(src)
        }
    )


    ContextMenu.registerClickEvent(
        "message_reply_navigate",
        [
            ".row.reply .content.reply"
        ],
        async (data) => {
            let messageId = data.element.getAttribute("data-message-id");
            if (messageId) {
                navigateToMessage(messageId)
            } else {
                console.warn("Couldnt navigate to message from reply because messageid wasnt found")
            }
        }
    )

    ContextMenu.registerClickEvent(
        "message_reactions_toggler",
        [
            ".message-reaction-entry"
        ],
        async (data) => {
            let messageId = findAttributeUp(data.element, "data-message-id");
            let emojiHash = findAttributeUp(data.element, "data-emoji-hash")

            let messageObj = await ChatManager.resolveMessage(messageId);
            if (messageObj?.reactions.hasOwnProperty(emojiHash)) {
                if (messageObj.reactions[emojiHash]?.includes(UserManager.getID())) {
                    removeMessageReaction(messageId, emojiHash)
                } else {
                    addMessageReaction(messageId, emojiHash)
                }
            }
        }
    )


    // embeds
    ContextMenu.registerContextMenu(
        "embeds",
        [
            ".image-embed-container img",
            ".video-embed",
            ".emoji-entry img",
            ".gif-entriey",
            ".message-container .contentRows img",
            "#popup-content img",
        ],
        [
            {
                icon: "&#9741;",
                text: "Open in new tab",
                callback: async (data) => {
                    let url = data.element.src || data.element?.getAttribute("data-src")
                    if (!url) {
                        console.warn("Couldnt copy link because src wasnt found");
                        return;
                    }

                    openNewTab(url);
                },
                condition: async (data) => {
                    let url = data.element.src || data.element?.getAttribute("data-src")
                    return url != null;
                }
            },
            {
                icon: "&#9741;",
                text: "Copy Link",
                callback: async (data) => {
                    let url = data.element?.getAttribute("data-src") || data.element?.getAttribute("data-original-url") || data.element.src
                    if (!url) {
                        console.warn("Couldnt copy link because src wasnt found");
                        return;
                    }

                    navigator.clipboard.writeText(url);
                },
                condition: async (data) => {
                    let url = data.element?.getAttribute("data-src") || data.element.src || data.element?.getAttribute("data-original-url")
                    return url != null;
                }
            },
            {
                icon: "&#127912;",
                text: "Change color",
                callback: data => data.element.closest(".emoji-entry").showVariants(),
                condition: data => typeof data.element.closest(".emoji-entry")?.showVariants === "function"
            }
        ]
    );

    socket.on('receiveDeleteMessage', async function (data) {
        try {
            var message = getMessageElementFromId(data.messageId ?? data)
            if (!message) {
                console.warn("Couldnt get message object in delete event", data);
                return;
            }

            let container = getMessageContainerFromMessage(message);
            if (!container) {
                console.warn("Couldnt get message container from message in delete event");
                return;
            }

            // now we delete the message to get the count afterwards
            message.remove();

            // also remove message actions
            if (container.querySelector(".row.reply")) {
                container.querySelector(".row.reply").remove();
            }

            // if no message left, delete entire container too
            if (container.querySelectorAll(".content").length === 0) {
                container.remove();
            }

            ChatManager.decreaseChannelMarkerCount(UserManager.getChannel());
        } catch (err) {
            console.log(err)
        }
    });


    socket.on('messageEdited', async function (message) {
        updateEditedMessage(message)
    });
})

function getContentMainContainer(){
    let container = document.getElementById("content");
    if(!container) container = document.querySelector(".layout.home > .content .dm-container > .content");
    return container
}

async function updateEditedMessage(message){
    // handling for dms
    if(message?.data){
        message = await transformDmMessage(message, "dm")
    }

    let markdownResult = await markdown(message.message, message.messageId);
    if (!markdownResult.isMarkdown) message.message = message.message.replaceAll("\n", "<br>")
    if (markdownResult.isMarkdown) message.message = markdownResult.message;

    let editElement = getMessageElementFromId(message.messageId);
    try {
        message.message = await text2Emoji(message.message)
    } catch {
    }

    let convertedMentions = await convertMention(message);


    let lastMsg = getLastMessage(getContentMainContainer())
    editElement.innerHTML = convertedMentions.text
    editElement.innerHTML = sanitizeHtmlForRender(convertedMentions.text)

    editElement.innerHTML += getMessageEditedHTML(message);
    editElement.innerHTML += createMsgActions(message.messageId);

    if (ChatTools.Scroll.isScrolledToBottom(getContentMainContainer())) ChatTools.Scroll.scrollDown(getContentMainContainer())
}

function focusEditor() {
    if (!quill) return;
    if (MobilePanel.isMobile()) return;

    quill.focus();

    requestAnimationFrame(() => {
        const len = quill.getLength();
        quill.setSelection(len - 1, 0, Quill.sources.SILENT);
    });
}

function focusElementInput(element) {
    element?.focus();

    const length =
        element?.getLength?.() ??
        element?.value?.length ??
        0;

    element?.setSelection?.(length, 0);
    element?.setSelectionRange?.(length, length);
}

function toggleEditor(value) {
    let emojiTriggerIconElement = document.querySelector("#message-actions-image");
    console.log(emojiTriggerIconElement)
    if(emojiTriggerIconElement) emojiTriggerIconElement.style.visibility = value === true ? "visible" : "hidden";
    messageInputBox.parentNode.parentNode.style.visibility = value === true ? "visible" : "hidden";
}

async function addNewMessageToChatLog(message, type = null) {
    let container = getContentMainContainer();
    let isScrolledDown = ChatTools.Scroll.isScrolledToBottom(container, 20);

    if (!message) throw new Error("No message found to display");;

    // lets increase the channel count first
    // then mark it for ourselves
    if (message?.channel) {
        ChatManager.increaseChannelMarkerCount(message.channel)
        ChatManager.setChannelMarkerCounter(UserManager.getChannel())
    }

    // the message was not created in the room we're currently in, but thats fine.
    // we will instead show the notification icon and return;
    if (message?.room !== UserManager.getChannel() && type === null) {
        ChatManager.setChannelMarker(message.channel, true);
        await updateUIIndicators(message)
        return console.warn("Not showing message");
    }

    if(type === "dm"){
        await displayMessagesInElement({
            data: [message],
            channelId: ChatManager.getUrlParams("dm"),
            container: getContentMainContainer(),
            appendTop: false,
            index: null,
            refElement: null,
            messageType: "dm",
            pingMentions: true,
            getChannel: () => {
                return ChatManager.getUrlParams("dm")
            }
        })
    }
    else{
        await displayMessagesInElement({
            data: [message],
            channelId: UserManager.getChannel(),
            container: getContentMainContainer(),
            appendTop: false,
            messageType: message?.type,
            index: null,
            refElement: null,
            pingMentions: true
        })
    }

    displayAwaitedMessages(getContentMainContainer())
    await updateUIIndicators(message)

    if (isScrolledDown) {
        ChatTools.Scroll.scrollDown(getContentMainContainer());
    }
}

function registerMessageCreateEvent() {
    socket.on('updateReactions', async function (messageObj) {
        updateMessageReactionsElementById(messageObj?.messageId);
    });


    socket.on('messageCreate', async function (message) {
        await addNewMessageToChatLog(message)

        requestAnimationFrame(async () => {
            await EventDispatcher.send("messageCreate", {
                message
            });
        })
    });
}

async function updateUIIndicators(message) {
    if (message.channel === UserManager.getChannel()) await Inbox.markAsRead(`${UserManager.getID()}-${message.messageId}`)

    setTimeout(() => {
        Inbox.updateInboxMessageEntries()
    }, 500)
}

function initQuillShit(customQuill = null){

    const Delta = Quill.import('delta');
    const Embed = Quill.import("blots/embed");

    class EmojiBlot extends Embed {
        static create(value) {
            const node = super.create();
            for (const k in value) node.setAttribute(k, value[k]);
            return node;
        }

        static value(node) {
            const out = {};
            for (const a of node.attributes) out[a.name] = a.value;
            return out;
        }
    }

    EmojiBlot.blotName = "emoji";
    EmojiBlot.tagName = "img";

    Quill.DEFAULTS.placeholder = "Write a message...";
    Quill.register(EmojiBlot);


    hljs.configure({
        languages: ['javascript', 'python', 'ruby', 'xml', 'json', 'css', "bash"]
    });


    window.quill = customQuill ?? new Quill('#editor', {
        modules: {
            syntax: true,
            toolbar: {
                container: '#editor-toolbar', handlers: {
                    'link': function (value) {
                        if (value) {
                            var href = prompt('Enter the URL');
                            if (href) {
                                quill.format('link', href);
                            }
                        } else {
                            quill.format('link', false);
                        }
                    }
                }
            },
            keyboard: {
                bindings: {
                    enter: {
                        key: 13,
                        handler: function (range, context) {
                            return false;
                        }
                    }
                }
            }
        }, theme: 'snow'
    });

    // Add a matcher specifically for image elements
    quill.clipboard.addMatcher('img', function (node, delta) {
        // Insert a newline before the image content
        return new Delta().insert('\n').concat(delta);
    });


    quill.clipboard.addMatcher('PRE', function (node, delta) {
        return delta.compose(new Delta().retain(delta.length(), {'code-block': true}));
    });

    quill.clipboard.addMatcher(Node.TEXT_NODE, function (node, delta) {
        if (node.parentNode && node.parentNode.tagName === 'PRE') {
            return delta.compose(new Delta().retain(delta.length(), {'code-block': true}));
        }
        return delta;
    });


    if(!customQuill){
        /* Quill Size begin */

        editorContainer = document.querySelector('.editor-container');
        editorToolbar = document.getElementById("editor-toolbar");
        editorHints = document.getElementById("editor-hints");
        quillContainer = document.querySelector('.ql-container');
        editor = document.querySelector('.ql-editor');

        initialToolbarHeight = editorToolbar.offsetHeight;
        initialHeight = 40; // Initial height of the editor
        maxHeight = 400; // Maximum height of the editor
        initialMargin = parseFloat(getComputedStyle(editorContainer).marginTop);
        allowEditorBlur = true;

        if(!editor) throw new Error("No editor element found for quill init!")

        editor.addEventListener('input', function (event) {
            setTyping();
        });

        // save message draft
        editor.addEventListener('keyup', function (event) {
            saveChannelMessageDraft(UserManager.getChannel());
        });

        // editor resize fix where chat wont scroll down
        const editorResizeObserver = new ResizeObserver(() => {
            let isScrolledDown =  ChatTools.Scroll.isScrolledToBottom(document.getElementById("content"));
            if(isScrolledDown) ChatTools.Scroll.scrollDown(getContentMainContainer());
        });
        editorResizeObserver.observe(editor);

        editor.addEventListener('keydown', function (event) {
            if (event.key === 'Enter' && !event.shiftKey && !ac.isActive() && !mentionAc.isActive()) {
                event.preventDefault();
                sendMessageToServer(UserManager.getID(), UserManager.getUsername(), UserManager.getPFP(), quill.root.innerHTML);
            }
        });
    }
}
/* Quill Emoji resize End */

let editMessageId = null;
let replyMessageId = null;

function cancelMessageReply() {
    replyMessageId = null;
    if (editorHints) editorHints.innerHTML = ""
}

function cancelMessageEdit() {
    editMessageId = null;
    editor.innerHTML = "";
    if (editorHints) editorHints.innerHTML = ""
}

function showRateLimitNotice() {
    let isScrolledDown = ChatTools.Scroll.isScrolledToBottom(getContentMainContainer());
    if (replyMessageId == null && editorHints) {
        if (editorHints?.querySelector("#ratelimitHint") != null) editorHints?.querySelector("#ratelimitHint").remove();

        editorHints.insertAdjacentHTML("afterbegin", `<p id="ratelimitHint" >You have been rate limited</p>`)
    }

    if (isScrolledDown) ChatTools.Scroll.scrollDown(getContentMainContainer())
}

function showSlowmodeNotice(timestamp) {
    let isScrolledDown = ChatTools.Scroll.isScrolledToBottom(getContentMainContainer());
    if (replyMessageId == null && editorHints) {
        if (editorHints?.querySelector("#slowmodeHint") != null) editorHints?.querySelector("#slowmodeHint").remove();

        editorHints.insertAdjacentHTML("afterbegin", `<p id="slowmodeHint" >Slowmode is active! You need to wait for ${getReadableDuration(new Date(timestamp))}</p>`)
    }

    if (isScrolledDown) ChatTools.Scroll.scrollDown(getContentMainContainer())
}

function replyToMessage(messageId) {
    console.log(messageId)
    if (editMessageId) cancelMessageEdit();
    if (replyMessageId == null && editorHints && editorHints?.querySelector("pre#editMsgHint") == null) {
        editorHints.insertAdjacentHTML("afterbegin", `<p id="editMsgHint" onclick='cancelMessageReply()'>You are replying to a message &#128942;</p>`)
    }
    replyMessageId = messageId;

    if (focusEditor) focusEditor()
}

function replaceUrlEmbeds(element) {
    let embeds = element.querySelectorAll(".markdown-urlEmbed-container");

    if (embeds?.length > 0) {
        for (let embed of embeds) {
            let embedLink = embed.querySelector(".markdown-urlEmbed");
            if (!embedLink) continue;

            let url = embedLink.getAttribute("href");
            let wrapper = embed.closest("[data-markdown-done]");

            if (wrapper && wrapper !== element) {
                wrapper.outerHTML = url;
            } else {
                embed.outerHTML = url;
            }
        }

        // in case we have duplicate shit
        let emptyDivs = element.querySelectorAll("div:empty");
        emptyDivs.forEach(d => d.remove());

        // wrap shit if needed
        if (!element.querySelector("p")) {
            let text = element.textContent.trim();
            if (text) element.innerHTML = `<p>${ChatTools.Sanitize.forRender(text. false)}</p>`;
        }

        element.innerHTML = ChatTools.Sanitize.forRender(element.innerHTML.replace(/\s+/g, " ").trim(), false)
    }
}

function editMessage(id) {
    if (!id) throw new Error("No messag editing id found!")
    if (replyMessageId) cancelMessageReply();

    if (editMessageId == null && editorHints && editorHints?.querySelector("pre.editMsgHint") == null) {
        editorHints.insertAdjacentHTML("afterbegin", `<p id="editMsgHint" onclick='cancelMessageEdit()'>You are editing a message &#128942;</p>`)
    }
    editMessageId = id

    let msgContent = document.querySelector(`.message-container .content[data-message-id="${id}"]`).cloneNode(true);
    if (msgContent.querySelector(".messageActions")) {
        msgContent.querySelector(".messageActions").remove()
    }

    if (msgContent.querySelector(".edit-notice")) {
        msgContent.querySelector(".edit-notice").remove()
    }

    // handle mentions
    let mentions = msgContent.querySelectorAll(".mention");
    mentions.forEach(m => {
        let raw = "";

        if (m.classList.contains("member")) {
            raw = `<@${m.getAttribute("data-member-id")}>`;
        } else if (m.classList.contains("role")) {
            raw = `<!@${m.getAttribute("data-role-id")}>`;
        } else if (m.classList.contains("channel")) {
            raw = `<#@${m.getAttribute("data-channel-id")}>`;
        }

        m.insertAdjacentText("beforebegin", raw);
        m.remove();
    });


    // replace all iframes
    const iframes = msgContent.querySelectorAll("iframe");
    // convert them back to urls
    if (iframes.length > 0) {
        iframes.forEach(iframe => {
            const src = iframe.getAttribute("src");
            const urlEl = document.createElement("p");
            urlEl.textContent = src && src.trim() !== "" ? src : "";
            iframe.parentNode.replaceChild(urlEl, iframe);
        });
    }

    // try to find emojis and remove the big classname
    let emojis = msgContent.querySelectorAll(`.inline-text-emoji.big`);

    if (emojis != null) {
        for (let i = 0; i < emojis.length; i++) {
            // Set reference
            let emoji = emojis[i];

            // Clone emoji
            emoji.classList.remove("big");
        }
    }
    editMessageId = msgContent.getAttribute("data-message-id");

    replaceUrlEmbeds(msgContent);

    setTimeout(() => {
        const regex = /<p>\s*<\/p>/gm;
        console.log(quill)
        if (quill) quill.pasteUnconverted(msgContent.innerHTML.replace(regex, ''));

        focusEditor()
    }, 1);
}

function getMemberIdFromElement(element) {
    return findAttributeUp(element, "data-member-id");
}

function findAttributeUp(element, attr, maxDepth = 10) {
    for (let i = 0; i <= maxDepth && element; i++) {
        const val = element.getAttribute?.(attr);
        if (val !== null) return val;
        element = element.parentNode;
    }
    return null;
}


function getMessageIdFromElement(element) {
    return findAttributeUp(element, "data-message-id");
}

function getMessageElementFromId(messageId) {
    return document.querySelector(`.message-container .content:not(.reply)[data-message-id="${messageId}"]`)
}

function getMessageContainerFromMessage(element) {
    return element.closest(".message-container")
}

function getMessageCountFromContainer(element) {
    return element?.querySelectorAll(".content")?.length || 0;
}

async function shouldAppendMessage(container, message, appendTop = false) {
    if (!container) throw new Error("Container wasnt supplied for shouldAppendMessage");
    let messageElement = appendTop === true ? getFirstMessage(container) : getLastMessage(container)
    let timestamp = 0

    if (messageElement?.element) {
        let lastMsgTimestamp = messageElement?.element?.getAttribute("data-timestamp")
        if (lastMsgTimestamp) timestamp = lastMsgTimestamp;
    }

    return compareTimestamps(message.timestamp, timestamp) <= 5 && String(messageElement?.element.getAttribute("data-member-id")) === String(message.author.id) && message?.reply?.messageId == null;
}

function compareTimestamps(stamp1, stamp2) {
    // Calculate time passed
    var firstdate = stamp1 / 1000;

    var seconddate = stamp2 / 1000;
    var diff = firstdate - seconddate;
    var minutesPassed = Math.round(diff / 60);

    return minutesPassed;
}

function getMessageEditedHTML(message) {
    return `
            <div class="edit-notice">
                <span>Edited </span> <span class="editedMsg">(${new Date(message.lastEdited ?? message.editedAt).toLocaleString("narrow")})</span>
            </div>
            `;
}

async function showMessageInChat({
                                     container,
                                     scrollPosition = 0,
                                     message,
                                     append = false,
                                     location = "beforeend",
                                     appendTop = false,
                                     mentions = false,
                                     pingMentions = false,
                                     waitWithDisplay = false,
                                     messageType = null,
                                 } = {}) {
    // lets do it here cauz it slows down chat loading times
    //let markdownResult = await markdown(message.message, message.messageId);
    //if (markdownResult.isMarkdown) message.message = markdownResult.message;

    // convert mentions and check if own userid is in it
    let convertedMentions = await convertMention(message);
    let isMention = false;
    message.message = sanitizeHtmlForRender(convertedMentions.text, false)

    // convert emojis
    try {
        message.message = sanitizeHtmlForRender(await text2Emoji(message.message), false)
    } catch {
    }

    // convert emojis and mentions for replies too
    if (message?.reply?.message) {
        try {
            message.reply.message = sanitizeHtmlForRender(await text2Emoji(message.reply.message), false);
        } catch {
        }

        let convertedReplyMentions = await convertMention(message.reply);
        message.reply.message = sanitizeHtmlForRender(convertedReplyMentions.text, false)
    }

    let messageElement = appendTop ? getFirstMessage(container) : getLastMessage(container);

    // create message code structure
    var messagecode = "";
    if (message.isSystemMsg === true) {
        messagecode = await createMsgHTML({
            message,
            append: append,
            isSystem: true,
            isMention,
            waitWithDisplay,
            messageType
        });
    } else {
        // dont append if the previous message was a system message
        if (messageElement?.element?.classList.contains("system")) append = false;
        messagecode = await createMsgHTML({
            message,
            append,
            isSystem: false,
            isMention,
            waitWithDisplay,
            messageType
        });
    }

    // display it
    if (append === true && !message?.isSystemMsg) {
        if (messageElement?.element && !messageElement?.element?.classList.contains("system")) {
            if (appendTop) {
                let firstMessage = getFirstMessage(container);
                if (firstMessage?.parent) {
                    firstMessage.parent.querySelector(".contentRows")?.insertAdjacentHTML(location, messagecode);
                    await resolveMentions(message, pingMentions)
                    return;
                }
            } else {
                messageElement.element?.parentNode?.insertAdjacentHTML(location, messagecode);
                await resolveMentions(message, pingMentions)
            }
            return;
        }
    }

    addToChatLog(container, messagecode, appendTop);
    await resolveMentions(message, pingMentions)
}


function truncateText(text, length) {
    return ChatTools.Sanitize.truncateText(text, length);
}

function hidePopup() {
    let popup = document.querySelector("#popup-container");
    let popupContent = document.querySelector("#popup-content");

    popupContent.style.opacity = "0";
    popup.style.opacity = "0";

    setTimeout(() => {
        popup.style.display = "none";
    }, 250)
}

function showPopup() {
    let popup = document.querySelector("#popup-container");
    let popupContent = document.querySelector("#popup-content");

    popupContent.innerHTML = "";
    popup.style.display = "flex";

    // render tick
    setTimeout(() => {
        popupContent.style.opacity = "1";
        popup.style.opacity = "1";
    }, 1)

    popupContent.onclick = hidePopup;
}

function showImagePopup(src) {
    let popup = document.querySelector("#popup-container");
    let popupContent = document.querySelector("#popup-content");

    if (popup && popupContent && src) {

        showPopup();
        let img = document.createElement("img");
        img.src = src;

        popupContent.appendChild(img);
        img.onclick = hidePopup;
        popup.onclick = hidePopup;
    } else {
        console.log("no sourrce or smtrhg")
    }
}

function navigateToMessage(messageId) {
    let message = document.querySelector(`.message-container .content:not(.reply)[data-message-id="${messageId}"]`);
    if (message) {
        message.scrollIntoView({behavior: "smooth"});

        if (!message.classList.contains("highlight")) {
            message.classList.add("highlight");
            setTimeout(() => {
                message.classList.remove("highlight");
            }, 2000)
        }
    } else {
        console.log("Couldnt find message for navigation")
    }
}

function deleteMessageFromChat(id, type = "message") {
    let isScrolledDown = ChatTools.Scroll.isScrolledToBottom(getContentMainContainer())

    socket.emit("deleteMessage", {
        id: UserManager.getID(),
        token: UserManager.getToken(),
        messageId: id,
        group: UserManager.getGroup(),
        category: UserManager.getCategory(),
        channel: UserManager.getChannel(),
        type
    }, function (response) {
        if(isScrolledDown) ChatTools.Scroll.scrollDown(getContentMainContainer());
    });
}

async function updateMessageReactionsElementById(messageId, container = getContentMainContainer()) {
    let wasScrolledDown = ChatTools.Scroll.isScrolledToBottom(container);

    let contentContainer = document.querySelector(`.message-container .content:not(.reply)[data-message-id="${messageId}"]`);
    let reactionRow = document.querySelector(`.message-reaction-row[data-message-id="${messageId}"]`);

    let messageObj = await ChatManager.resolveMessage(messageId);
    if (!messageObj) return console.error(`Couldnt find message object for message reaction update ${messageId}`);

    // no reactions were present so add the container
    if (!reactionRow) {
        contentContainer.innerHTML += await getMessageReactionsHTML(messageObj);
        reactionRow = document.querySelector(`.message-reaction-row[data-message-id="${messageId}"]`);
    }

    reactionRow.outerHTML = await getMessageReactionsHTML(messageObj);

    if (wasScrolledDown) ChatTools.Scroll.scrollDown(getContentMainContainer())
}

async function getMessageReactionsHTML(messageObj) {
    if (!messageObj?.reactions || Object.keys(messageObj?.reactions)?.length === 0) return "";

    let row = document.createElement("div");
    row.innerHTML =
        `
        <div class="message-reaction-row" data-message-id="${messageObj.messageId}"></div>
        `;

    let reactionRowContainer = row.querySelector(".message-reaction-row");

    for (let emojiHash in messageObj.reactions) {
        let emojiObj = findEmojiByID(emojiHash);
        if (!emojiObj) {
            console.error("Emoji Obj not found")
            continue
        }

        reactionRowContainer.innerHTML += getEmojiReactionRowEntryHTML(messageObj, emojiObj);
    }

    return row.innerHTML;

    function getEmojiReactionRowEntryHTML(messageObj, emojiObj) {
        let emojiPath = emojiObj?.code ? `/img/default_emojis/${sanitizeHtmlForRender(emojiObj.code, false)}.svg` : `/emojis/${sanitizeHtmlForRender(emojiObj.filename, false)}`;
        let emojiDetails = extractEmojiDetails(emojiObj);
        let emojiHash = emojiDetails[0]

        if (!emojiHash) {
            console.error(`Emoji hash not found for emoji in reactions for message ${messageObj.messageId}: ${emojiObj?.filename} { ${emojiDetails}`)
            return "";
        }

        let hasReacted = messageObj.reactions[emojiHash].includes(UserManager.getID());

        return `
            <div class="message-reaction-entry ${hasReacted ? 'reacted' : ""}" data-message-id="${messageObj.messageId}" data-emoji-hash="${emojiHash}">
                <img class="inline-text-emoji" src="${emojiPath}">
                <span>${messageObj.reactions[emojiHash]?.length}</span>
            </div>    
        `
    }
}

async function createMsgHTML({
                                 message,
                                 append = false,
                                 isSystem = false,
                                 isMention = false,
                                 waitWithDisplay = false,
                                 createActions = true,
                                 messageType = null
                             } = {}) {

    let isSigned = message?.sig?.length > 10;
    let reply = message?.reply;

    if (message?.lastEdited != null || message?.editedAt != null) {
        message.editCode = getMessageEditedHTML(message);
    }

    // dm compatibility
    if (!message?.timestamp && message?.ts) {
        message.timestamp = message.ts;
    }

    // consider this a fallback. should be avoided as it makes the
    // chat slower. if this would happen a lot consider something wrong with
    // the server as the server should supply it already.
    if (!message?.author?.name && message?.author?.id !== 0) {
        message.author = await ChatManager.resolveMember(message?.author?.id) || message.author;
    }

    let isMuted = message?.author?.isMuted;
    let isBanned = message?.author?.isBanned;
    let isAdmin = message?.isAdmin

    // todo: requires the report feature to be overhauled
    let isReported = message?.isReported === true

    let messageReactionsRow = await getMessageReactionsHTML(message);
    let isThirdPartyMessageType = messageType != null && messageType !== "dm" && messageType !== "text";
    let sanitized = ChatTools.Sanitize.forRender(message.message, isThirdPartyMessageType) ?? null;

    // bug fix
    if (!/<p\b[^>]*>/i.test(sanitized)) {
        sanitized = `<p>${sanitized}</p>`;
    }

    if(sanitized.trim().length === 0) sanitized = "<span style='color: orange;font-size: 10px;'>[ UNSUPPORTED CONTENT ]</span>";

    let messageRow =
        `
        <div class="content ${isSystem ? "system" : ""} ${waitWithDisplay ? "waitForDisplay" : ""}"  
            ${message?.plainText ? `data-plain-text="${ChatTools.Sanitize.unescapeHtmlEntities(ChatTools.Sanitize.forRender(encodeURIComponent(message.plainText), false), true)}"` : ""}
            data-message-id="${message.messageId}" 
            data-member-id="${ChatTools.Sanitize.unescapeHtmlEntities(ChatTools.Sanitize.forRender(message?.author?.id, false), true)}" 
            data-timestamp="${message.timestamp}"
            ${messageType ? `data-message-type="${messageType}"` : ""}>
            
            ${createActions === true ? createMsgActions(message?.author?.id, isSystem) : ""}
            ${sanitized}  ${message?.editCode ? message?.editCode : ""}    
            
            ${messageReactionsRow ? messageReactionsRow : ""}
        </div>
        `

    if (append === true && isSystem === false && reply?.messageId == null) {
        return messageRow;
    }

    if (!message?.author?.name) message.author.name = "Unkown Member?";
    if (reply?.messageId && !reply?.author?.name) message.author.name = "Unkown Member?";


    let colorStyle = `color: ${message?.author?.color === "#000000" && !message?.author?.background ? "white" : message?.author?.color}; 
                            background: ${message?.author?.background ?? ""}; 
                            background-clip: ${message?.author?.backgroundClip ?? ""}`

    // if message was a reply
    let replyCode = "";
    if (reply?.messageId) {

        let replyColorStyle = `color: ${reply?.author?.color === "#000000" && !reply?.author?.background ? "white" : reply?.author?.color}; 
                            background: ${reply?.author?.background ?? ""}; 
                            background-clip: ${reply?.author?.backgroundClip ?? ""}`

        replyCode = `
            <div class="row reply" data-message-id="${reply?.messageId}" data-member-id="${stripHTML(reply?.author?.id, false)} ${messageType ? `data-message-type="${messageType}"` : ""}">            
                <!-- very creative name indeed -->
                <div class="box"></div>
            
                <div class="icon-container">    
                    <img class="icon" draggable="false" src="${ChatTools.Sanitize.forRender(reply?.author?.icon, false)}" data-member-id="${ChatTools.Sanitize.forRender(reply?.author?.id, false)}" onerror="this.src = '/img/default_pfp.png';">
                </div>
                <div class="meta">
                    <label class="username" data-member-id="${unescapeHtmlEntities(ChatTools.Sanitize.forRender(reply?.author?.id, false), true)}" style="${replyColorStyle};">
                        ${ChatTools.Sanitize.forRender(ChatTools.Sanitize.truncateText(reply?.author?.name, 25), isThirdPartyMessageType)}
                    </label>
                </div>
                <div class="content reply" data-message-id="${reply?.messageId}" data-member-id="${ChatTools.Sanitize.forRender(reply?.author?.id, false)}" data-timestamp="${reply?.timestamp}">
                    ${ChatTools.Sanitize.unescapeHtmlEntities(ChatTools.Sanitize.forRender(reply?.message), isThirdPartyMessageType) || "[ Click to view message ]"} 
                </div>
            </div>
        `;
    }

    return `
        <div class="message-container ${isSystem ? "system" : ""} ${isBanned && isAdmin ? "banned" : ""} ${waitWithDisplay ? "waitForDisplay" : ""}" 
            data-member-id="${message?.author?.id}"
            ${messageType ? `data-message-type="${messageType}"` : ""}>
            
            ${replyCode}
            <div class="row ${isSystem === true ? `system` : ""}" data-message-id="${message?.messageId}" data-member-id="${message?.author?.id}">
                ${isSystem !== true ?
                `<div class="icon-container">
                    <img class="icon" draggable="false" src="${ChatTools.Sanitize.forRender(message?.author?.icon, false)}" data-member-id="${ChatTools.Sanitize.forRender(message?.author?.id, false)}" onerror="this.src = '/img/default_pfp.png';">
                </div>` : ""}
                
               <div class="content-container" data-message-id="${message?.messageId}" data-member-id="${message?.author?.id}"> <!-- for the flex layout -->
                     <div class="meta">                     
                        ${isSystem !== true ?
                            `<label class="username" 
                            data-member-id="${ChatTools.Sanitize.forRender(message?.author?.id, false)}" 
                            style="${colorStyle}">
                                ${ChatTools.Sanitize.unescapeHtmlEntities(ChatTools.Sanitize.forRender(truncateText(message?.author?.name, 30), true))
                            }</label>` : ""}
                        
                        <div class="badge-${message?.type}"></div>                    
                        
                        <div class="timestamp" data-timestamp="${message.timestamp}">
                            ${new Date(message.timestamp).toLocaleString("narrow")}
                            
                            <!-- fuck i love programming -->
                            ${isSigned === true ? "<span>&bull;</span>" : ""}
                            <span class="meta-icon ${isSigned ? "visible": ""}" style="filter: grayscale(75%);" title="Signed Message">
                                ${isSigned ? `&#128272;` : ""}
                            </span> 
                            
                            <!-- fuck i love programming -->
                            ${isReported === true && isBanned === false ? "<span>&bull;</span>" : ""}
                            <span class="meta-icon ${isReported ? "visible": ""}" style="filter: grayscale(0%);color: indianred;" title="Reported Message">
                                ${isReported && isBanned === false ? `${Icon.display("flag")}` : ""}
                            </span>
                            
                            <!-- banned indicator -->
                            ${isBanned === true ? "<span>&bull;</span>" : ""}
                            <span class="meta-icon ${isBanned ? "visible": ""}" style="filter: grayscale(100%);color: indianred;" title="Banned member">
                                ${isBanned ? `${Icon.display("ban")}` : ""}
                            </span>
                            
                            <!-- muted (L) indicator -->
                            ${isMuted === true && isBanned === false ? "<span>&bull;</span>" : ""}
                            <span class="meta-icon ${isMuted ? "visible": ""}" style="filter: grayscale(20%);color: indianred;" title="Muted member">
                                ${isMuted && isBanned === false ? `${Icon.display("muted")}` : ""}
                            </span>
                        </div>
                     </div>
                    
                     <div class="contentRows" data-member-id="${ChatTools.Sanitize.forRender(message?.author?.id, false)}">
                        ${messageRow}
                     </div>
                    
               </div>
            </div>
        </div>`
}

function actionReply(element) {
    if (!element) {
        console.warn("Cant reply because no element supplied");
        return;
    }

    let messageContent = element.closest(".message-container .content:not(.reply)");
    if (!messageContent) {
        console.warn("Cant reply because no message content was found");
        return;
    }

    // dont reply to system messages
    if (messageContent.classList.contains("system")) {
        console.warn("Cant repply to system messages");
        return;
    }

    let messageId = messageContent.getAttribute("data-message-id");
    if (!messageId) {
        console.warn("Cant reply because no message id was found");
        return;
    }

    replyToMessage(messageId);
}

function reactToMessageFromAction(element) {
    if (!element) {
        console.error("couldnt react to message from action as element wasnt found");
        return;
    }

    let contentContainer = element.closest(".content");
    if (!contentContainer) {
        console.error("couldnt react to message from action as content container wasnt found");
        return;
    }

    let messageId = contentContainer.getAttribute("data-message-id");
    let memberId = contentContainer.getAttribute("data-member-id");

    let clientRec = element.getBoundingClientRect();
    if (!messageId) {
        console.error("couldnt react to message from action as message id wasnt found");
        return;
    }

    showEmojiPicker(clientRec.x, clientRec.y, async (emoji) => {
        let emojiDetails = extractEmojiDetails(emoji);
        let emojiHash = emojiDetails[0]

        addMessageReaction(messageId, emojiHash, emoji?.default);
    }, true);
}

async function addMessageReaction(messageId, emojiHash, isDefault = false) {
    socket.emit("addMessageReaction", {
        id: UserManager.getID(),
        token: UserManager.getToken(),
        messageId,
        emojiHash,
        default: isDefault
    }, async (response) => {
        if (response?.error) {
            showSystemMessage({
                title: "Error while reacting",
                message: response.error,
                type: "error"
            })
        }
    })
}

async function removeMessageReaction(messageId, emojiHash) {
    socket.emit("removeMessageReaction", {
        id: UserManager.getID(),
        token: UserManager.getToken(),
        messageId,
        emojiHash
    }, async (response) => {
        if (response?.error) {
            console.log(response.error);
            showSystemMessage({
                title: "Error while reacting",
                message: response.error,
                type: "error"
            })
        }
    })
}

function createMsgActions(messageId, isSystem = false) {

    return `<div class="messageActions">
                ${isSystem === false ? `<button style="" title="React" class="react" onclick="reactToMessageFromAction(this)">&#x1f412;</button>` : ""}
                ${isSystem === false ? `<button style="" title="Reply" onclick="actionReply(this)">&#10149;</button>` : ""}
                
                <!--
                <button class="approve">&#10004;</button>
                <button class="reject">&#10008;</button>
                <button class="delete">&#128465;</button>
                -->
            </div>`
}

function getUrlFromText(text) {
    return ChatTools.Media.getUrlFromText(text);
}

async function transformDmMessage(message, messageType){
    if(messageType === "dm" && message?.message === undefined){
        let messageAuthorId = message?.data?.author?.id;
        let isMine = messageAuthorId === UserManager.getID();

        // verification will be handled above so we just make the dms compatible now
        message.message = await getMessageText(message, isMine, messageAuthorId);
        message.author = message?.meta?.author;
        message.timestamp = message?.meta?.timestamp;
        message.sig = message?.data?.sig
        message.messageId = message?.meta?.messageId;
        message.lastEdited = message?.meta?.editedAt;

        // resolve reply. painful
        if (message?.meta?.reply?.meta?.messageId?.length === 12) {
            let reply = message.meta.reply;
            let replyId = message?.meta?.reply?.meta?.messageId;
            let replyAuthorId = reply?.meta?.author?.id;
            let replyIsMine = replyAuthorId === UserManager.getID();

            message.reply = {
                messageId: replyId,
                message: await getMessageText(reply, replyIsMine),
                author: reply.meta.author,
                timestamp: reply.meta.timestamp,
            };
        }
    }

    return message;
}

async function displayMessagesInElement({
                                            data,
                                            channelId,
                                            container,
                                            appendTop = false,
                                            index = -1,
                                            scrollPosition = null,
                                            getChannel = null,
                                            getLoadingElement = null,
                                            messageType = null,
                                            pingMentions = false
                                        } = {}) {

    let firstMessage = getFirstMessage(container);

    let loaded = 0;
    let channelbar = typeof getLoadingElement === "function" ? getLoadingElement() : document.querySelector("#channelname-bar");

    for (let message of appendTop ? data.reverse() : data) {
        // if user switches channel we cancel this shit
        message = await transformDmMessage(message, messageType)
        if(!messageType) messageType = message?.type ?? null

        if (!getChannel) {
            if (channelId !== UserManager.getChannel()) return;
        } else {
            if (channelId !== await getChannel()) return;
        }

        try {
            // stop trying to fetch new messages on last message
            if (data.length <= 1 && firstMessage) {
                let firstMessageTimestamp = Number(firstMessage?.element?.getAttribute("data-timestamp")) || null;

                if (firstMessageTimestamp) {
                    if (firstMessageTimestamp === message.timestamp) {
                        Clock.stop("load_messages")
                        return;
                    }
                }
            }

            // dont show messages again if duplicate
            let duplicate = document.querySelector(`#content .message-container .content:not(.reply)[data-message-id='${message.messageId}']`)
            if (duplicate != null) {
                continue;
            }

            // to append messages on the top
            let location = "beforeend";
            if (appendTop && index !== -1) location = "afterbegin";

            if (await shouldAppendMessage(container, message, appendTop) === true) {
                await showMessageInChat({
                    container,
                    scrollPosition,
                    message,
                    append: true,
                    location,
                    appendTop,
                    waitWithDisplay: true,
                    messageType,
                    pingMentions
                });
            } else {
                await showMessageInChat({
                    container,
                    scrollPosition,
                    message,
                    append: false,
                    location,
                    appendTop,
                    waitWithDisplay: true,
                    messageType,
                    pingMentions
                });
            }

            // this will help with the mentions etc
            if (Inbox.isUnread(message?.messageId) && message?.messageId) {
                console.log("is unread")
                await Inbox.markAsRead(Inbox.getInboxIdFromMessageId(message.messageId))
            }

            loaded++;
            let percent = (loaded / data.length) * 100
            ElementLoader.setValue(channelbar, percent)
        } catch (error) {
            console.error(`Error processing message with ID ${message.messageId}:`, error);
        }
    }
}

async function getChatlog(container, index = -1, appendTop = false, preventDispatch = false) {
    if (UserManager.getChannel() === null) return
    if (!container) throw new Error("Container wasnt supplied for chatlog");

    let channelId = UserManager.getChannel();
    let refElement = getFirstMessage(container)?.element
    let channelbar = document.querySelector("#channelname-bar");

    if(preventDispatch === false){
        await EventDispatcher.send("getChatLog", {
            container, index, appendTop, channelId, channelType: await getCurrentChannelType(channelId), firstElement: refElement, preventDispatch
        });
    }

    ElementLoader.start(channelbar, {
        style: "linear",
        color: "hsl(from var(--main) h s calc(l * 8))",
        value: 0
    });

    Clock.start("load_messages_request")
    Clock.start("load_messages_total")

    socket.emit("getChatlog", {
        id: UserManager.getID(),
        token: UserManager.getToken(),
        channelId: UserManager.getChannel(),
        index
    }, async (response) => {
        Clock.stop("load_messages_request")

        // reset chat
        if (response?.error === "denied") container.innerHTML = ""; // nuhuh
        if (response.data == null) {
            console.log("Data was null - history");
            Clock.stop("load_messages_total")
            ElementLoader.stop(channelbar);
            return;
        }
        if (response.type === "voice") {
            Clock.stop("load_messages_total")
            ElementLoader.stop(channelbar);
            return;
        }

        Clock.start("load_messages_processing")
        const renderer = document.createElement("div");
        document.body.appendChild(renderer);

        await displayMessagesInElement({
            data: response.data,
            channelId,
            container: renderer,
            appendTop,
            index,
            refElement,
        })

        if (channelId !== UserManager.getChannel()) {
            ElementLoader.stop(channelbar);
            Clock.stop("load_messages_processing")
            renderer.remove();
            return;
        }

        const frag = document.createDocumentFragment();
        while (renderer.firstElementChild) {
            frag.appendChild(renderer.firstElementChild);
        }
        renderer.remove();
        container.insertBefore(frag, container.firstElementChild);

        Clock.stop("load_messages_processing")

        if (response.data.length === 0 && UserManager.getChannel() && container.innerText.trim().length === 0) {
            container.insertAdjacentHTML("beforeend", `<div class="no-data-indicator" style="width: 100%;text-align: center; color: gray; font-style: italic;display: block !important; float: left !important;" id="msg-0">No messages yet... be the first one!</div>`);
        }
        else{
            let noDataIndicator = getContentMainContainer().querySelector(".no-data-indicator");
            if(noDataIndicator) noDataIndicator.remove();
        }

        ChatManager.setChannelMarkerCounter(UserManager.getChannel())
        ChatManager.setChannelMarker(UserManager.getChannel(), false)

        if (!appendTop) {
            displayAwaitedMessages(container)

            // just scroll down as we dont have any anchor anyway
            ChatTools.Scroll.toggleSmoothScroll(getContentMainContainer(), false)
            ChatTools.Scroll.scrollDown(getContentMainContainer());
            ChatTools.Scroll.toggleSmoothScroll(getContentMainContainer(), true)

            updateMarkdownLinks(2000)
        } else {
            if (appendTop) {
                displayAwaitedMessages(container)
            }
        }

        Clock.stop("load_messages_total")
        ElementLoader.stop(channelbar);

        Inbox.updateInboxMessageEntries();

        await EventDispatcher.send("getChatLog_finish", {
            container, index, appendTop, channelId, channelType: await getCurrentChannelType(channelId), firstElement: refElement, preventDispatch
        });
    });
}

function waitForStableValue(getValueFn, stableMs, callback) {
    let last = getValueFn();
    let timeout = null;

    const check = () => {
        const now = getValueFn();
        if (now !== last) {
            last = now;
            if (timeout) clearTimeout(timeout);
            timeout = setTimeout(callback, stableMs);
        }
        requestAnimationFrame(check);
    };

    requestAnimationFrame(check);
}

function displayAwaitedMessages(container) {
    let messages = container.querySelectorAll(".waitForDisplay");
    messages.forEach(message => {
        message.classList.remove("waitForDisplay");
    })
}

function addToChatLog(element, text, appendTop = false, force = true) {
    element.insertAdjacentHTML(appendTop ? "afterbegin" : "beforeend", text);
}


function getFirstMessage(container) {
    if (!container) throw new Error("Container wasnt supplied");
    let message = container.querySelectorAll(".message-container .content:not(.reply)")[0];
    if (!message) {
        return null;
    }

    let parent = message.closest(".message-container");
    let memberId = message.getAttribute("data-member-id");
    let messageId = message.getAttribute("data-message-id");

    return {
        parent,
        element: message,
        memberId,
        messageId
    }
}

function getLastMessage(container) {
    if (!container) throw new Error("Container wasnt supplied");
    let elements = container.querySelectorAll(".message-container .content:not(.reply)");
    let lastMessageInChat = elements[elements.length - 1];

    if (lastMessageInChat) {
        let messageContainer = lastMessageInChat.closest(".message-container");

        let usernameElement = messageContainer.querySelector(".username");
        if (!usernameElement) {
            console.warn("Couldnt get last message because username element wasnt found")
            return null;
        }

        let userId = usernameElement.getAttribute("data-member-id");
        if (!userId) {
            console.warn("Couldnt get last message because user id wasnt found")
            return null;
        }

        return {
            parent: messageContainer,
            element: lastMessageInChat,
            userId
        }
    }
}

function handleChannelMessageDrafting(channelId) {
    if (!channelId) throw new Error("Channel id is missing");
    let channelDraft = getChannelMessageDraft(channelId);

    if (channelDraft) {
        const regex = /<p>\s*<\/p>/gm;
        if (quill) quill.pasteUnconverted(channelDraft.replace(regex, ''));
    } else {
        editor.innerHTML = "";
    }
}

function saveChannelMessageDraft(channelId, overwrite) {
    if (!channelId) throw new Error("Channel id is missing");
    localStorage.setItem(`message_draft_${channelId}`, overwrite !== undefined ? overwrite : editor?.innerHTML || null)
}

function getChannelMessageDraft(channelId) {
    if (!channelId) throw new Error("Channel id is missing");

    let data = localStorage.getItem(`message_draft_${channelId}`);
    if (data === "null") return null;

    return data
}
