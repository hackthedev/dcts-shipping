import Inbox from "./modules/inbox.mjs";
import Tools from "./modules/tools.mjs";
import BaseBuilder from "./modules/baseBuilder.mjs";
import Members from "./modules/members.mjs";
import Messages from "./modules/messages.mjs";

export {sendSystemMessage} from "./modules/dm.mjs";


export default class DCTS {
    static Tools = Tools;
    static BaseBuilder = BaseBuilder;
    static Members = Members;
    static Messages = Messages;
    static Inbox = Inbox;
}
