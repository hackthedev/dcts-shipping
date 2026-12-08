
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
    let groupId = resolveGroupByChannelId(serverconfig.serverinfo.defaultChannel);
    let group = null;
    if(groupId !== null){
        group = serverconfig?.groups[groupId];
    }

    return group?.info?.icon || null;
}

export async function getPublicServerInfoObject(){

    return {
        serverinfo: {
            name: serverconfig.serverinfo.name,
            description: serverconfig.serverinfo.description,
            about: serverconfig.serverinfo.about,
            banner: serverconfig.serverinfo.banner ? DCTS.Tools.Media.getInternalUrl(serverconfig.serverinfo.banner) : null,
            icon: DCTS.Tools.Media.getInternalUrl(serverconfig.serverinfo.icon ?? getDefaultGroupIcon()),
            countryCode: serverconfig.serverinfo.countryCode,
            slots: {
                online: await getOnlineMemberCount(),
                limit: serverconfig.serverinfo.slots.limit,
                reserved: serverconfig.serverinfo.slots.reserved,
            },
            defaultChannel: serverconfig.serverinfo.defaultChannel,
            uploadFileTypes: serverconfig.serverinfo.uploadFileTypes,
            messageLoadLimit: serverconfig.serverinfo.messageLoadLimit,
            voip: serverconfig.serverinfo.livekit.enabled,
            registration: serverconfig.serverinfo.registration.enabled,
            instance: {
                contact: serverconfig.serverinfo.instance.contact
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
                    serverconfig.serverinfo.maxUploadStorageMb
                    ?? serverconfig.serverinfo.maxUploadStorage
                    ?? 1024;
                serverInfoObj.serverinfo.maxUploadStorage = serverInfoObj.serverinfo.maxUploadStorageMb;
                serverInfoObj.serverinfo.rateLimit = serverconfig.serverinfo.rateLimit
                serverInfoObj.serverinfo.dropInterval = serverconfig.serverinfo.dropInterval
                serverInfoObj.serverinfo.messageLoadLimit = serverconfig.serverinfo.messageLoadLimit

                serverInfoObj.serverinfo.moderation = serverconfig.serverinfo.moderation
                serverInfoObj.serverinfo.registration = serverconfig.serverinfo.registration
                serverInfoObj.serverinfo.login = serverconfig.serverinfo.login
                serverInfoObj.serverinfo.discovery = serverconfig.serverinfo.discovery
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
                if(member?.serverinfo?.name !== undefined) serverconfig.serverinfo.name = normalizeVar(sanitizeHTML(member.serverinfo.name));
                if(member?.serverinfo?.description !== undefined) serverconfig.serverinfo.description = normalizeVar(sanitizeHTML(member.serverinfo.description));
                if(member?.serverinfo?.countryCode !== undefined) serverconfig.serverinfo.countryCode = normalizeVar(stripHTML(member.serverinfo.countryCode));

                if(member?.serverinfo?.uploadFileTypes !== undefined) serverconfig.serverinfo.uploadFileTypes = stripHTML(member.serverinfo.uploadFileTypes);
                if(member?.serverinfo?.defaultChannel !== undefined) serverconfig.serverinfo.defaultChannel = stripHTML(member.serverinfo.defaultChannel);
                if(member?.serverinfo?.app?.url?.dcts !== undefined) {
                    serverconfig.serverinfo.app ??= {};
                    serverconfig.serverinfo.app.url ??= {};
                    serverconfig.serverinfo.app.url.dcts = stripHTML(member.serverinfo.app.url.dcts)
                        .replace(/^https?:\/\//i, "")
                        .replace(/\/+$/, "");
                }
                if(member?.serverinfo?.registration?.enabled !== undefined) serverconfig.serverinfo.registration.enabled = normalizeVar(stripHTML(member.serverinfo.registration.enabled));
                if(member?.serverinfo?.discovery?.enabled !== undefined) serverconfig.serverinfo.discovery.enabled = normalizeVar(stripHTML(member.serverinfo.discovery.enabled));
                if(member?.serverinfo?.discovery?.defaultStatus !== undefined) serverconfig.serverinfo.discovery.defaultStatus = stripHTML(member.serverinfo.discovery.defaultStatus);

                if(member?.serverinfo?.instance?.contact?.email !== undefined) serverconfig.serverinfo.instance.contact.email = normalizeVar(stripHTML(member.serverinfo.instance.contact.email));
                if(member?.serverinfo?.instance?.contact?.website !== undefined) serverconfig.serverinfo.instance.contact.website = normalizeVar(stripHTML(member.serverinfo.instance.contact.website));
                if(member?.serverinfo?.instance?.contact?.reddit !== undefined) serverconfig.serverinfo.instance.contact.reddit = normalizeVar(stripHTML(member.serverinfo.instance.contact.reddit));
                if(member?.serverinfo?.instance?.contact?.discord !== undefined) serverconfig.serverinfo.instance.contact.discord = normalizeVar(stripHTML(member.serverinfo.instance.contact.discord));
                if(member?.serverinfo?.instance?.contact?.github !== undefined) serverconfig.serverinfo.instance.contact.github = normalizeVar(stripHTML(member.serverinfo.instance.contact.github));
                if(member?.serverinfo?.instance?.contact?.owner?.name !== undefined) serverconfig.serverinfo.instance.contact.owner.name = normalizeVar(stripHTML(member.serverinfo.instance.contact.owner.name));
                if(member?.serverinfo?.instance?.contact?.signal !== undefined) serverconfig.serverinfo.instance.contact.signal = normalizeVar(stripHTML(member.serverinfo.instance.contact.signal));

                if(member?.serverinfo?.maxUploadStorageMb !== undefined || member?.serverinfo?.maxUploadStorage !== undefined) {
                    const maxUploadStorage = normalizeVar(stripHTML(
                        member.serverinfo.maxUploadStorageMb ?? member.serverinfo.maxUploadStorage,
                    ));
                    serverconfig.serverinfo.maxUploadStorage = maxUploadStorage;
                    serverconfig.serverinfo.maxUploadStorageMb = maxUploadStorage;
                }
                if(member?.serverinfo?.rateLimit !== undefined) serverconfig.serverinfo.rateLimit = normalizeVar(member.serverinfo.rateLimit);
                if(member?.serverinfo?.dropInterval !== undefined) serverconfig.serverinfo.dropInterval = normalizeVar(stripHTML(member.serverinfo.dropInterval));

                // new rate limit settings
                if(member?.serverinfo?.moderation?.ratelimit?.actions?.user_slowmode !== undefined) serverconfig.serverinfo.moderation.ratelimit.actions.user_slowmode = normalizeVar(stripHTML(member.serverinfo.moderation.ratelimit.actions.user_slowmode));
                if(member?.serverinfo?.moderation?.ratelimit?.actions?.user_slowmode_duration !== undefined) serverconfig.serverinfo.moderation.ratelimit.actions.user_slowmode_duration = normalizeVar(stripHTML(member.serverinfo.moderation.ratelimit.actions.user_slowmode_duration));
                if(member?.serverinfo?.moderation?.ratelimit?.actions?.ratelimit !== undefined) serverconfig.serverinfo.moderation.ratelimit.actions.ratelimit = normalizeVar(stripHTML(member.serverinfo.moderation.ratelimit.actions.ratelimit));
                if(member?.serverinfo?.moderation?.ratelimit?.record_history !== undefined) serverconfig.serverinfo.moderation.ratelimit.record_history = stripHTML(member.serverinfo.moderation.ratelimit.record_history);

                // some other mod settings
                if(member?.serverinfo?.moderation?.bans?.memberListHideBanned !== undefined) serverconfig.serverinfo.moderation.bans.memberListHideBanned = normalizeVar(stripHTML(member.serverinfo.moderation.bans.memberListHideBanned));
                if(member?.serverinfo?.moderation?.bans?.ipBanDuration !== undefined) serverconfig.serverinfo.moderation.bans.ipBanDuration = stripHTML(member.serverinfo.moderation.bans.ipBanDuration);

                // server home
                if (member?.serverinfo?.banner) serverconfig.serverinfo.banner = DCTS.Tools.Media.getInternalUrl(stripHTML(member.serverinfo.banner));
                if (member?.serverinfo?.icon) serverconfig.serverinfo.icon = DCTS.Tools.Media.getInternalUrl(stripHTML(member.serverinfo.icon));
                if (member?.serverinfo?.about) serverconfig.serverinfo.about = sanitizeHTML(member.serverinfo.about);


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
