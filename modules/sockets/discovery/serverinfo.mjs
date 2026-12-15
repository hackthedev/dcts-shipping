import {getSetting, setSetting} from "../../functions/servers.mjs";
import Logger from "../../functions/logger.mjs";
import {rateLimit} from "../../functions/ratelimit.mjs";
import express from "express";
import {getPublicServerInfoObject} from "../getServerInfo.mjs";
import {serverconfig} from "../../functions/init/config.mjs";
import {app} from "../../functions/init/web.mjs";

const pingLimiter = rateLimit({
    windowMs: 60_000,
    ipLimit: 10,
    sigLimit: 20000,
    trustProxy: true
});


app.get("/discover", pingLimiter, express.json(), async (req, res) => {
    res.set("Cache-Control", "no-store");

    try {
        if (getSetting("discoveryEnabled") === true) {
            res.json(await getPublicServerInfoObject())
            return;
        }
    } catch (e) {
        Logger.error(e);
        res.json({error: "Internal server error"})
    }

    res.json({error: "Discovery is not enabled on this server"});
});

// will break if removed
export default (io) => (socket) => {
}
