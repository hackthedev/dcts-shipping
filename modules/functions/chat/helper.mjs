/*
    The functions here are basically the "core" of the chat app on the server side.
 */
import fs from "fs";
import {queryDatabase} from "../mysql/mysql.mjs";
import {checkMessageObjAuthor, checkMessageObjReactions} from "../../sockets/resolveMessage.mjs";
import {autoAnonymizeMember, autoAnonymizeMessage} from "../main.mjs";
import JSONTools from "@hackthedev/json-tools";
import {serverconfig} from "../init/config.mjs";
import {
    getActiveServerId,
    getServerEmojiDirectory,
} from "../servers.mjs";

export function findEmojiByID(id) {
    // Get all local emojis

    var filename = "";
    fs.readdirSync(getServerEmojiDirectory(getActiveServerId())).forEach(file => {
        if (file.includes(id)) {
            filename = file;
            return;
        }
    });

    return filename;
}

export async function getChannelMessageCount(channelId) {
    if (!channelId && channelId !== 0) throw new Error("no channel id provided")

    const rows = await queryDatabase(
        `SELECT COUNT(*) AS count
         FROM messages
         WHERE serverId = ?
           AND room = ?`,
        [getActiveServerId(), channelId]
    );

    return Number(rows?.[0]?.count ?? 0);
}

export function getAllChannels() {
    return Object.entries(serverconfig.groups).flatMap(([groupId, group]) =>
        Object.entries(group.channels.categories).flatMap(([categoryId, category]) =>
            Object.entries(category.channel).map(([channelId, channel]) => ({
                groupId,
                categoryId,
                channelId,
                channel
            }))
        )
    );
}

export function getMemberHighestUploadLimit(id) {
    var roles = serverconfig.serverroles;
    var uploadMB = null;

    Object.keys(roles).forEach(function (role) {
        const roleConfig = roles[role];
        if (!roleConfig || !Array.isArray(roleConfig.members)) return;
        if (roleConfig.members.includes(id)) {
            let roleUploadMB = Number(roleConfig.permissions?.maxUpload ?? 0);

            if (uploadMB === null || roleUploadMB > uploadMB) {
                uploadMB = roleUploadMB;
            }
        }
    });

    if (uploadMB === null) {
        return Number(roles["0"]?.permissions?.maxUpload ?? serverconfig.serverinfo.messengerDefaultFileUploadLimitMB ?? 0);
    }

    return uploadMB === 0 ? serverconfig.serverinfo.messengerDefaultFileUploadLimitMB : uploadMB;
}

export function getMemberHighestRole(id) {
    var roles = serverconfig.serverroles;
    var sortIndex = 0;
    var returnRole = null;

    Object.keys(roles).forEach(function (role) {
        const roleConfig = roles[role];
        if (!roleConfig || !Array.isArray(roleConfig.members)) return;
        if (roleConfig.members.includes(id)) {
            if (roleConfig.info.sortId > sortIndex) {
                sortIndex = roleConfig.info.sortId;
                returnRole = roleConfig;
            }
        }
    });

    if (returnRole == null) {
        return roles["0"];
    }

    return returnRole;
}

export async function getMemberLatestMessage(memberId, issuerMemberId) {
    if (!memberId) throw new Error("Member id not specified");

    let messageRow = await queryDatabase(`SELECT *
                                          FROM messages
                                          WHERE serverId = ?
                                            AND authorId = ?
                                          ORDER BY createdAt DESC LIMIT 1`,
        [getActiveServerId(), memberId]);
    if (messageRow?.length === 0) return null;

    // some simple processing
    let messageObj = messageRow[0]?.message;
    if (typeof messageObj === "string") messageObj = JSONTools.tryParse(messageObj);

    messageObj = await checkMessageObjAuthor(messageObj)
    messageObj = await checkMessageObjReactions(messageObj);
    if (issuerMemberId) messageObj = await autoAnonymizeMessage(issuerMemberId, messageObj);

    return messageObj;
}
