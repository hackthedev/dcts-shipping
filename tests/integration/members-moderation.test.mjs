import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { usersocket } from "../../index.mjs";
import { serverconfig } from "../../modules/functions/init/config.mjs";
import { io } from "../../modules/functions/init/sockets.mjs";
import { queryDatabase } from "../../modules/functions/mysql/mysql.mjs";
import {
    ADMIN, MEMBERS, MOD, NO_RESPONSE, OTHER, USER,
    auth, emit, openSocket, removeFixtures, seedFixtures, waitForEvent
} from "../security/helpers.mjs";
import { connectAs, grantModeration, modal, sleep, until, waitForDisconnect } from "./members-helpers.mjs";

const IDS = MEMBERS.map(member => member.id);
const FUTURE = Date.now() + 60 * 60 * 1000;
const AUDIT_MARKER = `members-test-audit-${Date.now()}`;
const BANNED_KEY = `members-test-key-${Date.now()}`;

let socket;
let observer;
let victims = [];

async function connectVictim(member) {
    const victim = (await connectAs(member)).socket;
    victims.push(victim);
    return victim;
}

async function removeBans() {
    await queryDatabase(`DELETE FROM bans WHERE memberId IN (?, ?, ?, ?) OR issuerId IN (?, ?, ?, ?)`, [...IDS, ...IDS]);
}

async function bansOf(memberId) {
    return await queryDatabase(`SELECT * FROM bans WHERE memberId = ?`, [memberId]);
}

async function mutesOf(memberId) {
    return await queryDatabase(`SELECT * FROM mutes WHERE identifier = ?`, [memberId]);
}

async function insertBan(memberId, issuerId) {
    await queryDatabase(`INSERT INTO bans (memberId, issuerId, reason, until) VALUES (?, ?, ?, ?)`, [memberId, issuerId, "members-test", FUTURE]);
}

beforeAll(async () => {
    seedFixtures();
    await removeBans();
    socket = await openSocket();
    observer = await openSocket();
});

beforeEach(() => {
    seedFixtures();
    grantModeration();
});

afterEach(async () => {
    for (const victim of victims.splice(0)) victim.disconnect();
    await until(() => ![...io.sockets.sockets.values()].some(entry => IDS.includes(entry.data?.memberId)));
    await removeBans();
    for (const id of IDS) delete usersocket[id];
});

afterAll(async () => {
    await queryDatabase(`DELETE FROM auditlog WHERE text = ?`, [AUDIT_MARKER]);
    await removeFixtures();
});

describe("kickUser", () => {
    test("a moderator kicks a lower ranked member", async () => {
        const victim = await connectVictim(OTHER);
        const confirmation = modal(socket, "Kicked User!");
        const notice = modal(victim, "You have been kicked");
        const disconnected = waitForDisconnect(victim);
        const broadcast = waitForEvent(observer, "updateMemberList");

        socket.emit("kickUser", auth(MOD, { target: OTHER.id, reason: "spam" }));

        expect((await notice).message).toBe("Reason: spam");
        expect(await disconnected).toBe(true);
        expect(await confirmation).not.toBe(NO_RESPONSE);
        expect(await broadcast).not.toBe(NO_RESPONSE);
        expect(serverconfig.servermembers[OTHER.id]).toBeUndefined();
        expect(await emit(socket, "getServerMembers", auth(OTHER), 500)).toBe(NO_RESPONSE);
    });

    test("without kickUsers nobody is kicked", async () => {
        const victim = await connectVictim(OTHER);
        const notice = modal(socket, "Missing permission!");

        socket.emit("kickUser", auth(USER, { target: OTHER.id, reason: "spam" }));

        expect((await notice).message).toBe("You cant kick that person.");
        expect(serverconfig.servermembers[OTHER.id].name).toBe(OTHER.name);
        expect(victim.connected).toBe(true);
    });

    test("a moderator cannot kick a higher ranked member", async () => {
        const notice = modal(socket, "Error!");

        socket.emit("kickUser", auth(MOD, { target: ADMIN.id, reason: "spam" }));

        expect((await notice).message).toBe("You cant kick that person because its role is higher then yours");
        expect(serverconfig.servermembers[ADMIN.id].name).toBe(ADMIN.name);
    });

    test("nobody can kick themselves", async () => {
        const notice = modal(socket, "You cant kick yourself!");

        socket.emit("kickUser", auth(MOD, { target: MOD.id }));

        expect(await notice).not.toBe(NO_RESPONSE);
        expect(serverconfig.servermembers[MOD.id].name).toBe(MOD.name);
    });
});

