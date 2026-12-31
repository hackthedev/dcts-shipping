import {validateMemberId} from "../../functions/main.mjs";
import {hasPermission} from "../../functions/chat/main.mjs";
import {setSetting} from "../../functions/servers.mjs";

export default (io) => (socket) => {
    socket.on("updateDiscovery", async (member, response) => {
        if (await validateMemberId(member?.id, socket, member?.token) !== true) return;
        const reject = error => response?.({type: "error", msg: error, error});
        if (!await hasPermission(member.id, "manageServer")) {
            return reject("You don't have permission to change discovery settings.");
        }

        const {enabled, hosts} = member;
        if (typeof enabled !== "boolean") return reject("Expected a boolean for enabled.");
        if (hosts !== undefined && (!Array.isArray(hosts) || hosts.some(host => typeof host !== "string"))) {
            return reject("Expected an array of host names.");
        }

        if (hosts !== undefined) await setSetting("discoveryHosts", hosts);
        await setSetting("discoveryEnabled", enabled);
        response?.({type: "success", msg: "Discovery was successfully updated"});
    });
};
