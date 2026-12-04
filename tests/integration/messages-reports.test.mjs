import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { queryDatabase } from "../../modules/functions/mysql/mysql.mjs";
import {
    ADMIN, CHANNEL_OPEN, MEMBERS, MOD, NO_RESPONSE, OTHER, USER,
    auth, emit, openSocket, removeFixtures, seedFixtures, waitForEvent
} from "../security/helpers.mjs";
import { createDmRoom, messageRow, removeDmData, sendDm, sendMessage, serverSocket, sleep, unique, until } from "./messages-helpers.mjs";

const MARKER = `report-${Date.now()}`;
const MEMBER_IDS = MEMBERS.map(member => member.id);

let adminSocket;
let modSocket;
let userSocket;
let otherSocket;

async function reportsWith(note) {
    return await queryDatabase(`SELECT * FROM reports WHERE reportNotes LIKE ?`, [`%${note}%`]);
}

async function removeReports() {
    await queryDatabase(`DELETE FROM reports WHERE reportNotes LIKE ?`, [`%${MARKER}%`]);
}

async function createMessageReport(note) {
    const reported = await sendMessage(otherSocket, OTHER, CHANNEL_OPEN, unique("reported"));
    const res = await emit(userSocket, "createReport", auth(USER, { targetId: reported.messageId, type: "message", description: note }), 4000);
    expect(res).toEqual({ type: "success", msg: "Report was created" });

    const rows = await reportsWith(note);
    expect(rows).toHaveLength(1);
    return { reported, report: rows[0] };
}

beforeAll(async () => {
    seedFixtures();
    await removeDmData(MEMBER_IDS);
    adminSocket = await openSocket({ member: ADMIN });
    modSocket = await openSocket({ member: MOD });
    userSocket = await openSocket({ member: USER });
    otherSocket = await openSocket({ member: OTHER });

    serverSocket(adminSocket).join(ADMIN.id);
    serverSocket(modSocket).join(MOD.id);
    serverSocket(userSocket).join(USER.id);
    serverSocket(otherSocket).join(OTHER.id);
});

afterAll(async () => {
    await removeReports();
    await removeDmData(MEMBER_IDS);
    await removeFixtures();
});

