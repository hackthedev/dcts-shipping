import { io } from "socket.io-client";
import { beforeAll, afterAll } from "bun:test";
import { initSetupWizard } from "../index.mjs";
import {installWebLibs, starter} from "../modules/functions/init/web.mjs";
import { getServerRuntimeConfig, loadServerSettings } from "../modules/functions/servers.mjs";
import {serverconfig, initConfig} from "../modules/functions/init/config.mjs";
import {powVerifiedUsers} from "../modules/sockets/pow.mjs";
import {queryDatabase} from "../modules/functions/mysql/mysql.mjs";

export let clientSocket;
const testMemberIds = ["123456789012", "123456789013"];

beforeAll(async () => {
    await initConfig();
    await initSetupWizard(true);

    if (!queryDatabase.mock) {
        const runtime = await getServerRuntimeConfig("0", serverconfig);
        serverconfig.serverroles = runtime.serverroles;
        serverconfig.groups = runtime.groups;
        serverconfig.serverinfo.registration.accessCodes = runtime.serverinfo.registration.accessCodes;
        await loadServerSettings("0");
    }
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

    serverconfig.servermembers[testMemberIds[0]] ??= {
        id: "123456789012",
        token: "test",
        name: "System Test Member 1",
        onboarding: true
    }

    serverconfig.servermembers[testMemberIds[1]] ??= {
        id: "123456789013",
        token: "test",
        name: "System Test Member 2",
        onboarding: true
    }

    powVerifiedUsers.push(clientSocket.id);
}, 30_000);

afterAll(async () => {
    clientSocket?.disconnect();
    for (const id of testMemberIds) delete serverconfig.servermembers[id];
    await queryDatabase(`DELETE FROM messages WHERE authorId IN (?, ?)`, testMemberIds);
    await queryDatabase(`DELETE FROM members WHERE id IN (?, ?)`, testMemberIds);
});
