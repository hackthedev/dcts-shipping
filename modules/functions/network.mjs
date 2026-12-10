import dns from "dns";
import dnsPromises from "dns/promises";
import net from "net";
import http from "http";
import https from "https";

function stripBrackets(host) {
    return String(host ?? "").replace(/^\[/, "").replace(/\]$/, "");
}

export function isBlockedIp(ip) {
    ip = stripBrackets(ip);

    if (net.isIP(ip) === 4) {
        const octets = ip.split(".").map(Number);
        if (octets[0] === 10) return true;
        if (octets[0] === 127) return true;
        if (octets[0] === 0) return true;
        if (octets[0] === 169 && octets[1] === 254) return true;
        if (octets[0] === 172 && octets[1] >= 16 && octets[1] <= 31) return true;
        if (octets[0] === 192 && octets[1] === 168) return true;
        if (octets[0] === 100 && octets[1] >= 64 && octets[1] <= 127) return true;
        if (octets[0] === 192 && octets[1] === 0 && octets[2] === 0) return true;
        if (octets[0] === 198 && (octets[1] === 18 || octets[1] === 19)) return true;
        if (octets[0] >= 224) return true;
        return false;
    }

    if (net.isIP(ip) === 6) {
        const v = ip.toLowerCase();
        if (v === "::1" || v === "::") return true;
        if (v.startsWith("fc") || v.startsWith("fd")) return true;
        if (/^fe[89ab]/.test(v)) return true;
        if (v.startsWith("ff")) return true;
        if (v.startsWith("::ffff:")) {
            const mapped = v.slice(7);
            if (net.isIP(mapped) === 4) return isBlockedIp(mapped);
            return true;
        }
        return false;
    }

    return true;
}

export async function assertSafeHost(hostname) {
    hostname = stripBrackets(hostname);
    if (!hostname) throw new Error("Invalid host");

    if (net.isIP(hostname)) {
        if (isBlockedIp(hostname)) throw new Error("Blocked host");
        return;
    }

    const records = await dnsPromises.lookup(hostname, {all: true});
    if (!records.length) throw new Error("DNS failed");

    for (const record of records) {
        if (isBlockedIp(record.address)) throw new Error("Blocked host");
    }
}

export async function assertSafeUrl(url) {
    let parsed;
    try {
        parsed = new URL(String(url));
    } catch {
        throw new Error("Invalid URL");
    }

    if (!["http:", "https:"].includes(parsed.protocol)) throw new Error("Invalid protocol");
    await assertSafeHost(parsed.hostname);
    return parsed;
}

export function safeLookup(hostname, options, callback) {
    if (typeof options === "function") {
        callback = options;
        options = {};
    }
    if (typeof options === "number") options = {family: options};

    dns.lookup(hostname, {...options, all: true}, (err, addresses) => {
        if (err) return callback(err);

        const list = Array.isArray(addresses) ? addresses : [{address: addresses, family: net.isIP(addresses)}];
        if (!list.length) return callback(new Error("DNS failed"));
        if (list.some(entry => isBlockedIp(entry.address))) return callback(new Error("Blocked host"));

        if (options?.all) return callback(null, list);
        callback(null, list[0].address, list[0].family);
    });
}

const safeHttpAgent = new http.Agent({lookup: safeLookup});
const safeHttpsAgent = new https.Agent({lookup: safeLookup});

export function safeAgent(parsedUrl) {
    return parsedUrl?.protocol === "http:" ? safeHttpAgent : safeHttpsAgent;
}

function normalizeIp(ip) {
    ip = stripBrackets(String(ip ?? "").trim());
    if (ip.toLowerCase().startsWith("::ffff:") && net.isIP(ip.slice(7)) === 4) return ip.slice(7);
    return ip;
}

export function resolveClientIp(remoteAddress, headers = {}) {
    const remote = normalizeIp(remoteAddress);
    const viaProxy = remote && net.isIP(remote) !== 0 && isBlockedIp(remote);

    if (viaProxy) {
        const forwarded = headers?.["x-forwarded-for"];
        if (typeof forwarded === "string" && forwarded.length > 0) {
            const first = normalizeIp(forwarded.split(",")[0]);
            if (net.isIP(first) !== 0) return first;
        }

        const realIp = normalizeIp(headers?.["x-real-ip"]);
        if (realIp && net.isIP(realIp) !== 0) return realIp;
    }

    return remote || remoteAddress;
}
