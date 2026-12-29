import BaseBuilder from "./baseBuilder.mjs";
import Tools from "./tools.mjs";
import Inbox from "./inbox.mjs";
import DM from "./dm.mjs";

import {getMemberAccountById} from "../../../../modules/functions/member.mjs";
import {saveMemberToDB} from "../../../../modules/functions/mysql/helper.mjs";
import {serverconfig} from "../../../../modules/functions/init/config.mjs";
import {addBan, removeBan} from "../../../../modules/functions/ban-system/helpers.mjs";
import {sendMessageToUser} from "../../../../modules/functions/main.mjs";
import {io} from "../../../../modules/functions/init/sockets.mjs";
import {addMute, removeMute} from "../../../../modules/functions/mute-system/helpers.mjs";
import {signer} from "../../../../modules/functions/init/general.mjs";


export default new class {
    Builder = class extends BaseBuilder {
        static validators = {
            name: [value => typeof value === "string" && value.trim().length > 0 && value.length <= 20, "Name must be a string and max 20 char. long"],
            id: [value => typeof value === "string" && value.trim().length > 0, "Id must be a string"],
            token: [value => typeof value === "string" && value.trim().length === 48, "token must be a 48 character long string"],
            loginName: [value => typeof value === "string" && value.trim().length > 0, "login name must be a string and non empty"],
            icon: [value => (typeof value === "string" && value.trim().length > 0) || value == null, "Icon url must be a string or null"],
            banner: [value => (typeof value === "string" && value.trim().length > 0) || value == null, "Banner url must be a string or null"],
            card: [value => (typeof value === "string" && value.trim().length > 0) || value == null, "Card url must be a string or null"],
            aboutme: [value => (typeof value === "string") || value == null , "Aboutme must be a string or null"],
            status: [value => (typeof value === "string") || value == null, "Status must be a string or null"],
            country_code: [value => (typeof value === "string" && value.trim().length <= 3) || value == null, "Country code must be a string or null and 2 characters long"],
            homeServer: [value => value == null || (typeof value === "string" && value.length <= 255), "Invalid home server"],
            publicKey: [value => (typeof value === "string" && value.trim().length > 0) || value == null, "Public key must be a string or null"],
            joined: [value => (typeof value === "number") || value == null, "Timestamp must be a unix timestamp number"],
            lastOnline: [value => (typeof value === "number") || value == null, "Timestamp must be a unix timestamp number"],
            isBanned: [value => typeof value === "boolean", "Value must be a boolean"],
            isMuted: [value => typeof value === "boolean", "Value must be a boolean"],
            isVerifiedKey: [value => typeof value === "boolean", "Value must be a boolean"],
            onboarding: [value => typeof value === "boolean", "Value must be a boolean"],
            password: [value => typeof value === "string", "Password must be a string"],
            type: [value => (typeof value === "string") || value == null, "Type must be a string"],
        }

        constructor(customData = {}) {
            super();
            this.data = {
                id: null,
                token: null,
                loginName: null,
                name: null,         // display name
                //
                icon: "/img/default_pfp.png",
                banner: null,       // profile banner
                card: null,         // member list image
                //
                aboutme: null,      // supports html
                status: null,
                //
                country_code: null,
                publicKey: null,
                homeServer: null,
                //
                joined: null,
                lastOnline: null,
                isBanned: false,
                isMuted: false,
                isVerifiedKey: false,
                onboarding: false,
                //
                password: null,
                type: null,
                ...customData
            }
        }

        get DM() {
            return new DM(this.data.id);
        }

        disconnect(reason = null) {
            let socketId = Tools.Sockets.getSocketFromMemberId(this.data.id);
            if (!socketId) return {error: `No socket found with id ${this.data?.id}}`};

            try {
                sendMessageToUser(socketId, {
                    title: "You've been disconnected",
                    message: reason ? `Reason:<br>${reason}` : "",
                    buttons: {
                        "0": {
                            text: "Ok",
                            events: "onclick='closeModal()'"
                        }
                    },
                    type: "error",
                    displayTime: 600000,
                    wasDisconnected: true
                });

                io.sockets.sockets.get(socketId).disconnect();
            } catch (ex) {
                return {error: ex}
            }

            return {error: null};
        }

        async unmute(...identifiers) {
            identifiers = identifiers.filter(id => id !== undefined && id !== null);
            if(identifiers?.length === 0) throw new Error("Identifier is required");
            let result = await removeMute(...identifiers);
            io.emit("updateMemberList");
            return result;
        }

        async mute({
                       issuerMemberId = "system",
                       duration = "perma",
                       reason = ""
                   }) {

            let muteResult = null;
            if(this.data.publicKey){
                muteResult = await addMute({
                    identifier: signer.normalizePublicKey(this.data.publicKey),
                    issuerId: issuerMemberId,
                    duration,
                    reason,
                })
            }
            else if(this.data.id){
                muteResult = addMute({
                    identifier: this.data.id,
                    issuerId: issuerMemberId,
                    duration,
                    reason,
                })
            }
            else{
                throw new Error("Neighter a member id or public key was found")
            }

            this.save();
            io.emit("updateMemberList");
            return muteResult;
        }

        async save() {
            if (!this.data.id) throw new Error("missing member id!")
            if (!this.data.token) throw new Error("missing member token!")
            if (!this.data.loginName) throw new Error("missing login name!")

            this.data.joined ??= serverconfig.servermembers[this.data.id]?.joined ?? Date.now();

            await saveMemberToDB(this.data.id, this.data);

            serverconfig.servermembers[this.data.id] ??= {};
            serverconfig.servermembers[this.data.id] = {
                ...serverconfig.servermembers[this.data.id],
                ...this.data
            }

            return true;
        }

        async unban(identifier) {
            let result = null;
            if (this.data.publicKey) {
                result = await removeBan(identifier)
            }
            if (this.data.id) {
                result = await removeBan(identifier)
            }

            return result;
        }

        async ban({bannedBy = "system", reason = "", until = -1}) {
            let result = null;
            if (this.data.publicKey) {
                result = await addBan({
                    identifier: this.data.publicKey,
                    bannedBy,
                    reason,
                    until
                })
            }
            if (this.data.id) {
                result = await addBan({
                    identifier: this.data.id,
                    bannedBy,
                    reason,
                    until
                })
            }

            return result;
        }

        setOnboarding(boolean) {
            return this.setValue("onboarding", !!boolean);
        }

        setVerifiedKey(boolean) {
            return this.setValue("isVerifiedKey", !!boolean);
        }

        setBanned(boolean) {
            return this.setValue("isBanned", !!boolean);
        }

        setLastOnline(timestamp) {
            return this.setValue("lastOnline", timestamp);
        }

        setJoined(timestamp) {
            return this.setValue("joined", timestamp);
        }

        setCountryCode(code) {
            return this.setValue("country_code", code);
        }

        setLoginName(content) {
            return this.setValue("loginName", content);
        }

        setId(id) {
            return this.setValue("id", id);
        }

        setToken(token) {
            return this.setValue("token", token);
        }

        setHomeServer(homeServer) {
            return this.setValue("homeServer", homeServer);
        }

        setPublicKey(publicKey) {
            if (this.data.publicKey !== publicKey) this.data.homeServer = null;
            return this.setValue("publicKey", publicKey);
        }

        setStatus(content) {
            return this.setValue("status", content);
        }

        setAbout(content) {
            return this.setValue("aboutme", content, true);
        }

        async setPassword(password) {
            this.check("password", password);
            this.data.password = await Tools.Cryptography.hashPassword(password);
            return this;
        }

        setCard(url = null) {
            return this.setValue("card", url);
        }

        setBanner(url = null) {
            return this.setValue("banner", url);
        }

        setIcon(url = "/img/default_pfp.png") {
            return this.setValue("icon", url);
        }

        setName(content) {
            return this.setValue("name", content);
        }

        setType(content) {
            return this.setValue("type", content);
        }
    }

    async setMemberHomeServer(memberId, data) {
        let member = serverconfig.servermembers[memberId];

        if (!member?.publicKey || !data?.sig) return false;
        if (!Number.isSafeInteger(data.timestamp)) return false;

        let host = Inbox.getHomeServer(data.host);
        let publicKey = member.publicKey;

        if (!host || Math.abs(Date.now() - data.timestamp) > 5 * 60 * 1000) return false;
        if (!await signer.verifyJson(data, publicKey)) return false;
        if (member.publicKey !== publicKey) return false;

        if (member.homeServer !== host || !member.isVerifiedKey) {
            member.homeServer = host;
            member.isVerifiedKey = true;

            await saveMemberToDB(memberId, member);
        }

        await Inbox.getDmAccount(member, true);
        return true;
    }

    async load(identifier, issuerId = null) {
        if (!identifier) throw new Error("Missing identifier!");
        let account = await getMemberAccountById(identifier, issuerId)
        return new this.Builder(account);
    }
}
