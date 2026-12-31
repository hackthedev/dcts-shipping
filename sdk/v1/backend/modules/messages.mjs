import BaseBuilder from "./baseBuilder.mjs";


export default new class {
    Builder = class extends BaseBuilder {
        static validators = {
            messageId: [value => (typeof value === "string" && value.trim().length > 0) || value === null, "Message id must be a string or null"],
            channel: [value => typeof value === "string" && value.trim().length > 0, "Channel id must be a non empty string"],
            room: [value => typeof value === "string" && value.trim().length > 0, "Room id must be a non empty string"],
            message: [value => typeof value === "string" && value.trim().length > 0, "Message must be a non empty string"],
            type: [value => (typeof value === "string" && value.trim().length > 0) || value === null, "Message type must be a string or null"],
            timestamp: [value => typeof value === "number", "Timestamp must be a unix timestamp number"],
            editedAt: [value => typeof value === "number" || value === null, "Timestamp must be a unix timestamp number or null"],
            "author.id": [value => typeof value === "string" && value.length === 12, "Author id must be a string with 12 characters"],
        }

        constructor(customData = {}) {
            super();
            this.data = {
                messageId: null,
                channel: null,
                room: null,
                message: null,      // content as string. supports html
                type: null,         // used for plugins. null = default dcts message
                timestamp: null,    // when the message was created
                editedAt: null,     // when it was edited
                author: {
                    id: null,       // author id only!
                },
                ...customData
            }
        }

        setAuthor(authorId) {
            return this.setValue("author.id", authorId);
        }

        setEditedTimestamp(timestamp = null) {
            return this.setValue("editedAt", timestamp);
        }

        setCreatedTimestamp(timestamp = Date.now()) {
            return this.setValue("timestamp", timestamp);
        }

        setType(type = null) {
            return this.setValue("type", type);
        }

        setContent(content) {
            return this.setValue("message", content, true);
        }

        setChannel(channelId) {
            this.setValue("channel", channelId);
            return this.setValue("room", channelId);
        }
    }
}
