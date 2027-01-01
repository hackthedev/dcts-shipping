import {afterAll, beforeAll, expect, spyOn, test} from "bun:test";
import {generateKeyPairSync} from "node:crypto";
import {dSyncSign} from "@hackthedev/dsync-sign";
import dSyncAuth from "@hackthedev/dsync-auth";
import DCTS from "../../sdk/v1/backend/dcts_sdk.mjs";
import {inbox} from "../../index.mjs";
import {auther} from "../../modules/functions/init/general.mjs";
import {serverconfig} from "../../modules/functions/init/config.mjs";
import {getSetting} from "../../modules/functions/servers.mjs";
import {queryDatabase} from "../../modules/functions/mysql/mysql.mjs";
import {ADMIN, USER, auth, emit, openSocket, removeFixtures, seedFixtures, waitForEvent} from "../security/helpers.mjs";
import {createDmRoom, removeDmData} from "./messages-helpers.mjs";
import {request} from "./server-helpers.mjs";

function createClient() {
    let signer = new dSyncSign();

    let {publicKey, privateKey} = generateKeyPairSync("rsa", {
        modulusLength: 2048,
        publicKeyEncoding: {type: "spki", format: "pem"},
        privateKeyEncoding: {type: "pkcs8", format: "pem"}
    });

    signer.getPrivateKey = async () => privateKey;

    return {
        signer,
        publicKey,
        gid: signer.generateGid(publicKey)
    };
}

const sender = createClient();
const target = createClient();

let socket, roomId, sessionId;

beforeAll(async () => {
    seedFixtures();
    await removeDmData([ADMIN.id, USER.id]);

    socket = await openSocket({member: ADMIN});
    roomId = await createDmRoom(socket, ADMIN, [USER.id]);

    serverconfig.servermembers[ADMIN.id].publicKey = sender.publicKey;
    serverconfig.servermembers[USER.id].publicKey = target.publicKey;

    sessionId = dSyncAuth.createSession(auther.authSessions, target.publicKey).sessionId;
});

afterAll(async () => {
    auther.authSessions.delete(sessionId);
    await removeDmData([ADMIN.id, USER.id]);

    for (let {gid} of [target, sender]) {
        await queryDatabase("DELETE FROM inbox WHERE targetId = ?", [gid]);
        await queryDatabase(
            `DELETE FROM inbox_profiles WHERE gid_table_ref IN
             (SELECT rowId FROM inbox_gid_table WHERE gid = ?)`,
            [gid]
        );

        await queryDatabase("DELETE FROM inbox_gid_table WHERE gid = ?", [gid]);
    }

    await queryDatabase("DELETE FROM members WHERE publicKey IN (?, ?)", [sender.publicKey, target.publicKey]);
    await removeFixtures();
});

test("DM.start uses the member it was called on", async () => {
    let admin = await DCTS.Members.load(ADMIN.id);
    let user = await DCTS.Members.load(USER.id);

    let [fromAdmin, fromUser] = await Promise.all([
        admin.DM.start(USER.id),
        user.DM.start(ADMIN.id)
    ]);

    expect(fromAdmin.roomId).toBe(roomId);
    expect(fromUser.roomId).toBe(roomId);
    expect(admin.DM.memberId).toBe(ADMIN.id);
    expect(user.DM.memberId).toBe(USER.id);
});

test("messenger send checks the session once and rejects an invalid session", async () => {
    let auth = spyOn(inbox, "validateSocketAuth");

    try {
        let message = {
            author: {publicKey: target.publicKey},
            targetIdentifier: sender.gid,
            test: true
        };

        let result = await emit(socket, "/messenger/send", {sessionId: "invalid", message});

        expect(result.error).toBeTruthy();
        expect(auth).toHaveBeenCalledTimes(1);

        await emit(socket, "/messenger/send", {sessionId, message});
        expect(auth).toHaveBeenCalledTimes(2);
    }
    finally {
        auth.mockRestore();
    }
});

