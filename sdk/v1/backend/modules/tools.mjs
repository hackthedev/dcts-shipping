import argon2 from "argon2";
import {serverconfig} from "../../../../modules/functions/init/config.mjs";
import {io} from "../../../../modules/functions/init/sockets.mjs";


export default new class {
    Sockets = new class {
        getSocketFromMemberId(memberId) {
            if (!memberId) throw new Error("No member id provided")
            return [...io.sockets.sockets.values()].find(socket => socket.memberId === memberId)?.memberId ?? null;
        }
    }
    Media = new class {
        getInternalUrl(url) {
            if (!url) throw new Error("Missing url parameter");

            const host = serverconfig?.serverinfo?.app?.url?.dcts;
            if (!host) throw new Error("Missing host parameter in config! (serverinfo.app.url.dcts)");

            const cleanUrl = String(url).trim();
            const base = host.includes("://") ? host : `http://${host}`;

            if (!cleanUrl.includes("://")) {
                return cleanUrl.startsWith("/") ? cleanUrl : `/${cleanUrl}`;
            }

            const parsed = new URL(cleanUrl);
            const allowed = new URL(base);

            if (parsed.host !== allowed.host) return cleanUrl;

            return `${parsed.pathname}${parsed.search}${parsed.hash}`;
        }

        getExternalUrl(url) {
            if (!url) throw new Error("Missing url parameter");

            const host = serverconfig?.serverinfo?.app?.url?.dcts;
            if (!host) throw new Error("Missing host parameter in config! (serverinfo.app.url.dcts)");

            const cleanUrl = String(url).trim();
            if (cleanUrl.includes("://")) return cleanUrl;

            const base = host.includes("://") ? host : `http://${host}`;
            return new URL(this.getInternalUrl(cleanUrl), base).href;
        }
    }

    Cryptography = new class {
        async hashPassword(password) {
            if (typeof password !== "string" || !password) throw new Error("Invalid password!");

            return await argon2.hash(password, {
                type: argon2.argon2id,
                memoryCost: 19456,
                timeCost: 2,
                parallelism: 1
            });
        }

        async verifyPassword(password, hash) {
            if (!password || !hash) return false;

            try {
                return await argon2.verify(hash, password);
            } catch {
                return false;
            }
        }
    }

    get(obj, path) {
        let current = obj;

        for (const part of path.split(".")) {
            current = current?.[part];
        }

        return current;
    }

    set(obj, path, value) {
        const parts = path.split(".");
        const last = parts.pop();
        let target = obj;

        for (const part of parts) {
            if (typeof target[part] !== "object" || target[part] === null) target[part] = {};
            target = target[part];
        }

        target[last] = value;
    }
}
