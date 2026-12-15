import { io } from "socket.io-client";
import { beforeAll, afterAll } from "bun:test";
import { initSetupWizard } from "../index.mjs";
import {installWebLibs, starter} from "../modules/functions/init/web.mjs";
import {serverconfig, initConfig} from "../modules/functions/init/config.mjs";
import {powVerifiedUsers} from "../modules/sockets/pow.mjs";
import {queryDatabase} from "../modules/functions/mysql/mysql.mjs";

export let clientSocket;
const TEST_MEMBER_IDS = ["123456789012", "123456789013"];

beforeAll(async () => {
    await initConfig();
    await initSetupWizard(true);
    await installWebLibs();

    const { server } = starter.getServerInfo();

    clientSocket = io(`http://localhost:${server.address().port}`, {
        transports: ["websocket"],
        reconnection: false
    });

    await new Promise((resolve, reject) => {
        clientSocket.once("connect", resolve);
        clientSocket.once("connect_error", reject);
    });

    // This will create test members
    serverconfig.servermembers[TEST_MEMBER_IDS[0]] ??= {
        id: "123456789012",
        token: "test",
        name: "System Test Member 1",
        onboarding: true
    }

    serverconfig.servermembers[TEST_MEMBER_IDS[1]] ??= {
        id: "123456789013",
        token: "test",
        name: "System Test Member 2",
        onboarding: true
    }

    powVerifiedUsers.push(clientSocket.id);
}, 30_000);

afterAll(async () => {
    clientSocket?.disconnect();
    for (const id of TEST_MEMBER_IDS) delete serverconfig.servermembers[id];
    await queryDatabase(`DELETE FROM messages WHERE authorId IN (?, ?)`, TEST_MEMBER_IDS);
    await queryDatabase(`DELETE FROM members WHERE id IN (?, ?)`, TEST_MEMBER_IDS);
});
