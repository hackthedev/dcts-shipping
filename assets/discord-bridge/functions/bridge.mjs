import crypto from "crypto";
import Logger from "@hackthedev/terminal-logger";
import fs from "fs";
import path from "path";
import {fileURLToPath} from "url";
import {serverconfig} from "../../../modules/functions/init/config.mjs";
import {emitToChannelViewers, escapeHtml, generateId, getCastingMemberObject, sanitizeInput, updateFunction_Main} from "../../../modules/functions/main.mjs";
import {hasPermission, resolveCategoryByChannelId, resolveGroupByChannelId} from "../../../modules/functions/chat/main.mjs";
import {isMemberMuted} from "../../../modules/functions/mute-system/helpers.mjs";
import {isIdentifierBanned} from "../../../modules/functions/ban-system/helpers.mjs";
import {getLinkedMemberId, getLinkedProfile, redeemLinkCode, unlinkMember, updateLinkedProfile} from "./links.mjs";
import {saveChatMessage} from "../../../modules/functions/io.mjs";
import {saveMemberToDB} from "../../../modules/functions/mysql/helper.mjs";
import {DiscordClient} from "./client.mjs";

const WEBHOOK_NAME = "DCTS Bridge";
const DISCORD_MESSAGE_LIMIT = 2000;
const DISCORD_CDN = "https://cdn.discordapp.com";

let client = null;
const webhooks = new Map();
const failedWebhookChannels = new Set();
const relayedFromDiscord = new Set();
const LINK_COMMAND = /^!link\s+([a-f0-9]{10})$/i;

const CONFIG_PATH = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "config.json");
const HOOK_NAME = "__dctsDiscordBridgeRelay";

function parseChannels(value) {
    if (value && typeof value === "object") return value;

    const channels = {};
    for (const pair of String(value ?? "").split(",")) {
        const [dctsChannelId, discordChannelId] = pair.split("=").map(part => part.trim());
        if (dctsChannelId && /^\d+$/.test(discordChannelId ?? "")) channels[dctsChannelId] = discordChannelId;
    }
    return channels;
}

function loadSettings() {
    let config = {};
    try {
        config = JSON.parse(fs.readFileSync(CONFIG_PATH, "utf8"));
    } catch (error) {
        Logger.warn(`Discord bridge: could not read config.json (${error.message})`);
    }

    const stored = config?.settings ?? {};
    return {
        enabled: config?.enabled === true,
        token: process.env.DISCORD_BOT_TOKEN || stored.token || "",
        apiBase: process.env.DISCORD_API_BASE || stored.apiBase || "https://discord.com/api/v10",
        channels: parseChannels(stored.channels)
    };
}

let settings = loadSettings();

function getSettings() {
    return settings;
}

function getDiscordChannelId(dctsChannelId) {
    const target = getSettings().channels[String(dctsChannelId)];
    return target ? String(target) : null;
}

function getDctsChannelId(discordChannelId) {
    const entry = Object.entries(getSettings().channels).find(([, target]) => String(target) === String(discordChannelId));
    return entry ? entry[0] : null;
}

