import http from "node:http";
import net from "node:net";

const LOOPBACK_IPS = ["127.0.0.1", "::1"];
const MAX_WHITELIST_ENTRIES = 100;
const PROXY_TIMEOUT = 30_000;
const CLIENT_IP_HEADER = "x-dcts-management-client-ip";
const HOP_BY_HOP_HEADERS = new Set([
    "connection",
    "keep-alive",
    "proxy-authenticate",
    "proxy-authorization",
    "te",
    "trailer",
    "transfer-encoding",
    "upgrade",
]);

function stripBrackets(value) {
    return String(value ?? "").trim().replace(/^\[/, "").replace(/\]$/, "");
}

function normalizeIp(value) {
    const ip = stripBrackets(value);
    if (ip.toLowerCase().startsWith("::ffff:") && net.isIP(ip.slice(7)) === 4) {
        return ip.slice(7);
    }
    return ip;
}

function ipv4ToNumber(ip) {
    return ip.split(".").reduce((result, part) => (
        (result << 8n) + BigInt(Number(part))
    ), 0n);
}

function ipv6ToNumber(ip) {
    const sections = ip.split("::");
    if (sections.length > 2) return null;

    const left = sections[0] ? sections[0].split(":") : [];
    const right = sections[1] ? sections[1].split(":") : [];
    const missing = 8 - left.length - right.length;
    if (missing < 0 || (sections.length === 1 && missing !== 0)) return null;

    const parts = [
        ...left,
        ...Array.from({length: sections.length === 2 ? missing : 0}, () => "0"),
        ...right,
    ];
    if (parts.length !== 8) return null;

    return parts.reduce((result, part) => {
        if (!/^[0-9a-f]{1,4}$/i.test(part)) throw new Error("Invalid IPv6 address");
        return (result << 16n) + BigInt(`0x${part}`);
    }, 0n);
}

function ipToNumber(ip) {
    return net.isIP(ip) === 4
        ? ipv4ToNumber(ip)
        : net.isIP(ip) === 6
            ? ipv6ToNumber(ip)
            : null;
}

function matchesCidr(ip, cidr) {
    const [network, prefixText] = cidr.split("/");
    if (net.isIP(ip) === 0 || net.isIP(network) === 0 || net.isIP(ip) !== net.isIP(network)) {
        return false;
    }

    const maxPrefix = net.isIP(ip) === 4 ? 32 : 128;
    const prefix = Number(prefixText);
    if (!Number.isInteger(prefix) || prefix < 0 || prefix > maxPrefix) return false;

    const bits = BigInt(maxPrefix);
    const hostBits = bits - BigInt(prefix);
    const mask = hostBits === bits ? 0n : ((1n << bits) - 1n) ^ ((1n << hostBits) - 1n);
    return (ipToNumber(ip) & mask) === (ipToNumber(network) & mask);
}

function normalizeEntry(value) {
    const entry = stripBrackets(value);
    if (net.isIP(entry)) return normalizeIp(entry);

    const [address, prefix, ...rest] = entry.split("/");
    if (!address || !prefix || rest.length > 0) {
        throw new Error(`Invalid management IP whitelist entry: ${value}`);
    }

    const network = normalizeIp(address);
    const maxPrefix = net.isIP(network) === 4 ? 32 : net.isIP(network) === 6 ? 128 : -1;
    const prefixNumber = Number(prefix);
    if (maxPrefix < 0
        || !Number.isInteger(prefixNumber)
        || prefixNumber < 0
        || prefixNumber > maxPrefix) {
        throw new Error(`Invalid management IP whitelist entry: ${value}`);
    }

    return `${network}/${prefixNumber}`;
}

export function normalizeManagementIpWhitelist(value) {
    if (!Array.isArray(value)) {
        throw new Error("Management IP whitelist must be an array");
    }
    if (value.length > MAX_WHITELIST_ENTRIES) {
        throw new Error(`Management IP whitelist must not contain more than ${MAX_WHITELIST_ENTRIES} entries`);
    }

    const entries = new Set(LOOPBACK_IPS);
    for (const item of value) {
        if (typeof item !== "string" || !item.trim()) continue;
        entries.add(normalizeEntry(item));
    }
    return [...entries];
}

