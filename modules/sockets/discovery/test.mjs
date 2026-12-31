import {getSetting, setSetting} from "../../functions/servers.mjs";
import {getOnlineMemberCount, resolveGroupByChannelId} from "../../functions/chat/main.mjs";
import Logger from "@hackthedev/terminal-logger";
import {rateLimit} from "../../functions/ratelimit.mjs";
import express from "express";
import {serverconfig, versionCode} from "../../functions/init/config.mjs";
import {app} from "../../functions/init/web.mjs";

const pingLimiter = rateLimit({
    windowMs: 60_000,
    ipLimit: 1500,
    sigLimit: 120000,
    trustProxy: true
});

app.get("/discover", pingLimiter, express.json(), async (req, res) => {
    res.set("Cache-Control", "no-store");

    try {

        if (getSetting("discoveryEnabled") === true) {
            let groupId = resolveGroupByChannelId(getSetting("defaultChannel"));
            let group = null;
            if(groupId !== null){
                group = serverconfig.groups[groupId];
            }

            res.json({
                serverinfo: {
                    name: getSetting("name") || null,
                    about: getSetting("about") || null,
                    banner: getSetting("bannerUrl") || null,
                    icon: group?.info?.icon || null,
                    slots: {
                        online: await getOnlineMemberCount(),
                        limit: getSetting("slots"),
                        reserved: getSetting("reserved"),
                    },
                    registration: getSetting("registrationEnabled"),
                    uploadFileTypes: getSetting("uploadFileTypes"),
                    turn: getSetting("turn.enabled"),
                    version: versionCode
                }
            })

            return;
        }
        else{
            res.json({error: "Discovery is not enabled on this server"});
        }
    } catch (e) {
        Logger.error(e);
        res.json({error: "Internal server error"})
    }
});

// will break if removed
export default (io) => (socket) => {
}