function decodeEntities(text) {
    return text
        .replace(/&nbsp;/g, " ")
        .replace(/&lt;/g, "<")
        .replace(/&gt;/g, ">")
        .replace(/&quot;/g, '"')
        .replace(/&#0?39;/g, "'")
        .replace(/&amp;/g, "&");
}

function getPublicBase() {
    const host = serverconfig?.serverinfo?.app?.url?.dcts;
    if (!host || host === "chat.example.com") return null;
    return (host.includes("://") ? host : `https://${host}`).replace(/\/+$/, "");
}

function toAbsoluteUrl(url) {
    if (typeof url !== "string" || url.length === 0) return null;
    if (/^https?:\/\//i.test(url)) return url;

    const base = getPublicBase();
    if (!base || !url.startsWith("/")) return null;
    return `${base}${url}`;
}

export function htmlToDiscordText(html) {
    let text = String(html ?? "");

    text = text.replace(/&lt;@(\d+)&gt;/g, (match, id) => {
        const name = serverconfig?.servermembers?.[id]?.name;
        return name ? `@${name}` : match;
    });

    text = text
        .replace(/<pre[^>]*>([\s\S]*?)<\/pre>/gi, (match, code) => `\n\`\`\`\n${code.replace(/<[^>]+>/g, "")}\n\`\`\`\n`)
        .replace(/<code[^>]*>([\s\S]*?)<\/code>/gi, "`$1`")
        .replace(/<(strong|b)\b[^>]*>([\s\S]*?)<\/\1>/gi, "**$2**")
        .replace(/<(em|i)\b[^>]*>([\s\S]*?)<\/\1>/gi, "*$2*")
        .replace(/<u\b[^>]*>([\s\S]*?)<\/u>/gi, "__$1__")
        .replace(/<(s|strike|del)\b[^>]*>([\s\S]*?)<\/\1>/gi, "~~$2~~")
        .replace(/<a\b[^>]*href=(["'])(.*?)\1[^>]*>([\s\S]*?)<\/a>/gi, (match, quote, href, label) => {
            const url = toAbsoluteUrl(decodeEntities(href)) ?? decodeEntities(href);
            const plainLabel = label.replace(/<[^>]+>/g, "").trim();
            return !plainLabel || plainLabel === href ? url : `${plainLabel} (${url})`;
        })
        .replace(/<(img|video|audio|source)\b[^>]*src=(["'])(.*?)\2[^>]*>/gi, (match, tag, quote, src) => ` ${toAbsoluteUrl(decodeEntities(src)) ?? ""} `)
        .replace(/<br\s*\/?>/gi, "\n")
        .replace(/<\/(p|div|li|h[1-6]|blockquote)>/gi, "\n")
        .replace(/<li\b[^>]*>/gi, "- ")
        .replace(/<[^>]+>/g, "");

    text = decodeEntities(text).replace(/\n{3,}/g, "\n\n").trim();
    if (text.length > DISCORD_MESSAGE_LIMIT) text = `${text.slice(0, DISCORD_MESSAGE_LIMIT - 1)}…`;
    return text;
}

export function discordToHtml(message) {
    let content = String(message?.content ?? "");

    for (const user of message?.mentions ?? []) {
        const name = user?.global_name || user?.username;
        if (name) content = content.replaceAll(`<@${user.id}>`, `@${name}`).replaceAll(`<@!${user.id}>`, `@${name}`);
    }

    const lines = content.split("\n").map(line => escapeHtml(line) ?? "");
    for (const attachment of message?.attachments ?? []) {
        if (/^https:\/\//i.test(attachment?.url ?? "")) lines.push(escapeHtml(attachment.url));
    }

    const html = lines.filter((line, index) => line.length > 0 || index < lines.length - 1).join("<br>");
    return html.trim().length > 0 ? `<p>${html}</p>` : "";
}

function getShadowMemberId(discordUserId) {
    const digest = crypto.createHash("sha256").update(`discord:${discordUserId}`).digest("hex");
    return (BigInt(`0x${digest.slice(0, 16)}`) % 900000000000n + 100000000000n).toString();
}

function getDiscordAvatar(user) {
    if (user?.avatar) return `${DISCORD_CDN}/avatars/${user.id}/${user.avatar}.png?size=128`;

    let index = 0;
    try {
        index = Number((BigInt(user.id) >> 22n) % 6n);
    } catch {
    }
    return `${DISCORD_CDN}/embed/avatars/${index}.png`;
}

async function ensureShadowMember(user) {
    const id = getShadowMemberId(user.id);
    const name = String(user?.global_name || user?.username || "Discord User").replace(/[<>&"']/g, "").trim().slice(0, 20) || "Discord User";
    const icon = getDiscordAvatar(user);
    const existing = serverconfig.servermembers[id];

    if (existing && existing.type !== "discord") {
        throw new Error(`Member id ${id} is already used by a regular account`);
    }

    if (existing && existing.name === name && existing.icon === icon) return existing;

    const member = existing ?? {
        id,
        token: generateId(48),
        onboarding: 1,
        loginName: null,
        password: null,
        joined: Date.now(),
        type: "discord"
    };

    member.name = name;
    member.icon = icon;
    member.lastOnline = Date.now();

    serverconfig.servermembers[id] = member;
    await saveMemberToDB(id, {
        id: member.id,
        token: member.token,
        onboarding: 1,
        name: member.name,
        icon: member.icon,
        joined: member.joined,
        lastOnline: member.lastOnline,
        type: "discord"
    });

    return member;
}

async function getWebhook(discordChannelId) {
    if (webhooks.has(discordChannelId)) return webhooks.get(discordChannelId);
    if (failedWebhookChannels.has(discordChannelId)) return null;

    try {
        const existing = await client.request("GET", `/channels/${discordChannelId}/webhooks`);
        let webhook = (existing ?? []).find(hook => hook?.token && hook?.user?.id === client.user?.id);
        if (!webhook) webhook = await client.request("POST", `/channels/${discordChannelId}/webhooks`, {name: WEBHOOK_NAME});
        if (!webhook?.id || !webhook?.token) throw new Error("Discord returned a webhook without token");

        webhooks.set(discordChannelId, {id: String(webhook.id), token: webhook.token});
        return webhooks.get(discordChannelId);
    } catch (error) {
        failedWebhookChannels.add(discordChannelId);
        Logger.warn(`Discord bridge: no webhook for channel ${discordChannelId} (${error.message}). Falling back to bot messages, grant "Manage Webhooks" to show names and avatars.`);
        return null;
    }
}

export async function relayMessageToDiscord(message) {
    try {
        if (!client || client.stopped) return;
        if (message?.type || message?.editedMsgId != null) return;

        const discordChannelId = getDiscordChannelId(message?.channel);
        if (!discordChannelId) return;

        if (relayedFromDiscord.has(message?.messageId)) return;

        const author = serverconfig.servermembers[message?.author?.id];
        if (!author || author.type === "discord") return;

        const content = htmlToDiscordText(message.message);
        if (!content) return;

        const linked = getLinkedProfile(author.id);
        const username = String(linked?.username || author.name || "DCTS User").replace(/discord|clyde/gi, "").trim().slice(0, 80) || "DCTS User";
        const avatar = linked?.avatar ?? toAbsoluteUrl(author.icon) ?? undefined;
        const webhook = await getWebhook(discordChannelId);

        if (webhook) {
            try {
                await client.request("POST", `/webhooks/${webhook.id}/${webhook.token}?wait=true`, {
                    content,
                    username,
                    avatar_url: avatar,
                    allowed_mentions: {parse: []}
                });
                return;
            } catch (error) {
                if (error.status !== 404 && error.status !== 401 && error.status !== 403) throw error;
                webhooks.delete(discordChannelId);
            }
        }

        const prefix = `**${username}**: `;
        await client.request("POST", `/channels/${discordChannelId}/messages`, {
            content: `${prefix}${content}`.slice(0, DISCORD_MESSAGE_LIMIT),
            allowed_mentions: {parse: []}
        });
    } catch (error) {
        Logger.warn(`Discord bridge: could not relay message to Discord (${error.message})`);
    }
}

async function handleLinkCommand(discordMessage, code) {
    const memberId = redeemLinkCode(code, discordMessage.author, getDiscordAvatar(discordMessage.author));
    const name = serverconfig.servermembers[memberId]?.name;
    const content = memberId && name
        ? `Your Discord account is now linked to the DCTS account "${name}".`
        : "This link code is invalid or expired.";

    try {
        await client.request("POST", `/channels/${discordMessage.channel_id}/messages`, {content, allowed_mentions: {parse: []}});
    } catch (error) {
        Logger.warn(`Discord bridge: could not answer link command (${error.message})`);
    }
}

async function getLinkedMember(discordMessage, channel) {
    const memberId = getLinkedMemberId(discordMessage.author.id);
    if (!memberId) return null;

    const member = serverconfig.servermembers[memberId];
    if (!member) {
        unlinkMember(memberId);
        return null;
    }

    updateLinkedProfile(discordMessage.author, getDiscordAvatar(discordMessage.author));

    if (await isIdentifierBanned(memberId)) return false;
    if ((await isMemberMuted(memberId))?.timestamp) return false;
    if (!await hasPermission(memberId, ["sendMessages", "viewChannel"], channel, "all")) return false;
    return member;
}

async function relayMessageToDcts(discordMessage) {
    if (!discordMessage?.author?.id || !discordMessage?.channel_id) return;
    if (discordMessage.author.id === client.user?.id) return;

    const linkCode = !discordMessage.webhook_id && !discordMessage.author.bot
        ? String(discordMessage.content ?? "").trim().match(LINK_COMMAND)
        : null;
    if (linkCode) return handleLinkCommand(discordMessage, linkCode[1]);
    if (discordMessage.webhook_id && [...webhooks.values()].some(hook => hook.id === String(discordMessage.webhook_id))) return;
    if (discordMessage.webhook_id && discordMessage.application_id && discordMessage.application_id === client.user?.id) return;

    const channel = getDctsChannelId(discordMessage.channel_id);
    if (!channel) return;

    const group = resolveGroupByChannelId(channel);
    const category = resolveCategoryByChannelId(channel);
    if (serverconfig?.groups?.[group]?.channels?.categories?.[category]?.channel?.[channel] == null) return;

    const html = sanitizeInput(discordToHtml(discordMessage)).substring(0, 8000);
    if (!html || html.trim().length === 0) return;

    const linkedMember = await getLinkedMember(discordMessage, channel);
    if (linkedMember === false) return;

    const member = linkedMember ?? await ensureShadowMember(discordMessage.author);

    let message = {
        author: {id: member.id},
        message: html,
        group,
        category,
        channel,
        room: `${channel}`,
        editedMsgId: null,
        replyMsgId: null,
        timestamp: Date.now(),
        messageId: generateId(12),
        reply: {messageId: null}
    };

    message = await getCastingMemberObject(message);
    message.author = await getCastingMemberObject(member);

    relayedFromDiscord.add(message.messageId);
    await saveChatMessage(message);
    await emitToChannelViewers(channel, "messageCreate", message);
    relayedFromDiscord.delete(message.messageId);
}

function hookOutgoingMessages() {
    if (globalThis[HOOK_NAME]) {
        globalThis[HOOK_NAME].relay = relayMessageToDiscord;
        return;
    }

    globalThis[HOOK_NAME] = {original: emitToChannelViewers, relay: relayMessageToDiscord};
    updateFunction_Main("emitToChannelViewers", `async function emitToChannelViewers(channelId, event, payload) {
        const hook = globalThis.${HOOK_NAME};
        await hook.original(channelId, event, payload);
        if (event === "messageCreate") hook.relay(payload);
    }`);
}

export async function initDiscordBridge() {
    settings = loadSettings();
    if (!settings.enabled) return;

    if (!settings.token) {
        Logger.warn("Discord bridge is enabled but no bot token is set (plugin setting token or DISCORD_BOT_TOKEN)");
        return;
    }

    if (Object.keys(settings.channels).length === 0) {
        Logger.warn("Discord bridge is enabled but no channels are linked (plugin setting channels)");
        return;
    }

    hookOutgoingMessages();

    if (typeof WebSocket === "undefined") {
        Logger.warn("Discord bridge needs a runtime with a global WebSocket (Bun or Node 22+)");
        return;
    }

    client?.stop();
    webhooks.clear();
    failedWebhookChannels.clear();

    client = new DiscordClient({
        token: settings.token,
        apiBase: settings.apiBase,
        onReady: ready => Logger.success(`Discord bridge connected as ${ready?.user?.username}, ${Object.keys(settings.channels).length} channel(s) linked`),
        onMessage: message => relayMessageToDcts(message)
    });

    try {
        await client.start();
    } catch (error) {
        Logger.error(`Discord bridge could not connect (${error.message})`);
        client = null;
    }
}
