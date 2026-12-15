import {getSetting, setSetting} from "../functions/servers.mjs";

import {getOnlineMemberCount, hasPermission, resolveGroupByChannelId} from "../functions/chat/main.mjs";
import Logger from "../functions/logger.mjs";
import {
    validateMemberId
} from "../functions/main.mjs";
import {sanitizeHTML, stripHTML} from "../functions/sanitizing/functions.mjs";
import {normalizeVar} from "./userConnected.mjs";
import {saveConfig, serverconfig, versionCode} from "../functions/init/config.mjs";
import {signer} from "../functions/init/general.mjs";
import DCTS from "../../sdk/v1/backend/dcts_sdk.mjs";

export function getDefaultGroupIcon(){
    let groupId = resolveGroupByChannelId(getSetting("defaultChannel"));
    let group = null;
    if(groupId !== null){
        group = serverconfig?.groups[groupId];
    }

    return group?.info?.icon || null;
}

export async function getPublicServerInfoObject(){

    return {
        serverinfo: {
            name: getSetting("name"),
            description: getSetting("description"),
            about: getSetting("about"),
            banner: getSetting("bannerUrl") ? DCTS.Tools.Media.getInternalUrl(getSetting("bannerUrl")) : null,
            icon: DCTS.Tools.Media.getInternalUrl(getSetting("icon") ?? getDefaultGroupIcon()),
            countryCode: getSetting("countryCode"),
            slots: {
                online: await getOnlineMemberCount(),
                limit: getSetting("slots"),
                reserved: getSetting("reserved"),
            },
            defaultChannel: getSetting("defaultChannel"),
            uploadFileTypes: getSetting("uploadFileTypes"),
            messageLoadLimit: getSetting("messageLoadLimit"),
            voip: serverconfig.serverinfo.livekit.enabled,
            registration: {
                enabled: getSetting("registrationEnabled"),
                accessCodes: serverconfig.serverinfo.registration.accessCodes,
            },
            instance: {
                contact: {
                    email: getSetting("contactEmail"),
                    website: getSetting("contactWebsite"),
                    reddit: getSetting("contactReddit"),
                    discord: getSetting("contactDiscord"),
                    github: getSetting("contactGithub"),
                    signal: getSetting("contactSignal"),
                    owner: getSetting("contactOwner"),
                }
            },
            features: [
                "messenger",
                "sdk_v1"
            ],
            address: serverconfig.serverinfo.app.url.dcts,
            version: versionCode,
            public_key: await signer.getPublicKey()
        }
    };
}

