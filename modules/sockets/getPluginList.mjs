import { copyObject } from "../functions/main.mjs";
import { scanDirectory } from "../functions/io.mjs";
import { getActiveServerId } from "../functions/servers.mjs";
import path from "path";
import fs from "fs";

export default (io) => (socket) => {
    socket.on('getPluginList', async (member, response) => {
        const pluginsRoot = path.join(process.cwd(), "public", "plugins", getActiveServerId());
        if (!fs.existsSync(pluginsRoot)) {
            response({ type: 'success', plugins: {} });
            return;
        }

        let plugins = scanDirectory(pluginsRoot, { includeFiles: false, recursive: false });
        let pluginObj = {};

        // foreach plugin
        for (let i = 0; i < plugins.length; i++) {
            let pluginName = copyObject(plugins[i]).split(path.sep).pop();

            pluginObj[pluginName] = {};
            pluginObj[pluginName].filePaths = [];

            // check root of plugin
            let pluginRoot = scanDirectory(plugins[i], { includeFiles: true, recursive: false });

            // check for entry script
            if (pluginRoot.includes(`${plugins[i]}${path.sep}main.js`)) {
                let mainjs_path = `${plugins[i]}${path.sep}main.js`;
                pluginObj[pluginName].filePaths.push(mainjs_path);
                pluginObj[pluginName].filePaths = pluginObj[pluginName].filePaths.map(plugin => plugin.replace("public" + path.sep, ""));
            }
        }
        response({ type: 'success', plugins: pluginObj });
    });
};
