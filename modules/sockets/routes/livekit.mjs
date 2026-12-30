import Logger from "@hackthedev/terminal-logger";
import * as yaml from "js-yaml";
import {AccessToken, WebhookReceiver} from "livekit-server-sdk";
import {hasPermission, resolveChannelById} from "../../functions/chat/main.mjs";
import {checkHttpAuth, validateMemberId} from "../../functions/main.mjs";
import express from "express";
import path from "path";
import fs from "fs";
import {serverconfig} from "../../functions/init/config.mjs";
import {app} from "../../functions/init/web.mjs";


export async function initLivekitEndpoints(){
    const livekitPath = process.env.LIVEKIT_YAML_PATH || path.join(path.resolve(), "livekit", "livekit.yaml");

    if (!fs.existsSync(livekitPath)) {
        Logger.error(`LiveKit config file not found at: ${livekitPath}`);
        process.exit(0);
    }

    const fileContents = fs.readFileSync(livekitPath, "utf8");
    const data = yaml.load(fileContents);
    const firstEntry = Object.entries(data.keys || {})[0];

    const API_KEY = firstEntry?.[0] || serverconfig.serverinfo.livekit.key;
    const API_SECRET = firstEntry?.[1] || serverconfig.serverinfo.livekit.secret;

    const webhookReceiver = new WebhookReceiver(API_KEY, API_SECRET);

    app.post("/token", express.json(), async (req, res) => {
        const {roomName, participantName, memberId, channelId, token: memberToken} = req.body || {};

        if (!roomName && roomName !== 0 || !participantName) {
            res
                .status(400)
                .json({error: "roomName and participantName are required"});
            return;
        }

        let authedMemberId = null;
        if (memberId && memberToken && await validateMemberId(memberId, null, memberToken) === true) {
            authedMemberId = String(memberId);
        } else {
            const authInfo = await checkHttpAuth(req);
            if (authInfo?.valid === true && authInfo?.member?.id) authedMemberId = String(authInfo.member.id);
        }

        if (!authedMemberId) {
            res.status(401).json({error: "You need to be logged in for this"});
            return;
        }

        const channel = resolveChannelById(channelId);
        if (!channel || String(roomName) !== String(channelId)) {
            res.status(403).json({error: "You're not allowed to chat here"});
            return;
        }

        if (!await hasPermission(authedMemberId, ["useVOIP", "viewChannel"], channelId, "all")) {
            res.status(403).json({error: "You're not allowed to chat here"});
            return;
        }

        const at = new AccessToken(API_KEY, API_SECRET, {
            identity: authedMemberId,
        });
        at.addGrant({roomJoin: true, room: roomName});
        const token = await at.toJwt();

        res.json({token, bitrate: channel.bitrate ?? 128});
    });

    app.post("/livekit/webhook", express.raw({type: "*/*"}), async (req, res) => {
        try {
            const event = await webhookReceiver.receive(
                req.body,
                req.get("Authorization"),
            );
            console.log(event);
        } catch (error) {
            console.error("Error validating webhook event", error);
        }
        res.status(200).send();
    });
}

export default (io) => (socket) => {};
