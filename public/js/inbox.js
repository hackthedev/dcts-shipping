class Inbox {
    static mentions = [];
    static unreadDms = 0;
    static request = 0;

    static getContentHTML() {
        return `
            <div class="headerIcon inbox">
                <button type="button" popovertarget="header-inbox" title="Inbox" aria-label="Inbox">
                    <span id="inbox-indicator" hidden></span>
                </button>

                <div id="header-inbox" class="inbox-container" popover aria-label="Inbox">
                    <div class="inbox-header">
                        <h2>Inbox</h2>
                        <button popovertarget="header-inbox" popovertargetaction="hide" aria-label="Close inbox">&times;</button>
                    </div>

                    <div class="inbox-content"></div>
                </div>
            </div>
        `;
    }

    static init() {
        let inbox = document.getElementById("header-inbox");

        inbox.ontoggle = event => {
            if (event.newState === "open") this.updateInboxMessageEntries();
        };

        this.updateInboxMessageEntries();
    }

    static updateInboxMessageEntries() {
        let inbox = document.getElementById("header-inbox");
        if (!inbox) return;

        let request = ++this.request;
        let content = inbox.querySelector(".inbox-content");

        socket.emit("getAllUnread", {
            id: UserManager.getID(),
            token: UserManager.getToken(),
            inbox: true
        }, response => {
            if (!inbox.isConnected || request !== this.request) return;

            if (response?.type !== "success") {
                content.innerHTML = '<div class="inbox-empty">Could not load inbox. <button type="button">Retry</button></div>';
                content.querySelector("button").onclick = () => this.updateInboxMessageEntries();
                return;
            }

            this.mentions = response.mentions;
            this.unreadDms = response.total;

            updateUIMentions(this.mentions);
            displayHomeUnread();

            let count = this.unreadDms + this.mentions.length;
            let indicator = document.getElementById("inbox-indicator");

            indicator.hidden = !count;
            indicator.textContent = count > 99 ? "99+" : count;
            indicator.parentElement.setAttribute("aria-label", count ? `Inbox, ${count} unread` : "Inbox");

            if (!count) {
                content.innerHTML = '<div class="inbox-empty">No new messages :)</div>';
                return;
            }

            let entries = [...response.rooms, ...this.mentions];
            entries.sort((a, b) => b.createdAt - a.createdAt);
            content.replaceChildren(...entries.map(item => this.createEntry(item)));

            this.markDisplayedMessagesAsRead();
        });
    }

    static createEntry(item) {
        let entry = document.createElement("div");
        entry.className = "entry";
        entry.innerHTML = `
            <button type="button" class="inbox-open">
                <img class="avatar" alt="">
                <span class="content">
                    <span class="headline">
                        <strong></strong>
                        <span class="source"></span>
                        <time></time>
                    </span>
                    <span class="preview"></span>
                </span>
            </button>
            <button type="button" class="inbox-read" title="Mark as read" aria-label="Mark as read">&#10004;</button>
        `;

        let avatar = entry.querySelector(".avatar");
        let name = entry.querySelector("strong");
        let source = entry.querySelector(".source");
        let preview = entry.querySelector(".preview");
        let time = entry.querySelector("time");
        let date = new Date(Number(item.createdAt));

        time.title = date.toLocaleString();
        time.textContent = date.toDateString() === new Date().toDateString()
            ? date.toLocaleTimeString([], {hour: "2-digit", minute: "2-digit"})
            : date.toLocaleDateString([], {day: "numeric", month: "short"});

        if (item.roomId) {
            avatar.src = "/img/mail.png";
            avatar.classList.add("dm");
            name.textContent = item.title?.replaceAll(",", ", ") || "Direct message";
            preview.textContent = Number(item.unread) === 1 ? "1 new message" : `${item.unread} new messages`;
        }
        else {
            avatar.src = ChatManager.proxyUrl(item.author.icon || "/img/default_pfp.png");
            avatar.dataset.proxied = "1";

            name.textContent = item.author.name;
            source.textContent = `${item.reply ? "replied" : "mentioned you"} in #${item.channelName}`;

            let text = unescapeHtmlEntities(stripHTML(item.message));
            preview.textContent = text.replaceAll(`<@${UserManager.getID()}>`, "@you") || "Attachment";
        }

        let open = entry.querySelector(".inbox-open");
        open.title = item.roomId ? "Open conversation" : `Reply in #${item.channelName}`;

        open.onclick = async () => {
            document.getElementById("header-inbox").hidePopover();

            if (item.roomId) {
                ChatManager.openPagePopup("homeScreen", `/home/?dm=${encodeURIComponent(item.roomId)}`);
                return;
            }

            let {group, category, channel, messageId} = item;
            await setUrl("?" + new URLSearchParams({group, category, channel}));

            this.markAsRead({messageIds: [messageId]});
            replyToMessage(messageId);
            if (getMessageElementFromId(messageId)) navigateToMessage(messageId);
        };

        entry.querySelector(".inbox-read").onclick = () => {
            if (item.roomId) this.markAsRead({roomId: item.roomId});
            else this.markAsRead({messageIds: [item.messageId]});
        };

        return entry;
    }

    static markDisplayedMessagesAsRead() {
        let messageIds = this.mentions
            .filter(item => item.channel === UserManager.getChannel() && getMessageElementFromId(item.messageId))
            .map(item => item.messageId);

        if (messageIds.length) this.markAsRead({messageIds});
    }

    static markAsRead(data) {
        let event = data.roomId ? "markDmAsRead" : "markMentionsAsRead";

        socket.emit(event, {
            id: UserManager.getID(),
            token: UserManager.getToken(),
            ...data
        }, response => {
            if (!response || response.error) {
                showSystemMessage({title: "Could not mark as read", type: "error", duration: 3000});
                return;
            }

            this.updateInboxMessageEntries();
        });
    }
}
