import { serverconfig } from "../../modules/functions/init/config.mjs";
import { DEFAULT_ROLE, waitForEvent } from "../security/helpers.mjs";

export const SILENCE = 500;

export function addGroup(id, { name = `struct-group-${id}`, viewGroup = 1, isDeletable = 1 } = {}) {
    serverconfig.groups[id] = {
        info: {
            id,
            name,
            icon: "/img/default_icon.png",
            banner: "/img/default_banner.png",
            isDeletable,
            sortId: 0,
            access: []
        },
        channels: { categories: {} },
        permissions: { [DEFAULT_ROLE]: { viewGroup } }
    };
    return serverconfig.groups[id];
}

export function addCategory(groupId, id, { name = `struct-category-${id}`, sortId = 0 } = {}) {
    serverconfig.groups[groupId].channels.categories[id] = {
        info: { id, name, sortId },
        channel: {}
    };
    return serverconfig.groups[groupId].channels.categories[id];
}

export function addChannel(groupId, categoryId, id, { name = `struct-channel-${id}`, type = "text", sortId = 0, permissions } = {}) {
    serverconfig.groups[groupId].channels.categories[categoryId].channel[id] = {
        id,
        name,
        type,
        description: "",
        sortId,
        permissions: permissions ?? { [DEFAULT_ROLE]: { viewChannel: 1, sendMessages: 1, viewChannelHistory: 1 } }
    };
    return serverconfig.groups[groupId].channels.categories[categoryId].channel[id];
}

export function removeGroups(...ids) {
    for (const id of ids) delete serverconfig.groups[id];
}

export function removeGroupsExcept(knownIds) {
    for (const id of Object.keys(serverconfig.groups)) {
        if (!knownIds.includes(id)) delete serverconfig.groups[id];
    }
}

export function categoriesOf(groupId) {
    return serverconfig.groups[groupId].channels.categories;
}

export function channelsOf(groupId, categoryId) {
    return serverconfig.groups[groupId].channels.categories[categoryId].channel;
}

export function waitForModal(socket, title, timeout = 800) {
    return waitForEvent(socket, "modalMessage", data => data?.title === title, timeout);
}

export function settle(ms = 200) {
    return new Promise(resolve => setTimeout(resolve, ms));
}