export default (io) => (socket) => {
    // socket.on code here
    socket.on("getServerInfo", async function (member, response) {
        if (await validateMemberId(member?.id, socket,  member?.token) === true
        ) {
            let serverInfoObj = await getPublicServerInfoObject();

            if (await hasPermission(member.id, "manageServer")) {
                // add more objects here
                serverInfoObj.serverinfo.maxUploadStorageMb =
                    getSetting("maxUploadStorageMb")
                    ?? getSetting("maxUploadStorageMb")
                    ?? 1024;
                serverInfoObj.serverinfo.maxUploadStorage = serverInfoObj.serverinfo.maxUploadStorageMb;
                serverInfoObj.serverinfo.rateLimit = getSetting("rateLimit")
                serverInfoObj.serverinfo.dropInterval = getSetting("dropInterval")
                serverInfoObj.serverinfo.messageLoadLimit = getSetting("messageLoadLimit")

                serverInfoObj.serverinfo.moderation = {
                    ip: {
                        urlWhitelist: getSetting("urlWhitelist"),
                        companyDomainWhitelist: getSetting("companyDomainWhitelist"),
                        blacklist: getSetting("blacklist"),
                        whitelist: getSetting("whitelist"),
                        blockedCountryCodes: getSetting("blockedCountryCodes"),
                        blockDataCenter: getSetting("blockDataCenter"),
                        blockSatelite: getSetting("blockSatelite"),
                        blockCrawler: getSetting("blockCrawler"),
                        blockBogon: getSetting("blockBogon"),
                        blockProxy: getSetting("blockProxy"),
                        blockVPN: getSetting("blockVPN"),
                        blockTor: getSetting("blockTor"),
                        blockAbuser: getSetting("blockAbuser"),
                    },
                    ratelimit: {
                        actions: {
                            user_slowmode: getSetting("userSlowmode"),
                            user_slowmode_duration: getSetting("userSlowmodeDuration"),
                            ratelimit: getSetting("actionRateLimit"),
                        },
                        record_history: getSetting("recordHistory"),
                    },
                    bans: {
                        allowXSSTesting: getSetting("allowXSSTesting"),
                        displayName: getSetting("displayName"),
                        displayMessageNotice: getSetting("displayMessageNotice"),
                        ipBanDuration: getSetting("ipBanDuration"),
                        memberListHideBanned: getSetting("memberListHideBanned"),
                    },
                }
                serverInfoObj.serverinfo.registration = {
                    enabled: getSetting("registrationEnabled"),
                    accessCodes: serverconfig.serverinfo.registration.accessCodes,
                }
                serverInfoObj.serverinfo.login = {
                    maxLoginAttempts: getSetting("maxLoginAttempts"),
                }
                serverInfoObj.serverinfo.discovery = {
                    enabled: getSetting("discoveryEnabled"),
                    networkSyncing: getSetting("discoveryNetworkSyncing"),
                    defaultStatus: getSetting("discoveryDefaultStatus"),
                    hosts: getSetting("discoveryHosts"),
                }
            }

            response(serverInfoObj);
        }
        else {
            Logger.warn("ID or Token was invalid while requesting server information");
            Logger.warn(`ID: ${member.id}`);
            Logger.warn(`Token: ${member.token}`);
        }
    });

    socket.on("saveServerInfo", async function (member, response) {
        if (await validateMemberId(member?.id, socket,  member?.token) === true
        ) {
            if (await hasPermission(member.id, "manageServer")) {
                if(member?.serverinfo?.name !== undefined) await setSetting("name", normalizeVar(sanitizeHTML(member.serverinfo.name)));
                if(member?.serverinfo?.description !== undefined) await setSetting("description", normalizeVar(sanitizeHTML(member.serverinfo.description)));
                if(member?.serverinfo?.countryCode !== undefined) await setSetting("countryCode", normalizeVar(stripHTML(member.serverinfo.countryCode)));

                if(member?.serverinfo?.uploadFileTypes !== undefined) await setSetting("uploadFileTypes", stripHTML(member.serverinfo.uploadFileTypes));
                if(member?.serverinfo?.defaultChannel !== undefined) await setSetting("defaultChannel", stripHTML(member.serverinfo.defaultChannel));
                if(member?.serverinfo?.app?.url?.dcts !== undefined) {
                    serverconfig.serverinfo.app ??= {};
                    serverconfig.serverinfo.app.url ??= {};
                    serverconfig.serverinfo.app.url.dcts = stripHTML(member.serverinfo.app.url.dcts)
                        .replace(/^https?:\/\//i, "")
                        .replace(/\/+$/, "");
                }
                if(member?.serverinfo?.registration?.enabled !== undefined) await setSetting("registrationEnabled", normalizeVar(stripHTML(member.serverinfo.registration.enabled)));
                if(member?.serverinfo?.discovery?.enabled !== undefined) await setSetting("discoveryEnabled", normalizeVar(stripHTML(member.serverinfo.discovery.enabled)));
                if(member?.serverinfo?.discovery?.defaultStatus !== undefined) await setSetting("discoveryDefaultStatus", stripHTML(member.serverinfo.discovery.defaultStatus));

                if(member?.serverinfo?.instance?.contact?.email !== undefined) await setSetting("contactEmail", normalizeVar(stripHTML(member.serverinfo.instance.contact.email)));
                if(member?.serverinfo?.instance?.contact?.website !== undefined) await setSetting("contactWebsite", normalizeVar(stripHTML(member.serverinfo.instance.contact.website)));
                if(member?.serverinfo?.instance?.contact?.reddit !== undefined) await setSetting("contactReddit", normalizeVar(stripHTML(member.serverinfo.instance.contact.reddit)));
                if(member?.serverinfo?.instance?.contact?.discord !== undefined) await setSetting("contactDiscord", normalizeVar(stripHTML(member.serverinfo.instance.contact.discord)));
                if(member?.serverinfo?.instance?.contact?.github !== undefined) await setSetting("contactGithub", normalizeVar(stripHTML(member.serverinfo.instance.contact.github)));
                if(member?.serverinfo?.instance?.contact?.owner?.name !== undefined) await setSetting("contactOwner", {...getSetting("contactOwner"), name: normalizeVar(stripHTML(member.serverinfo.instance.contact.owner.name))});
                if(member?.serverinfo?.instance?.contact?.signal !== undefined) await setSetting("contactSignal", normalizeVar(stripHTML(member.serverinfo.instance.contact.signal)));

                if(member?.serverinfo?.maxUploadStorageMb !== undefined || member?.serverinfo?.maxUploadStorage !== undefined) {
                    const maxUploadStorage = normalizeVar(stripHTML(
                        member.serverinfo.maxUploadStorageMb ?? member.serverinfo.maxUploadStorage,
                    ));
                    await setSetting("maxUploadStorageMb", maxUploadStorage);
                }
                if(member?.serverinfo?.rateLimit !== undefined) await setSetting("rateLimit", normalizeVar(member.serverinfo.rateLimit));
                if(member?.serverinfo?.dropInterval !== undefined) await setSetting("dropInterval", normalizeVar(stripHTML(member.serverinfo.dropInterval)));

                // new rate limit settings
                if(member?.serverinfo?.moderation?.ratelimit?.actions?.user_slowmode !== undefined) await setSetting("userSlowmode", normalizeVar(stripHTML(member.serverinfo.moderation.ratelimit.actions.user_slowmode)));
                if(member?.serverinfo?.moderation?.ratelimit?.actions?.user_slowmode_duration !== undefined) await setSetting("userSlowmodeDuration", normalizeVar(stripHTML(member.serverinfo.moderation.ratelimit.actions.user_slowmode_duration)));
                if(member?.serverinfo?.moderation?.ratelimit?.actions?.ratelimit !== undefined) await setSetting("actionRateLimit", normalizeVar(stripHTML(member.serverinfo.moderation.ratelimit.actions.ratelimit)));
                if(member?.serverinfo?.moderation?.ratelimit?.record_history !== undefined) await setSetting("recordHistory", stripHTML(member.serverinfo.moderation.ratelimit.record_history));

                // some other mod settings
                if(member?.serverinfo?.moderation?.bans?.memberListHideBanned !== undefined) await setSetting("memberListHideBanned", normalizeVar(stripHTML(member.serverinfo.moderation.bans.memberListHideBanned)));
                if(member?.serverinfo?.moderation?.bans?.ipBanDuration !== undefined) await setSetting("ipBanDuration", stripHTML(member.serverinfo.moderation.bans.ipBanDuration));

                // server home
                if (member?.serverinfo?.banner) await setSetting("bannerUrl", DCTS.Tools.Media.getInternalUrl(stripHTML(member.serverinfo.banner)));
                if (member?.serverinfo?.icon) await setSetting("icon", DCTS.Tools.Media.getInternalUrl(stripHTML(member.serverinfo.icon)));
                if (member?.serverinfo?.about) await setSetting("about", sanitizeHTML(member.serverinfo.about));


                await saveConfig(serverconfig);
                return response({error: null})
            }

            response({ error: "You dont have permissions for that"});
        }
        else {
            Logger.warn("ID or Token was invalid while requesting server information");
            Logger.warn(`ID: ${member.id}`);
            Logger.warn(`Token: ${member.token}`);
        }
    });
}
