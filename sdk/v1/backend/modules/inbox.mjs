import nodeFetch from "node-fetch";

import {inbox} from "../../../../index.mjs";
import {serverconfig} from "../../../../modules/functions/init/config.mjs";
import {checkAndUnbanPublicKey} from "../../../../modules/functions/ban-system/helpers.mjs";
import {signer} from "../../../../modules/functions/init/general.mjs";
import {getActiveServerId, getSetting} from "../../../../modules/functions/servers.mjs";
import {assertSafeUrl, safeAgent} from "../../../../modules/functions/network.mjs";
import {queryDatabase} from "../../../../modules/functions/mysql/mysql.mjs";
import {hasPermission, resolveChannelById} from "../../../../modules/functions/chat/main.mjs";
import {processMessageObject} from "../../../../modules/sockets/resolveMessage.mjs";
import {io} from "../../../../modules/functions/init/sockets.mjs";
import JSONTools from "@hackthedev/json-tools";
import {getChatMessageById} from "../../../../modules/functions/mysql/helper.mjs";
import {escapeHtml} from "../../../../modules/functions/main.mjs";
import {sanitizeHTML} from "../../../../modules/functions/sanitizing/functions.mjs";


const dmInboxJoin = `
    INNER JOIN dms d ON d.serverId = ?
        AND d.messageId = SUBSTRING_INDEX(i.customId, ':', -1)
        AND i.customId = CONCAT('dm:', d.serverId, ':', i.targetId, ':', d.messageId)
    INNER JOIN dm_rooms r ON r.serverId = d.serverId AND r.roomId = d.roomId
    INNER JOIN dm_room_participants p ON p.serverId = d.serverId
        AND p.roomId = d.roomId AND p.memberId = i.targetId`;