describe("banUser", () => {
    test("a moderator bans a lower ranked member and the member is disconnected", async () => {
        const victim = await connectVictim(OTHER);
        const disconnected = waitForDisconnect(victim);
        const broadcast = waitForEvent(observer, "updateMemberList");

        const res = await emit(socket, "banUser", auth(MOD, { target: OTHER.id, reason: "spam", duration: "1 day" }), 4000);

        expect(res).toEqual({ type: "success", msg: "User has been banned", error: null });
        expect(await disconnected).toBe(true);
        expect(await broadcast).not.toBe(NO_RESPONSE);
        expect((await bansOf(OTHER.id)).length).toBe(1);
    });

    test("without banMember nobody is banned", async () => {
        const victim = await connectVictim(OTHER);
        const res = await emit(socket, "banUser", auth(USER, { target: OTHER.id, reason: "spam", duration: "1 day" }));

        expect(res.type).toBe("error");
        expect(res.error).toBe("Missing permission banMember");
        expect((await bansOf(OTHER.id)).length).toBe(0);
        expect(victim.connected).toBe(true);
    });

    test("a moderator cannot ban a higher ranked member", async () => {
        const res = await emit(socket, "banUser", auth(MOD, { target: ADMIN.id, reason: "spam", duration: "1 day" }));

        expect(res.type).toBe("error");
        expect((await bansOf(ADMIN.id)).length).toBe(0);
    });

    test("nobody can ban themselves", async () => {
        const res = await emit(socket, "banUser", auth(MOD, { target: MOD.id, reason: "spam", duration: "1 day" }));

        expect(res.type).toBe("error");
        expect(res.error).toBe("You cant ban yourself.");
        expect((await bansOf(MOD.id)).length).toBe(0);
    });
});

describe("unbanUser", () => {
    test("a member with manageBans removes the ban and the member is let in again", async () => {
        await insertBan(OTHER.id, ADMIN.id);
        expect(await emit(socket, "getServerMembers", auth(OTHER), 500)).toBe(NO_RESPONSE);

        const res = await emit(socket, "unbanUser", auth(MOD, { target: OTHER.id }), 4000);

        expect(res).toEqual({ type: "success", msg: `The user ${OTHER.name} has been unbanned` });
        expect((await bansOf(OTHER.id)).length).toBe(0);
        expect(await emit(socket, "getServerMembers", auth(OTHER))).not.toBe(NO_RESPONSE);
    });

    test("without manageBans the ban stays", async () => {
        await insertBan(OTHER.id, ADMIN.id);
        const res = await emit(socket, "unbanUser", auth(USER, { target: OTHER.id }));

        expect(res).toEqual({ type: "error", msg: "You arent allowed to unban members" });
        expect((await bansOf(OTHER.id)).length).toBe(1);
    });
});

describe("getBans", () => {
    test("a member with manageBans gets the ban list with both members", async () => {
        await insertBan(OTHER.id, ADMIN.id);
        const res = await emit(socket, "getBans", auth(MOD), 4000);

        expect(res.type).toBe("success");

        const entry = res.data.find(ban => ban.memberId === OTHER.id);
        expect(entry.issuerId).toBe(ADMIN.id);
        expect(entry.reason).toBe("members-test");
        expect(Number(entry.until)).toBe(FUTURE);
        expect(entry.bannedUserObj.name).toBe(OTHER.name);
        expect(entry.bannedUserObj.token).toBeUndefined();
        expect(entry.bannedModObj.id).toBe(ADMIN.id);
        expect(entry.bannedModObj.token).toBeUndefined();
    });

    test("without manageBans the list is denied", async () => {
        await insertBan(OTHER.id, ADMIN.id);
        const notice = modal(socket, "Missing permissions!");
        const res = await emit(socket, "getBans", auth(USER));

        expect(res).toEqual({ type: "error", msg: "You dont have permissions to manage Bans" });
        expect(await notice).not.toBe(NO_RESPONSE);
    });
});

describe("banPublicKey", () => {
    test("a moderator bans a key and its member is locked out", async () => {
        const victim = await connectVictim(OTHER);
        serverconfig.servermembers[OTHER.id].publicKey = BANNED_KEY;
        expect(await emit(socket, "getServerMembers", auth(OTHER))).not.toBe(NO_RESPONSE);

        const disconnected = waitForDisconnect(victim);
        const res = await emit(socket, "banPublicKey", auth(MOD, {
            target: OTHER.id, targetKey: BANNED_KEY, reason: "members-test", duration: "1 day"
        }), 4000);

        expect(res).toEqual({ type: "success", msg: "User has been banned", error: null });
        expect(await disconnected).toBe(true);

        const rows = await queryDatabase(`SELECT * FROM bans WHERE publicKey = ?`, [BANNED_KEY]);
        expect(rows.length).toBe(1);
        expect(rows[0].issuerId).toBe(MOD.id);
        expect(rows[0].reason).toBe("members-test");
        expect(Number(rows[0].until)).toBeGreaterThan(Date.now());

        expect(await emit(socket, "getServerMembers", auth(OTHER), 500)).toBe(NO_RESPONSE);
    });

    test("without banMember no key is banned", async () => {
        const res = await emit(socket, "banPublicKey", auth(USER, { targetKey: BANNED_KEY, reason: "members-test", duration: "1 day" }));

        expect(res.type).toBe("error");
        expect(res.error).toBe("Missing permission banMember");
        expect((await queryDatabase(`SELECT * FROM bans WHERE publicKey = ?`, [BANNED_KEY])).length).toBe(0);
    });

    test("a moderator cannot ban the key of a higher ranked member", async () => {
        serverconfig.servermembers[ADMIN.id].publicKey = BANNED_KEY;
        const res = await emit(socket, "banPublicKey", auth(MOD, { targetKey: BANNED_KEY, reason: "members-test", duration: "1 day" }), 4000);

        expect(res.type).toBe("error");
        expect((await queryDatabase(`SELECT * FROM bans WHERE publicKey = ?`, [BANNED_KEY])).length).toBe(0);
        expect(await emit(socket, "getServerMembers", auth(ADMIN))).not.toBe(NO_RESPONSE);
    });
});

