import {getSetting, setSetting} from "../functions/servers.mjs";
import { loginAttempts, xssFilters } from "../../index.mjs";
import {getNewDate, getSocketIp} from "../functions/chat/main.mjs";
import { findAndVerifyUser, } from "../functions/main.mjs";
import {banIp, checkMemberBan, getBan, removeBan, unbanIp} from "../functions/ban-system/helpers.mjs";
import {serverconfig} from "../functions/init/config.mjs";

export default (io) => (socket) => {
    // socket.on code here
    socket.on('userLogin', async function (member, response) {
        member.password = xssFilters.inHTMLData(member.password)
        member.loginName = xssFilters.inHTMLData(member.loginName)

        // Handling ip ban
        var ip = getSocketIp(socket);
        if (serverconfig.ipblacklist.hasOwnProperty(ip)) {

            // if the ban has expired, unban them
            if (Date.now() > serverconfig.ipblacklist[ip]) {
                unbanIp(socket)
            }
        }

        const ipBan = ip ? await getBan(ip) : null;
        if (ipBan) {
            if (Date.now() < Number(ipBan.until)) {
                response({ error: "You've been temporarily banned. Please try again later" })
                socket.disconnect();
                return;
            }

            await removeBan(ip);
        }

        // initiate login counter
        if (!loginAttempts.hasOwnProperty(ip)) {
            loginAttempts.push(ip);
            loginAttempts[ip] = 0;
        }

        // increase login counter
        loginAttempts[ip]++;

        // if count exceeded, temporarily ban ip and clean up
        if (loginAttempts[ip] > getSetting("maxLoginAttempts")) {
            banIp(socket, getNewDate(getSetting("ipBanDuration")).getTime());
            delete loginAttempts[ip];

            response({ error: "You've been temporarily banned. Please try again later" })
            socket.disconnect();
            return;
        }

        let loginCheck = await findAndVerifyUser(member.loginName, member.password);

        if (loginCheck.result === true) {
            let ban = await checkMemberBan(null, loginCheck.member);
            if (ban.result) return response({error: ban.text});

            response({ error: null, member: loginCheck.member })
        }
        else if (loginCheck.result === false) {
            response({ error: "Invalid login on sign up" })
        }
        else {
            response({ error: "Account not found" })
        }
    });
}