describe("createReport", () => {
    test("a reported message is stored and announced to report managers", async () => {
        const note = `${MARKER}-create`;
        const reported = await sendMessage(otherSocket, OTHER, CHANNEL_OPEN, unique("reported"));
        const adminGets = waitForEvent(adminSocket, "newReport", () => true, 4000);
        const modGets = waitForEvent(modSocket, "newReport", () => true, 600);
        const userGets = waitForEvent(userSocket, "newReport", () => true, 600);

        const res = await emit(userSocket, "createReport", auth(USER, { targetId: reported.messageId, type: "message", description: `<b>${note}</b>` }), 4000);
        expect(res).toEqual({ type: "success", msg: "Report was created" });
        expect(await adminGets).not.toBe(NO_RESPONSE);
        expect(await modGets).toBe(NO_RESPONSE);
        expect(await userGets).toBe(NO_RESPONSE);

        const rows = await reportsWith(note);
        expect(rows).toHaveLength(1);
        expect(rows[0].reportType).toBe("message");
        expect(rows[0].reportNotes).toBe(note);
        expect(rows[0].reportStatus).toBe("pending");
        expect(JSON.parse(rows[0].reportCreator).id).toBe(USER.id);
        expect(JSON.parse(rows[0].reportedUser).id).toBe(OTHER.id);

        const data = JSON.parse(rows[0].reportData);
        expect(data.messageId).toBe(reported.messageId);
        expect(data.message).toBe(reported.message);
    });

    test("a missing target is rejected", async () => {
        const note = `${MARKER}-notarget`;
        const res = await emit(userSocket, "createReport", auth(USER, { type: "message", description: note }), 4000);
        expect(res).toEqual({ error: "Missing report target member id" });
        expect(await reportsWith(note)).toHaveLength(0);
    });

    test("an unknown message cannot be reported", async () => {
        const note = `${MARKER}-unknown`;
        const res = await emit(userSocket, "createReport", auth(USER, { targetId: "100000000009", type: "message", description: note }), 4000);
        expect(res).toEqual({ type: "error", msg: "Message cant be reported" });
        expect(await reportsWith(note)).toHaveLength(0);
    });

    test("a wrong token gets no response and stores nothing", async () => {
        const note = `${MARKER}-badtoken`;
        const reported = await sendMessage(otherSocket, OTHER, CHANNEL_OPEN, unique("reported"));

        const res = await emit(userSocket, "createReport", { id: USER.id, token: OTHER.token, targetId: reported.messageId, type: "message", description: note }, 500);
        expect(res).toBe(NO_RESPONSE);
        await sleep(100);
        expect(await reportsWith(note)).toHaveLength(0);
    });

    test("a participant can report a direct message", async () => {
        const note = `${MARKER}-dm`;
        const roomId = await createDmRoom(otherSocket, OTHER, [USER.id]);
        const dmId = await sendDm(otherSocket, OTHER, roomId, unique("dm-text"));
        const adminGets = waitForEvent(adminSocket, "newReport", () => true, 4000);

        const missing = await emit(userSocket, "createReport", auth(USER, { targetId: dmId, type: "dm", description: note }), 4000);
        expect(missing).toEqual({ type: "error", error: "Missing plainText parameter" });
        expect(await reportsWith(note)).toHaveLength(0);

        const res = await emit(userSocket, "createReport", auth(USER, { targetId: dmId, type: "dm", description: note, plainText: "decrypted text" }), 4000);
        expect(res?.type).toBe("success");
        expect(await adminGets).not.toBe(NO_RESPONSE);

        const rows = await reportsWith(note);
        expect(rows).toHaveLength(1);
        expect(rows[0].reportType).toBe("dm");
        expect(rows[0].reportStatus).toBe("pending");
        expect(JSON.parse(rows[0].reportCreator).id).toBe(USER.id);
        expect(JSON.parse(rows[0].reportedUser).id).toBe(OTHER.id);
        expect(rows[0].reportCreator).not.toContain(USER.token);
        expect(rows[0].reportedUser).not.toContain(OTHER.token);

        const data = JSON.parse(rows[0].reportData);
        expect(data.messageId).toBe(dmId);
        expect(data.author.id).toBe(OTHER.id);
        expect(data.plainText).toBe("decrypted text");
    });
});

describe("fetchReports", () => {
    test("report managers get the reports without member secrets", async () => {
        const note = `${MARKER}-fetch`;
        const { reported, report } = await createMessageReport(note);

        const res = await emit(adminSocket, "fetchReports", auth(ADMIN), 4000);
        expect(res.type).toBe("success");
        expect(res.msg).toBe("Reports fetched");

        const entry = res.reports.find(item => item.id === report.id);
        expect(entry).toBeDefined();
        expect(entry.reportType).toBe("message");
        expect(entry.reportNotes).toBe(note);
        expect(entry.reportCreator.id).toBe(USER.id);
        expect(entry.reportCreator.name).toBe(USER.name);
        expect(entry.reportedUser.id).toBe(OTHER.id);
        expect(entry.reportData.messageId).toBe(reported.messageId);

        const serialized = JSON.stringify(res);
        expect(serialized).not.toContain(USER.token);
        expect(serialized).not.toContain(OTHER.token);
        expect(serialized).not.toContain("stored-password-hash");
    });

    test("members without manageReports are refused", async () => {
        const expected = { type: "error", msg: "You're not allowed to manage reports" };
        expect(await emit(userSocket, "fetchReports", auth(USER), 4000)).toEqual(expected);
        expect(await emit(modSocket, "fetchReports", auth(MOD), 4000)).toEqual(expected);
    });

    test("a wrong token gets no response", async () => {
        const res = await emit(adminSocket, "fetchReports", { id: ADMIN.id, token: USER.token }, 600);
        expect(res).toBe(NO_RESPONSE);
    });
});

