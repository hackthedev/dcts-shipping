import { getSetting, setSetting } from "../../modules/functions/servers.mjs";
import { afterAll, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { loginAttempts, usersocket } from "../../index.mjs";
import { getSocketIp } from "../../modules/functions/chat/main.mjs";
import { serverconfig } from "../../modules/functions/init/config.mjs";
import { io } from "../../modules/functions/init/sockets.mjs";
import { queryDatabase } from "../../modules/functions/mysql/mysql.mjs";
import { powVerifiedUsers } from "../../modules/sockets/pow.mjs";
import {
    ADMIN, DEFAULT_ROLE, NO_RESPONSE, USER,
    auth, emit, openSocket, removeFixtures, seedFixtures, waitForEvent
} from "../security/helpers.mjs";
import { POW, connectAs, until, waitForDisconnect } from "./members-helpers.mjs";

const loginPrefix = "members_login_";
const testPassword = "members-test-password";
const accessCode = "members-test-code";
const bannedText = "You've been temporarily banned. Please try again later";

let socket;
let observer;
let ip;
let savedRegistration;
let savedWelcome;
let savedMaxLoginAttempts;
let nextId = 101;

function newId() {
    return `200000000${nextId++}`;
}

function registration(loginName, extra = {}) {
    return { id: newId(), name: "Members New", loginName: loginPrefix + loginName, password: testPassword, onboarding: true, pow: { ...POW }, ...extra };
}

function serverSocket(client) {
    return io.sockets.sockets.get(client.id);
}

function createdIds() {
    return Object.values(serverconfig.servermembers)
        .filter(member => String(member?.loginName).startsWith(loginPrefix))
        .map(member => member.id);
}

async function storedRow(id) {
    return (await queryDatabase(`SELECT * FROM members WHERE id = ?`, [id]))[0];
}

beforeAll(async () => {
    seedFixtures();
    savedRegistration = getSetting("registrationEnabled");
    savedWelcome = getSetting("welcomeMessageEnabled");
    savedMaxLoginAttempts = getSetting("maxLoginAttempts");
    await setSetting("welcomeMessageEnabled", false);

    socket = await openSocket();
    observer = await openSocket();
    ip = getSocketIp(serverSocket(socket));
});

beforeEach(() => {
    seedFixtures();
    delete loginAttempts[ip];
});

afterAll(async () => {
    await setSetting("registrationEnabled", savedRegistration);
    await setSetting("welcomeMessageEnabled", savedWelcome);
    await setSetting("maxLoginAttempts", savedMaxLoginAttempts);
    delete serverconfig.serverinfo.registration.accessCodes[accessCode];
    delete loginAttempts[ip];

    const ids = createdIds();
    for (const id of ids) {
        delete serverconfig.servermembers[id];
        delete usersocket[id];
    }
    serverconfig.serverroles[DEFAULT_ROLE].members = serverconfig.serverroles[DEFAULT_ROLE].members.filter(id => !ids.includes(id));

    await removeFixtures();

    const rows = await queryDatabase(`SELECT id FROM members WHERE loginName LIKE ?`, [`${loginPrefix}%`]);
    for (const id of new Set([...ids, ...rows.map(row => row.id)])) {
        await queryDatabase(`DELETE FROM messages WHERE authorId = ?`, [id]);
        await queryDatabase(`DELETE FROM members WHERE id = ?`, [id]);
    }
});

describe("userConnected for a new member", () => {
    beforeAll(async () => {
        await setSetting("registrationEnabled", true);
    });

    afterAll(async () => {
        await setSetting("registrationEnabled", savedRegistration);
    });

    test("asks for onboarding first and creates nothing", async () => {
        const client = await openSocket();
        const payload = registration("onboarding", { onboarding: false });
        const prompt = waitForEvent(client, "doAccountOnboarding");

        const res = await emit(client, "userConnected", payload, 4000);

        expect(res).toEqual({ error: "Onboarding not completed", finishedOnboarding: false, type: "success" });
        expect(await prompt).not.toBe(NO_RESPONSE);
        expect(serverconfig.servermembers[payload.id]).toBeUndefined();
        expect(serverSocket(client).data.memberId).toBeUndefined();
    });

    test("needs a password", async () => {
        const client = await openSocket();
        const payload = registration("nopassword", { password: null });

        const res = await emit(client, "userConnected", payload, 4000);

        expect(res.error).toContain("Missing password");
        expect(serverconfig.servermembers[payload.id]).toBeUndefined();
    });

    test("creates the member, signs the socket in and announces it", async () => {
        const client = await openSocket();
        const payload = registration("created", { status: "fresh" });
        const broadcast = waitForEvent(observer, "updateMemberList", () => true, 4000);

        const res = await emit(client, "userConnected", payload, 6000);

        expect(res.finishedOnboarding).toBe(true);
        expect(res.id).toBe(payload.id);
        expect(res.name).toBe("Members New");
        expect(res.loginName).toBe(payload.loginName);
        expect(res.token).toMatch(/^\d{48}$/);
        expect(await broadcast).not.toBe(NO_RESPONSE);

        const member = serverconfig.servermembers[payload.id];
        expect(member.token).toBe(res.token);
        expect(member.status).toBe("fresh");
        expect(member.onboarding).toBe(true);
        expect(member.password).not.toBe(testPassword);
        expect(member.password).toStartWith("$argon2id$");
        expect(serverconfig.serverroles[DEFAULT_ROLE].members).toContain(payload.id);
        expect(serverSocket(client).data.memberId).toBe(payload.id);
        expect(usersocket[payload.id]).toBe(client.id);

        const row = await storedRow(payload.id);
        expect(row.loginName).toBe(payload.loginName);
        expect(row.token).toBe(res.token);

        const announced = await until(async () => (await queryDatabase(`SELECT messageId FROM messages WHERE authorId = ? AND room = ?`, [payload.id, String(getSetting("defaultChannel"))])).length === 1);
        expect(announced).toBe(true);

        const members = await emit(client, "getServerMembers", { id: res.id, token: res.token });
        expect(members[payload.id].name).toBe("Members New");
    });

    test("a taken login name gets a suffix", async () => {
        const first = await emit(await openSocket(), "userConnected", registration("taken"), 6000);
        const second = await emit(await openSocket(), "userConnected", registration("taken"), 6000);

        expect(first.loginName).toBe(loginPrefix + "taken");
        expect(second.finishedOnboarding).toBe(true);
        expect(second.id).not.toBe(first.id);
        expect(second.loginName).not.toBe(first.loginName);
        expect(second.loginName).toStartWith(loginPrefix + "taken");
        expect(serverconfig.servermembers[first.id].loginName).toBe(first.loginName);
    });
});

describe("userConnected for an existing member", () => {
    test("signs the socket in with the stored account", async () => {
        const broadcast = waitForEvent(observer, "updateMemberList");
        const { socket: client, response } = await connectAs(USER);

        expect(response.finishedOnboarding).toBe(true);
        expect(response.id).toBe(USER.id);
        expect(response.name).toBe(USER.name);
        expect(serverSocket(client).data.memberId).toBe(USER.id);
        expect(usersocket[USER.id]).toBe(client.id);
        expect(serverSocket(client).rooms.has(USER.id)).toBe(true);
        expect(await broadcast).not.toBe(NO_RESPONSE);
    });
});

describe("Registration switched off", () => {
    beforeEach(async () => {
        await setSetting("registrationEnabled", false);
        serverconfig.serverinfo.registration.accessCodes[accessCode] = { expires: -1, maxUses: 1 };
    });

    test("updateRegistration needs manageServer", async () => {
        await setSetting("registrationEnabled", true);
        const res = await emit(socket, "updateRegistration", auth(USER, { enabled: false }));

        expect(res).toEqual({ error: "You dont have permissions to change the registraion settings." });
        expect(getSetting("registrationEnabled")).toBe(true);
    });

    test("updateRegistration switches registration off and on", async () => {
        await setSetting("registrationEnabled", true);

        socket.emit("updateRegistration", auth(ADMIN, { enabled: false }));
        expect(await until(() => getSetting("registrationEnabled") === false)).toBe(true);

        socket.emit("updateRegistration", auth(ADMIN, { enabled: true }));
        expect(await until(() => getSetting("registrationEnabled") === true)).toBe(true);
    });

    test("a new member without access code is rejected", async () => {
        const client = await openSocket();
        const payload = registration("closed");

        const res = await emit(client, "userConnected", payload, 4000);

        expect(res.error).toContain("Registration is disabled on this server.");
        expect(res.registration).toBe(false);
        expect(serverconfig.servermembers[payload.id]).toBeUndefined();
        expect(powVerifiedUsers).not.toContain(client.id);
        expect(await emit(client, "getServerMembers", auth(USER), 500)).toBe(NO_RESPONSE);
    });

    test("a wrong access code is rejected", async () => {
        const client = await openSocket();
        const payload = registration("wrongcode", { code: "members-test-wrong" });

        const res = await emit(client, "userConnected", payload, 4000);

        expect(res.error).toBe("The invite code you've used is incorrect");
        expect(serverconfig.servermembers[payload.id]).toBeUndefined();
        expect(serverconfig.serverinfo.registration.accessCodes[accessCode].maxUses).toBe(1);
    });

    test("an expired access code is rejected", async () => {
        serverconfig.serverinfo.registration.accessCodes[accessCode].expires = Date.now() - 1000;
        const client = await openSocket();
        const payload = registration("expired", { code: accessCode });

        const res = await emit(client, "userConnected", payload, 4000);

        expect(res.error).toBe("The invite code you've used has expired");
        expect(serverconfig.servermembers[payload.id]).toBeUndefined();
    });

    test("a valid access code registers the member and is used up", async () => {
        const first = registration("code", { code: accessCode });
        const res = await emit(await openSocket(), "userConnected", first, 6000);

        expect(res.finishedOnboarding).toBe(true);
        expect(serverconfig.servermembers[first.id].loginName).toBe(first.loginName);
        expect(serverconfig.serverinfo.registration.accessCodes[accessCode].maxUses).toBe(0);

        const second = registration("codeagain", { code: accessCode });
        const again = await emit(await openSocket(), "userConnected", second, 4000);

        expect(again.error).toBe("The invite code you've used has been used up");
        expect(serverconfig.servermembers[second.id]).toBeUndefined();
    });

    test("existing members still connect", async () => {
        const { socket: client, response } = await connectAs(USER);

        expect(response.finishedOnboarding).toBe(true);
        expect(response.id).toBe(USER.id);
        expect(serverSocket(client).data.memberId).toBe(USER.id);
    });
});

describe("userLogin", () => {
    let account;

    beforeAll(async () => {
        await setSetting("registrationEnabled", true);
        account = await emit(await openSocket(), "userConnected", registration("password"), 6000);
        expect(account.finishedOnboarding).toBe(true);
        expect(await until(async () => !!(await storedRow(account.id)))).toBe(true);
    });

    beforeEach(async () => {
        await setSetting("registrationEnabled", true);
        await setSetting("maxLoginAttempts", savedMaxLoginAttempts);
    });

    test("the correct password returns the account", async () => {
        const client = await openSocket();
        const res = await emit(client, "userLogin", { loginName: account.loginName, password: testPassword }, 6000);

        expect(res.error).toBeNull();
        expect(res.member.id).toBe(account.id);
        expect(res.member.loginName).toBe(account.loginName);
        expect(res.member.token).toBe(account.token);

        const members = await emit(client, "getServerMembers", { id: res.member.id, token: res.member.token });
        expect(members[account.id].name).toBe("Members New");
    });

    test("a wrong password is rejected", async () => {
        const res = await emit(await openSocket(), "userLogin", { loginName: account.loginName, password: "wrong-password" }, 6000);

        expect(res).toEqual({ error: "Invalid login on sign up" });
    });

    test("an unknown login name is rejected", async () => {
        const res = await emit(await openSocket(), "userLogin", { loginName: loginPrefix + "missing", password: testPassword }, 6000);

        expect(res).toEqual({ error: "Account not found" });
    });

    test("too many attempts end the connection even with the correct password", async () => {
        await setSetting("maxLoginAttempts", 2);
        const client = await openSocket();

        const first = await emit(client, "userLogin", { loginName: account.loginName, password: "wrong-password" }, 6000);
        const second = await emit(client, "userLogin", { loginName: account.loginName, password: "wrong-password" }, 6000);
        expect(first).toEqual({ error: "Invalid login on sign up" });
        expect(second).toEqual({ error: "Invalid login on sign up" });

        const disconnected = waitForDisconnect(client);
        const third = await emit(client, "userLogin", { loginName: account.loginName, password: testPassword }, 6000);

        expect(third).toEqual({ error: bannedText });
        expect(await disconnected).toBe(true);

        await queryDatabase(`DELETE FROM bans WHERE ip = ?`, [ip]);
    });
});
