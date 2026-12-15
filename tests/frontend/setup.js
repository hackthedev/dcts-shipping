import { JSDOM } from "jsdom";
import fs from "fs";
import path from "path";

const dom = new JSDOM("", {
    url: "http://localhost",
    runScripts: "outside-only"
});

const window = dom.window;

globalThis.window = window;
globalThis.document = window.document;

export function loadScript(file, globalName, extraExports = []) {
    const scriptPath = path.resolve(import.meta.dir, file);
    const scriptContent = fs.readFileSync(scriptPath, "utf8");
    const assignments = extraExports
        .map(name => `window["${name}"] = ${name};`)
        .join("\n");

    window.eval(`
        ${scriptContent}

        window["${globalName}"] = ${globalName};
        ${assignments}
    `);

    globalThis[globalName] = window[globalName];
}