test("a messenger lookup by gid creates the missing profile for a verified member", async () => {
    let member = serverconfig.servermembers[ADMIN.id];

    let lookup = {
        sessionId,
        message: {
            author: {publicKey: target.publicKey},
            targetIdentifier: sender.gid,
            type: "user_message",
            test: true
        }
    };

    let result = await emit(socket, "/messenger/send", lookup);
    expect(result.error).toBeTruthy();
    expect(await inbox.getGidTable(sender.gid)).toBeNull();

    member.status = "Available";
    member.isVerifiedKey = true;
    result = await emit(socket, "/messenger/send", lookup);

    expect(result.error).toBeNull();
    expect(result.target.publicKey).toBe(sender.publicKey);
    expect(result.target.profile.name).toBe(ADMIN.name);
    expect(result.target.profile.signature).toBeNull();

    let rows = await queryDatabase("SELECT id FROM inbox WHERE targetId = ?", [sender.gid]);
    expect(rows).toHaveLength(0);
});

test("only the owner can set the home server", async () => {
    let homeServer = {host: getSetting("url"), timestamp: Date.now()};

    await sender.signer.signJson(homeServer);
    await emit(socket, "updateMember", auth(USER, {homeServer}));

    expect(serverconfig.servermembers[USER.id].homeServer).toBeFalsy();

    for (let [member, client] of [[ADMIN, sender], [USER, target]]) {
        let homeServer = {host: getSetting("url"), timestamp: Date.now()};

        await client.signer.signJson(homeServer);
        await emit(socket, "updateMember", auth(member, {homeServer}));

        let rows = await queryDatabase(
            `SELECT p.name, g.home_server
             FROM inbox_profiles p
             JOIN inbox_gid_table g ON g.rowId = p.gid_table_ref
             JOIN members m ON m.publicKey = g.publicKey AND m.homeServer = g.home_server
             WHERE g.gid = ?`,
            [client.gid]
        );

        expect(rows).toHaveLength(1);
        expect(rows[0].name).toBe(member.name);
        expect(rows[0].home_server).toBe(serverconfig.servermembers[member.id].homeServer);
    }
});

test("messenger profile updates distinguish omitted fields from cleared fields", async () => {
    const save = profile => emit(socket, "/messenger/hello", {
        publicKey: target.publicKey, sessionId, home_server: getSetting("url"), profile
    });
    await save({name: "Messenger", signature: "Hello", banner: "/banner"});
    await save({icon: "/avatar"});
    expect((await inbox.getProfile(target.gid)).signature).toBe("Hello");

    await save({signature: "   ", banner: null});
    expect(await inbox.getProfile(target.gid)).toMatchObject({
        name: "Messenger", icon: "/avatar", banner: null, signature: null
    });

    await save({signature: "Again"});
    await save({signature: null});
    expect((await inbox.getProfile(target.gid)).signature).toBeNull();
});