describe("deleteReport", () => {
    test("members without manageReports cannot delete a report", async () => {
        const note = `${MARKER}-delete-denied`;
        const { report } = await createMessageReport(note);

        const res = await emit(userSocket, "deleteReport", auth(USER, { reportId: report.id }), 4000);
        expect(res).toEqual({ type: "error", msg: "You're not allowed to manage reports" });
        expect(await reportsWith(note)).toHaveLength(1);

        const wrongToken = await emit(adminSocket, "deleteReport", { id: ADMIN.id, token: USER.token, reportId: report.id }, 500);
        expect(wrongToken).toBe(NO_RESPONSE);
        expect(await reportsWith(note)).toHaveLength(1);
    });

    test("report managers delete a report", async () => {
        const note = `${MARKER}-remove`;
        const { reported, report } = await createMessageReport(note);

        const res = await emit(adminSocket, "deleteReport", auth(ADMIN, { reportId: report.id }), 4000);
        expect(res.type).toBe("success");
        expect(res.msg).toBe("Report deleted");
        expect(await reportsWith(note)).toHaveLength(0);
        expect(await messageRow(reported.messageId)).not.toBeNull();

        const again = await emit(adminSocket, "deleteReport", auth(ADMIN, { reportId: report.id }), 4000);
        expect(again.type).toBe("error");
        expect(again.msg).toBe("Cant delete Report");
    });
});

describe("deleteMessageInReport", () => {
    test("members without manageMessages cannot delete the reported message", async () => {
        const { reported } = await createMessageReport(`${MARKER}-msg-denied`);

        const res = await emit(userSocket, "deleteMessageInReport", auth(USER, { messageId: reported.messageId }), 4000);
        expect(res).toEqual({ type: "error", msg: "You're not allowed to manage messages" });
        expect(await messageRow(reported.messageId)).not.toBeNull();

        const wrongToken = await emit(adminSocket, "deleteMessageInReport", { id: ADMIN.id, token: USER.token, messageId: reported.messageId }, 500);
        expect(wrongToken).toBe(NO_RESPONSE);
        expect(await messageRow(reported.messageId)).not.toBeNull();
    });

    test("the reported message is deleted and the reporter is notified", async () => {
        const { reported } = await createMessageReport(`${MARKER}-msg-delete`);
        const userGets = waitForEvent(userSocket, "receiveDeleteMessage", id => id === reported.messageId, 4000);

        const res = await emit(adminSocket, "deleteMessageInReport", auth(ADMIN, { messageId: reported.messageId, reporterId: USER.id, reportedId: OTHER.id }), 4000);
        expect(res).toEqual({ type: "success", msg: "Message was deleted" });
        expect(await userGets).toBe(reported.messageId);
        expect(await messageRow(reported.messageId)).toBeNull();

        const systemMessages = async () => await queryDatabase(
            `SELECT dms.* FROM dms INNER JOIN dm_room_participants ON dm_room_participants.roomId = dms.roomId
             WHERE dm_room_participants.memberId = ? AND dms.authorId = ?`,
            [USER.id, "system"]
        );
        expect(await until(async () => (await systemMessages()).length === 1)).toBe(true);

        const notice = (await systemMessages())[0].message;
        expect(notice).toContain(OTHER.name);
        expect(notice).toContain("has been deleted");
    });

    test("an unknown message cannot be deleted", async () => {
        const res = await emit(adminSocket, "deleteMessageInReport", auth(ADMIN, { messageId: "100000000009" }), 4000);
        expect(res).toEqual({ type: "error", msg: "Message cant be deleted" });
    });
});