const Inbox = new class {
    async beforeMessage(message, target){
        if(!message.test && !Inbox.getHomeServer(message.author.home_server)) return false;

        let ban = await checkAndUnbanPublicKey(message.author.publicKey);
        if(ban?.result) return false;

        if(target) return true;

        let identifier = message.targetIdentifier;

        let member = Object.values(serverconfig.servermembers).find(member => {
            if(!member?.publicKey || !member.isVerifiedKey) return false;

            return member.publicKey === identifier || signer.generateGid(member.publicKey) === identifier;
        });

        if(!member) return false;

        return !!await Inbox.getDmAccount(member);
    }


    async getDmAccount(member, updateHost = false){
        if(!member?.publicKey || !member.isVerifiedKey) return null;

        let publicKey = member.publicKey;
        let gid = signer.generateGid(publicKey);
        let account = await inbox.getGidTable(gid);

        if(account && (account.gid !== gid || account.publicKey !== publicKey)) return null;

        let homeServer = this.getHomeServer(member.homeServer)
            ?? this.getHomeServer(account?.home_server)
            ?? this.getHomeServer(getSetting("url"));

        if(!homeServer) return null;

        if(!account || (updateHost && account.home_server !== homeServer)){
            await inbox.updateGidTable({
                gid,
                publicKey,
                home_server: homeServer
            });

            account = await inbox.getGidTable(gid);
        }

        if(!account?.rowId || account.publicKey !== publicKey) return null;

        // dont overwrite their messenger profile
        if(!await inbox.getProfile(gid)){
            await inbox.updateProfileTable({
                gid_table_ref: account.rowId,
                name: member.name?.slice(0, 255),
                icon: member.icon?.slice(0, 500),
                banner: member.banner?.slice(0, 500),
                signature: member.status?.slice(0, 4000)
            });
        }

        return account;
    }


    getHomeServer(address){
        if(typeof address !== "string" || !address.length || address.length > 255) return null;

        try{
            let url = new URL(address.includes("://") ? address : "https://" + address);

            if(url.protocol !== "https:" || url.username || url.password) return null;
            if(!/^[a-z0-9.\[\]:-]+$/i.test(url.host)) return null;
            if(url.pathname !== "/" || url.search || url.hash) return null;

            return url.host;
        }
        catch {
            return null;
        }
    }


    async sendDmToHomeServer(authorId, targetId, message){
        let author = serverconfig.servermembers[authorId];
        let member = serverconfig.servermembers[targetId];

        if(!author?.isVerifiedKey || author.publicKey !== message?.author?.publicKey) return;
        if(!member?.isVerifiedKey || member.publicKey !== message?.targetIdentifier) return;
        if(message.test || !message.author?.home_server) return;

        let sender = await this.getDmAccount(author);
        let target = await this.getDmAccount(member);

        if(!sender || !target) return;

        let homeServer = this.getHomeServer(author.homeServer ?? sender.home_server);
        if(!homeServer || homeServer !== this.getHomeServer(message.author.home_server)) return;

        let host = this.getHomeServer(member.homeServer ?? target.home_server);
        if(!host) return;

        if(host === this.getHomeServer(getSetting("url"))){
            return await inbox.receiveMessage(message);
        }

        if(!await inbox.validMessage(message)) return;

        let ban = await checkAndUnbanPublicKey(author.publicKey);
        if(ban?.result) return;

        let url = await assertSafeUrl(`https://${host}/messenger/deliver`);

        let response = await nodeFetch(url, {
            method: "POST",
            headers: {"Content-Type": "application/json"},
            body: JSON.stringify(message),
            agent: safeAgent(url),
            redirect: "error",
            signal: AbortSignal.timeout(5000),
            size: 4096
        });

        if(!response.ok || (await response.json())?.error !== null){
            throw new Error(`Delivery to ${host} failed (${response.status})`);
        }

        return true;
    }


    async addMention(memberId, messageId, reply) {
        let serverId = getActiveServerId();

        await inbox.setInboxEntry({
            targetId: memberId,
            type: "mention",
            customId: `mention:${serverId}:${memberId}:${messageId}`,
            data: {serverId, messageId, reply}
        });

        io.in(memberId).emit("updateUnread");
    }

    async beforeReturn(req, res, entries) {
        for (let i = entries.length - 1; i >= 0; i--) {
            let item = entries[i];
            if (item.type !== "dm" && item.type !== "mention") continue;

            if (item.data?.serverId !== getActiveServerId()) {
                entries.splice(i, 1);
                continue;
            }

            if (item.type !== "mention") continue;

            let [row] = await getChatMessageById(item.data.messageId);
            let message = await Inbox.getMention(item.targetId, row);

            if (!message) {
                entries.splice(i, 1);
                continue;
            }

            message.author.name = escapeHtml(message.author.name);
            message.author.icon = encodeURI(message.author.icon || "/img/default_pfp.png").replaceAll("'", "%27");
            message.channelName = escapeHtml(message.channelName);
            message.message = sanitizeHTML(message.message);

            item.data = {message};
        }
    }

    async getMention(memberId, row) {
        if (!row) return;

        let channel = resolveChannelById(row.room);
        if (!channel || !await hasPermission(memberId, ["viewChannel", "viewChannelHistory"], row.room, "all")) return;

        let message = await processMessageObject(JSONTools.tryParse(row.message), memberId);

        return {
            messageId: row.messageId,
            channel: row.room,
            channelName: channel.name,
            group: message.group,
            category: message.category,
            author: {
                name: message.author.name,
                icon: message.author.icon
            },
            message: message.message,
            timestamp: message.timestamp ?? row.createdAt
        };
    }

    async getMentions(memberId) {
        let rows = await queryDatabase(
            `SELECT m.messageId, m.message, m.room, i.data, i.createdAt
             FROM inbox i
             INNER JOIN messages m ON m.serverId = ?
                AND m.messageId = SUBSTRING_INDEX(i.customId, ':', -1)
                AND i.customId = CONCAT('mention:', m.serverId, ':', i.targetId, ':', m.messageId)
             WHERE i.targetId = ? AND i.type = 'mention' AND i.isRead IS NULL
             ORDER BY i.createdAt DESC LIMIT 50`,
            [getActiveServerId(), memberId]
        );

        let mentions = [];

        for (let row of rows) {
            let message = await this.getMention(memberId, row);
            if (!message) continue;

            message.reply = JSONTools.tryParse(row.data).reply;
            message.createdAt = row.createdAt;
            mentions.push(message);
        }

        return mentions;
    }

    async markMentionsAsRead(memberId, messageIds) {
        let serverId = getActiveServerId();
        let ids = messageIds.map(id => `mention:${serverId}:${memberId}:${id}`);

        return await queryDatabase(
            `UPDATE inbox SET isRead = ?
             WHERE targetId = ? AND type = 'mention' AND isRead IS NULL
               AND customId IN (${ids.map(() => "?").join(",")})`,
            [Date.now(), memberId, ...ids]
        );
    }

    async addDmToInbox(memberId, roomId, messageId){
        let serverId = getActiveServerId();

        await inbox.setInboxEntry({
            targetId: memberId,
            type: "dm",
            customId: `dm:${serverId}:${memberId}:${messageId}`,
            data: {
                serverId,
                roomId,
                messageId
            }
        });
    }


    async getUnreadDmRooms(memberId) {
        return await queryDatabase(
            `SELECT d.roomId, r.title, COUNT(*) AS unread, MAX(i.createdAt) AS createdAt FROM inbox i
             ${dmInboxJoin}
             WHERE i.targetId = ? AND i.type = 'dm' AND i.isRead IS NULL
             GROUP BY d.roomId, r.title`,
            [getActiveServerId(), memberId]
        );
    }

    async getUnreadDms(memberId) {
        let rows = await this.getUnreadDmRooms(memberId);
        let result = {};

        for (let row of rows) {
            result[row.roomId] = Number(row.unread);
        }

        return result;
    }

    async markDmAsRead(memberId, messageId = null, roomId = null) {
        let serverId = getActiveServerId();
        let message;

        if (messageId) {
            [message] = await queryDatabase(
                `SELECT id, roomId, createdAt FROM dms WHERE serverId = ? AND messageId = ?`,
                [serverId, messageId]
            );

            if (!message || (roomId && roomId !== message.roomId)) return;

            roomId = message.roomId;
        }

        if (!roomId) return;

        let params = [serverId, Date.now(), memberId, roomId];

        if (message) {
            params.push(message.createdAt, message.id);
        }

        await queryDatabase(
            `UPDATE inbox i
             ${dmInboxJoin}
             SET i.isRead = ?
             WHERE i.targetId = ?
               AND i.type = 'dm'
               AND i.isRead IS NULL
               AND d.roomId = ?
             ${message ? "AND (d.createdAt, d.id) <= (?, ?)" : ""}`,
            params
        );
    }
}


export default Inbox;