test("a signed dm arrives live and offline once, even if submitted twice", async () => {
    await queryDatabase(
        `UPDATE inbox_profiles SET name = 'Messenger'
         WHERE gid_table_ref IN (SELECT rowId FROM inbox_gid_table WHERE gid = ?)`,
        [target.gid]
    );

    const timestamp = Date.now();

    let message = {
        author: {
            gid: sender.gid,
            publicKey: sender.publicKey,
            home_server: getSetting("url")
        },
        targetIdentifier: target.publicKey,
        type: "user_message",
        timestamp,
        messageId: timestamp,
        [sender.gid]: await sender.signer.encrypt("hello", sender.publicKey),
        [target.gid]: await sender.signer.encrypt("hello", target.publicKey)
    };

    await sender.signer.signJson(message);

    let credentials = {publicKey: target.publicKey, sessionId};
    await emit(socket, "/messenger/hello", {...credentials, home_server: getSetting("url")});

    let live = waitForEvent(socket, "/messenger/receive", data => data.timestamp === timestamp, 3000);

    let result = await emit(socket, "sendDmMessage", auth(ADMIN, {
        payload: {
            data: {
                author: {id: ADMIN.id},
                roomId,
                message: {[USER.id]: "hello"}
            }
        },
        messenger: message
    }));

    expect(result.error).toBeNull();
    expect(await live).toEqual(message);

    let post = data => request("/messenger/deliver", {
        method: "POST",
        headers: {"Content-Type": "application/json"},
        body: JSON.stringify(data)
    });

    expect((await post({test: true, author: message.author, targetIdentifier: target.gid})).status).toBe(403);
    expect((await post({...message, timestamp: timestamp + 1, messageId: timestamp + 1})).status).toBe(403);
    expect((await post(message)).status).toBe(200);

    let fetched = await emit(socket, "/messenger/fetch", credentials);

    expect(fetched.inbox).toHaveLength(1);
    expect(fetched.inbox[0].data).toEqual(message);
    expect(await target.signer.decrypt(fetched.inbox[0].data[target.gid])).toBe("hello");

    let rows = await queryDatabase(
        `SELECT name FROM inbox_profiles
         WHERE gid_table_ref IN (SELECT rowId FROM inbox_gid_table WHERE gid = ?)`,
        [target.gid]
    );

    expect(rows[0].name).toBe("Messenger");
});

test("reading a dm leaves the same member's entry on another server unread", async () => {
    let member = await DCTS.Members.load(USER.id);
    await member.DM.markAsRead(null, roomId);

    let result = await emit(socket, "sendDmMessage", auth(ADMIN, {
        payload: {
            data: {
                author: {id: ADMIN.id},
                roomId,
                message: {[USER.id]: "local dm"}
            }
        }
    }));

    expect(result.error).toBeNull();

    let [message] = await queryDatabase(
        "SELECT data FROM inbox WHERE targetId = ? AND type = 'dm' AND isRead IS NULL LIMIT 1",
        [USER.id]
    );

    let data = JSON.parse(message.data);
    data.serverId = "other-" + data.serverId;

    let customId = `dm:${data.serverId}:${USER.id}:${data.messageId}`;

    await inbox.setInboxEntry({
        targetId: USER.id,
        type: "dm",
        customId,
        data
    });

    expect(await member.DM.getUnread()).toEqual({[roomId]: 1});
    await member.DM.markAsRead(null, roomId);
    expect(await member.DM.getUnread()).toEqual({});

    let [other] = await queryDatabase("SELECT isRead FROM inbox WHERE customId = ?", [customId]);
    expect(other.isRead).toBeNull();
});

test("the messenger rate limit only applies to the sender", () => {
    expect(inbox.checkUserRateLimit("test-" + sender.gid, 1)).toBe(true);
    expect(inbox.checkUserRateLimit("test-" + sender.gid, 1)).toBe(false);

    expect(inbox.checkUserRateLimit("test-" + target.gid, 1)).toBe(true);
});

test("replies sent from the messenger use the same signed format", async () => {
    let timestamp = Date.now();

    let message = {
        type: "user_message",
        timestamp,
        messageId: timestamp,
        author: {
            gid: target.gid,
            publicKey: target.publicKey,
            home_server: getSetting("url")
        },
        targetIdentifier: sender.publicKey,
        [target.gid]: await target.signer.encrypt("reply", target.publicKey),
        [sender.gid]: await target.signer.encrypt("reply", sender.publicKey)
    };

    await target.signer.signJson(message);

    let result = await emit(socket, "/messenger/send", {sessionId, message});

    expect(result.error).toBeNull();
    expect(result.target.gid).toBe(sender.gid);

    let rows = await queryDatabase(
        "SELECT data FROM inbox WHERE targetId = ? AND type = 'messenger_user-message'",
        [sender.gid]
    );

    expect(rows.length).toBe(1);

    let reply = JSON.parse(rows[0].data);
    expect(await sender.signer.decrypt(reply[sender.gid])).toBe("reply");
});
