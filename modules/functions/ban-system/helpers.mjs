import {checkRateLimit, isLocalhostIp} from "../main.mjs";
import Logger from "@hackthedev/terminal-logger";
import {formatDateTime, getSocketIp} from "../chat/main.mjs";
import {queryDatabase} from "../mysql/mysql.mjs";
import DateTools from "@hackthedev/datetools";
import {serverconfig} from "../init/config.mjs";
import {signer} from "../init/general.mjs";
import {getActiveServerId} from "../servers.mjs";

export async function banIp(socket, durationTimestamp = -1) {
    let ip = getSocketIp(socket);
    if(isLocalhostIp(ip)) return;

    if(ip){
        await addBan({
            identifier: ip,
            until: durationTimestamp,
        })

        Logger.info(`IP ${ip} banned until ${new Date(durationTimestamp).toLocaleString()}`);
    }
}

export async function unbanIp(socket) {
    let ip = getSocketIp(socket)

    if(ip){
        await removeBan(ip)
    }
}

export async function addBan({
                           serverId = getActiveServerId(),
                           identifier,
                           bannedBy = "system",
                           reason = "",
                           until = -1,
                           ip = null,
                           publicKey = null,
                       } = {}){
    if(!identifier) throw new Error("Identifier was undefined!")

    if(publicKey) publicKey = signer.normalizePublicKey(publicKey)

    let result = await queryDatabase(
        `INSERT INTO bans (serverId, memberId, issuerId, ip, publicKey, reason, until)
               VALUES (?,?,?,?,?,?,?)
                ON DUPLICATE KEY UPDATE issuerId=VALUES(issuerId), ip=VALUES(ip),publicKey=VALUES(publicKey), reason=VALUES(reason), until=VALUES(until)
    `, [
        serverId,
        identifier,
        bannedBy,
        ip,
        publicKey,
        (reason).length === 0 ? null : reason,
        until,
    ])

    return result?.affectedRows >= 0;
}

export async function getBan(identifier = null){
    if(identifier === null) throw new Error("Identifier not set")
    if(identifier === 0) return null;

    let normalized = signer.normalizePublicKey(identifier);
    let row = await queryDatabase(
        `SELECT * FROM bans
         WHERE serverId = ?
           AND (memberId = ? OR ip = ? OR publicKey = ?)`,
        [getActiveServerId(), identifier, identifier, normalized]
    )

    if(row?.length === 0) return null;
    return row[0]
}

export async function isIdentifierBanned(identifier){
    return !!await getBan(identifier);
}

export async function getBans(timestamp = null){
    let query = `SELECT * FROM bans WHERE serverId = ? ORDER BY created DESC LIMIT 50`
    let params = [getActiveServerId()]

    if(timestamp){
        query = `SELECT * FROM bans WHERE serverId = ? AND created <= ? ORDER BY created DESC LIMIT 50`
        params.push(timestamp)
    }

    let row = await queryDatabase(
        query,
        params
    )

    if(row?.length === 0) return null;
    return row
}

export async function removeBan(identifier, serverId = getActiveServerId()){
    if(!identifier) throw new Error("Identifier was undefined!")

    let result = await queryDatabase(
        `DELETE FROM bans
         WHERE serverId = ?
           AND (memberId = ? OR ip = ? OR publicKey = ?)`,
        [serverId, identifier, identifier, identifier]
    )

    if (!result?.affectedRows) return null;

    Logger.warn(`User/IP ${identifier} has been unbanned`);
    return result;
}

export async function banUser(socket, member) {
    let ip = getSocketIp(socket);
    if(isLocalhostIp(ip)) ip = null;

    // get member ban date
    let bannedUntil = DateTools.getDateFromOffset(member.duration).getTime();

    // Add member to banlist
    await addBan({
        identifier: member?.target,
        bannedBy: member?.id,
        reason: member?.reason,
        until: bannedUntil,
        ip: ip,
        publicKey: signer.normalizePublicKey(member?.publicKey)
    });

    Logger.warn(` User ${serverconfig.servermembers[member.target].name} (IP ${ip}) was added to the banlist because he was banned`.yellow);
    return banIp(socket, bannedUntil);
}

export async function checkMemberBan(socket, member) {
    if (socket) {
        checkRateLimit(socket);

        let ip = getSocketIp(socket);
        let ipBan = ip ? await getBan(ip) : null;

        if (ipBan && Date.now() < ipBan.until) {
            return {result: true, timestamp: ipBan.until, text: getBannedText(ipBan)};
        }

        if (ipBan) await removeBan(ip);
    }

    let userBan = member?.id ? await getBan(member.id) : null;

    if (userBan && Date.now() < userBan.until) {
        return {
            result: true,
            timestamp: userBan.until,
            reason: userBan.reason,
            text: getBannedText(userBan)
        };
    }

    if (userBan) await removeBan(member.id);

    return checkAndUnbanPublicKey(member?.publicKey);
}

export async function checkAndUnbanPublicKey(publicKey){
    let normalized = signer.normalizePublicKey(publicKey) ?? null
    let publicKeyBan = normalized ? await getBan(normalized) : null;

    // check publicKey blacklist
    if (publicKeyBan) {
        if (Date.now() >= publicKeyBan?.until) {
            removeBan(publicKey);
            return {result: false, timestamp: null, text: null}
        } else {
            return {result: true, timestamp: publicKeyBan?.until, text: getBannedText(publicKeyBan)}
        }
    }

    return {result: false, timestamp: null, text: null}
}

function getBannedText(banInfo){
    let banText = "You've been ";
    if (banInfo?.until) {
        if (new Date(banInfo.until).getFullYear() === 9999) {
            banText += "permanently banned";
        } else {
            banText += `banned until <br>${formatDateTime(new Date(banInfo.until))}`;
        }
    }

    if (banInfo?.reason) {
        banText += `<br><br>Reason:<br>${banInfo.reason}`;
    }

    return banText;
}