describe("muteUser", () => {
    test("without muteUsers nobody is muted", async () => {
        const res = await emit(socket, "muteUser", auth(USER, { target: OTHER.id, reason: "spam", time: "1 day" }));

        expect(res).toEqual({ error: "Missing permission muteUsers", msg: "You cant mute others!", type: "error" });
        expect((await mutesOf(OTHER.id)).length).toBe(0);
    });

    test("a moderator cannot mute a higher ranked member", async () => {
        const res = await emit(socket, "muteUser", auth(MOD, { target: ADMIN.id, reason: "spam", time: "1 day" }));

        expect(res.type).toBe("error");
        expect(res.error).toBe("Cant mute user with higher or equal role");
        expect((await mutesOf(ADMIN.id)).length).toBe(0);
    });

    test("nobody can mute themselves", async () => {
        const res = await emit(socket, "muteUser", auth(MOD, { target: MOD.id, reason: "spam", time: "1 day" }));

        expect(res).toEqual({ error: "Cant mute yourself", msg: "You cant mute yourself!", type: "error" });
        expect((await mutesOf(MOD.id)).length).toBe(0);
    });
});

describe("unmuteUser", () => {
    test("reports a member that is not muted", async () => {
        const res = await emit(socket, "unmuteUser", auth(MOD, { target: OTHER.id }));
        expect(res).toEqual({ type: "error", msg: `The user ${OTHER.name} isnt muted` });
    });

    test("without muteUsers there is no answer", async () => {
        expect(await emit(socket, "unmuteUser", auth(USER, { target: OTHER.id }), 500)).toBe(NO_RESPONSE);
    });
});

describe("disconnectUser", () => {
    test("without disconnectUsers the target stays connected", async () => {
        const victim = await connectVictim(OTHER);
        const res = await emit(socket, "disconnectUser", auth(USER, { target: OTHER.id, reason: "spam" }));

        expect(res).toEqual({ error: "Missing permission disconnectUsers", msg: "You cant disconnect others!", type: "error" });
        await sleep(200);
        expect(victim.connected).toBe(true);
    });

    test("a moderator cannot disconnect a higher ranked member", async () => {
        const victim = await connectVictim(ADMIN);
        const res = await emit(socket, "disconnectUser", auth(MOD, { target: ADMIN.id, reason: "spam" }));

        expect(res.type).toBe("error");
        expect(res.error).toBe("Cant disconnect user with higher or equal role");
        await sleep(200);
        expect(victim.connected).toBe(true);
    });

    test("nobody can disconnect themselves", async () => {
        const own = await connectVictim(MOD);
        const res = await emit(own, "disconnectUser", auth(MOD, { target: MOD.id, reason: "spam" }));

        expect(res).toEqual({ error: "Cant disconnect yourself", msg: "You cant disconnect yourself!", type: "error" });
        await sleep(200);
        expect(own.connected).toBe(true);
    });
});

describe("getAuditlog", () => {
    beforeAll(async () => {
        await queryDatabase(`INSERT INTO auditlog (text) VALUES (?)`, [AUDIT_MARKER]);
    });

    test("a member with viewAuditLog reads the log", async () => {
        const res = await emit(socket, "getAuditlog", auth(ADMIN), 4000);

        expect(res.error).toBeNull();
        expect(res.logs.some(entry => entry.text === AUDIT_MARKER)).toBe(true);
    });

    test("the index skips entries", async () => {
        const all = await emit(socket, "getAuditlog", auth(ADMIN), 4000);
        const skipped = await emit(socket, "getAuditlog", auth(ADMIN, { index: all.logs.length }), 4000);

        expect(skipped.error).toBeNull();
        expect(skipped.logs).toEqual([]);
    });

    test("without viewAuditLog the log is denied", async () => {
        const mod = await emit(socket, "getAuditlog", auth(MOD));
        const user = await emit(socket, "getAuditlog", auth(USER));

        expect(mod).toEqual({ error: "You're not allowed to view the Audit log" });
        expect(user).toEqual({ error: "You're not allowed to view the Audit log" });
    });
});
