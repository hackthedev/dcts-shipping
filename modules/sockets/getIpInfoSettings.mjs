import {ipsec} from "../../index.mjs";
import {hasPermission} from "../functions/chat/main.mjs";
import Logger from "@hackthedev/terminal-logger";
import {validateMemberId} from "../functions/main.mjs";
import {getSetting, setSetting} from "../functions/servers.mjs";

export default (io) => (socket) => {
    socket.on("getIpInfoSettings", async function (member, response) {
        if (await validateMemberId(member?.id, socket, member?.token) !== true) {
            Logger.warn("ID or Token was invalid while requesting server information");
            Logger.warn(`ID: ${member?.id}`);
            Logger.warn(`Token: ${member?.token}`);
            return;
        }

        if (!await hasPermission(member.id, "manageIpSettings")) {
            return response({error: "You dont have permissions for that"});
        }

        const ip = {
            urlWhitelist: await getSetting("urlWhitelist"),
            companyDomainWhitelist: await getSetting("companyDomainWhitelist"),
            blacklist: await getSetting("blacklist"),
            whitelist: await getSetting("whitelist"),
            blockedCountryCodes: await getSetting("blockedCountryCodes"),
            blockDataCenter: await getSetting("blockDataCenter"),
            blockSatelite: await getSetting("blockSatelite"),
            blockCrawler: await getSetting("blockCrawler"),
            blockBogon: await getSetting("blockBogon"),
            blockProxy: await getSetting("blockProxy"),
            blockVPN: await getSetting("blockVPN"),
            blockTor: await getSetting("blockTor"),
            blockAbuser: await getSetting("blockAbuser"),
            apiKey: await getSetting("ipSecApiKey"),
        };

        return response({ip});
    });

    socket.on("saveIpInfoSettings", async function (member, response) {
        if (await validateMemberId(member?.id, socket, member?.token) !== true) {
            Logger.warn("ID or Token was invalid while requesting server information");
            Logger.warn(`ID: ${member?.id}`);
            Logger.warn(`Token: ${member?.token}`);
            return;
        }

        if (!await hasPermission(member.id, "manageIpSettings")) {
            return response({error: "You dont have permissions for that"});
        }

        const payload = member?.ip ?? {};
        if (payload.urlWhitelist != null) await setSetting("urlWhitelist", payload.urlWhitelist);
        if (payload.companyDomainWhitelist != null) await setSetting("companyDomainWhitelist", payload.companyDomainWhitelist);
        if (payload.blacklist != null) await setSetting("blacklist", payload.blacklist);
        if (payload.whitelist != null) await setSetting("whitelist", payload.whitelist);
        if (payload.blockedCountryCodes != null) await setSetting("blockedCountryCodes", payload.blockedCountryCodes);
        if (payload.blockDataCenter != null) await setSetting("blockDataCenter", payload.blockDataCenter);
        if (payload.blockSatelite != null) await setSetting("blockSatelite", payload.blockSatelite);
        if (payload.blockCrawler != null) await setSetting("blockCrawler", payload.blockCrawler);
        if (payload.blockBogon != null) await setSetting("blockBogon", payload.blockBogon);
        if (payload.blockProxy != null) await setSetting("blockProxy", payload.blockProxy);
        if (payload.blockVPN != null) await setSetting("blockVPN", payload.blockVPN);
        if (payload.blockTor != null) await setSetting("blockTor", payload.blockTor);
        if (payload.blockAbuser != null) await setSetting("blockAbuser", payload.blockAbuser);
        if (payload.apiKey != null) await setSetting("ipSecApiKey", payload.apiKey);

        await ipsec.updateRule({
            blockBogon: await getSetting("blockBogon"),
            blockSatelite: await getSetting("blockSatelite"),
            blockCrawler: await getSetting("blockCrawler"),
            blockProxy: await getSetting("blockProxy"),
            blockVPN: await getSetting("blockVPN"),
            blockTor: await getSetting("blockTor"),
            blockAbuser: await getSetting("blockAbuser"),
            urlWhitelist: await getSetting("urlWhitelist"),
            companyDomainWhitelist: await getSetting("companyDomainWhitelist"),
            blacklist: await getSetting("blacklist"),
            whitelist: await getSetting("whitelist"),
        });

        return response({error: null});
    });
};
