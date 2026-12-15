import {getSetting, setSetting} from "../servers.mjs";
import {addBan} from "../ban-system/helpers.mjs";
import {serverconfig} from "../init/config.mjs";

export async function autobanXSS(identifier){
    console.log("checking ban")
    if(getSetting("allowXSSTesting") === true) return;
    if(!identifier) throw new Error("No identifier set")

    await addBan({
        identifier,
        reason: "XSS / Unallowed Vulnerability Testing",
    })
    console.log("banned")
}