export function isManagementIpAllowed(ip, whitelist) {
    const address = normalizeIp(ip);
    if (!address) return false;

    for (const entry of normalizeManagementIpWhitelist(whitelist)) {
        if (entry.includes("/")) {
            if (matchesCidr(address, entry)) return true;
        } else if (normalizeIp(entry) === address) {
            return true;
        }
    }
    return false;
}

function isLoopbackAddress(ip) {
    const address = normalizeIp(ip);
    return address === "127.0.0.1" || address === "::1";
}

const PRIVATE_PROXY_NETWORKS = [
    "10.0.0.0/8",
    "172.16.0.0/12",
    "192.168.0.0/16",
    "169.254.0.0/16",
    "fc00::/7",
    "fe80::/10",
];

function isTrustedProxySource(ip) {
    const address = normalizeIp(ip);
    if (isLoopbackAddress(address)) return true;
    return PRIVATE_PROXY_NETWORKS.some((prefix) => matchesCidr(address, prefix));
}

export function getManagementClientIp(req) {
    const remote = normalizeIp(req.socket?.remoteAddress);
    if (isTrustedProxySource(remote)) {
        const forwarded = normalizeIp(req.headers?.[CLIENT_IP_HEADER]);
        if (net.isIP(forwarded) !== 0) return forwarded;

        const realIp = normalizeIp(req.headers?.["x-real-ip"]);
        if (net.isIP(realIp) !== 0) return realIp;

        const forwardedChain = String(req.headers?.["x-forwarded-for"] ?? "")
            .split(",")
            .map(entry => normalizeIp(entry))
            .filter(entry => net.isIP(entry) !== 0);
        if (forwardedChain.length > 0) return forwardedChain[forwardedChain.length - 1];
    }
    return remote;
}

function proxyHeaders(req, target, clientIp) {
    const headers = {};
    for (const [name, value] of Object.entries(req.headers)) {
        if (!HOP_BY_HOP_HEADERS.has(name.toLowerCase()) && value !== undefined) {
            headers[name] = value;
        }
    }
    headers.host = target.host;
    headers[CLIENT_IP_HEADER] = clientIp;
    return headers;
}

function sendProxyError(res, status, code, message) {
    if (res.headersSent || res.writableEnded) {
        res.destroy?.();
        return;
    }

    const body = JSON.stringify({error: {code, message}});
    res.statusCode = status;
    res.setHeader("Content-Type", "application/json; charset=utf-8");
    res.setHeader("Content-Length", Buffer.byteLength(body));
    res.setHeader("Cache-Control", "no-store");
    res.end(body);
}

export function createManagementProxyHandler(managementApiUrl) {
    const target = new URL(managementApiUrl);
    if (target.protocol !== "http:") {
        throw new Error("Management proxy target must use HTTP");
    }

    const targetPrefix = target.pathname === "/" ? "" : target.pathname.replace(/\/$/, "");

    return function managementProxy(req, res) {
        const requestPath = String(req.url ?? "/").startsWith("/")
            ? String(req.url ?? "/")
            : `/${String(req.url ?? "")}`;
        const clientIp = getManagementClientIp(req);
        const upstream = http.request({
            hostname: target.hostname,
            port: target.port || 80,
            method: req.method,
            path: `${targetPrefix}/api${requestPath}`,
            headers: proxyHeaders(req, target, clientIp),
        }, upstreamResponse => {
            const headers = {};
            for (const [name, value] of Object.entries(upstreamResponse.headers)) {
                if (!HOP_BY_HOP_HEADERS.has(name.toLowerCase()) && value !== undefined) {
                    headers[name] = value;
                }
            }
            res.statusCode = upstreamResponse.statusCode ?? 502;
            for (const [name, value] of Object.entries(headers)) {
                res.setHeader(name, value);
            }
            upstreamResponse.pipe(res);
        });

        upstream.setTimeout(PROXY_TIMEOUT, () => {
            upstream.destroy(new Error("Management API request timed out"));
        });
        upstream.on("error", () => {
            sendProxyError(
                res,
                502,
                "management_unavailable",
                "The management API is currently unavailable",
            );
        });
        req.on("aborted", () => upstream.destroy());
        req.pipe(upstream);
    };
}
