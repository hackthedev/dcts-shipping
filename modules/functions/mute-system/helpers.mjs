import {queryDatabase} from "../mysql/mysql.mjs";
import {getActiveServerId} from "../servers.mjs";

export async function addMute({
                                 serverId = getActiveServerId(),
                                 identifier,
                                 issuerId = "system",
                                 reason = "",
                                 until = -1,
                             } = {}){
    if(!identifier) throw new Error("Identifier was undefined!")

    let result = await queryDatabase(
        `INSERT INTO mutes (serverId, identifier, issuerId, reason, until)
               VALUES (?,?,?,?,?)
                ON DUPLICATE KEY UPDATE issuerId=VALUES(issuerId), reason=VALUES(reason), until=VALUES(until)
    `, [
        serverId,
        identifier,
        issuerId,
        (reason).length === 0 ? null : reason,
        until,
    ])

    return result?.affectedRows >= 0;
}

export async function removeMute(identifier, serverId = getActiveServerId()){
    if(!identifier) throw new Error("Identifier was undefined!")

    let result = await queryDatabase(
        `DELETE FROM mutes WHERE serverId = ? AND identifier = ?`,
        [serverId, identifier],
    )

    return result?.affectedRows >= 0;
}

export async function getMute(...identifiers){
    identifiers = identifiers.filter(id => id !== undefined && id !== null);
    if(!identifiers.length) throw new Error("Identifier was undefined!");

    const placeholders = identifiers.map(() => "?").join(",");
    const result = await queryDatabase(
        `SELECT * FROM mutes
         WHERE serverId = ?
           AND identifier IN (${placeholders})
           AND (until = -1 OR until > ?)
         ORDER BY until = -1 DESC, until DESC`,
        [getActiveServerId(), ...identifiers, Date.now()]
    );

    return result.length ? result : null;
}

export async function isMemberMuted(...identifiers) {
    const mutes = await getMute(...identifiers);
    const mute = mutes?.[0];

    if (!mute) return {result: false};

    return {
        result: true,
        timestamp: Number(mute.until) === -1 ? Date.UTC(9999, 0, 1, 12) : Number(mute.until),
        reason: mute.reason
    };
}
