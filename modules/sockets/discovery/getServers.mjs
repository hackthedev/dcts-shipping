import {getSetting, setSetting} from "../../functions/servers.mjs";
import {rateLimit} from "../../functions/ratelimit.mjs";
import {getDiscoveredHosts} from "../../functions/discovery.mjs";
import Logger from "../../functions/logger.mjs";
import express from "express";
import {serverconfig} from "../../functions/init/config.mjs";
import {app} from "../../functions/init/web.mjs";

const pingLimiter = rateLimit({
    windowMs: 60_000,
    ipLimit: 1500,
    sigLimit: 120000,
    trustProxy: true
});

app.get("/servers", pingLimiter, express.json(), async (req, res) => {
    res.set("Cache-Control", "no-store");

    try {
        if (getSetting("discoveryEnabled") === true) {
            let serverlist = await getDiscoveredHosts();
            res.json({
                servers: serverlist
            })

            return;
        }
    } catch (e) {
        Logger.error(e);
        res.json({error: "Internal server error"})
    }

    res.json({error: "Discovery is not enabled on this server"});
});


export default (io) => (socket) => {
}
