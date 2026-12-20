const dns = require("dns");
const http = require("http");
const https = require("https");
const net = require("net");

const BLOCKED_HOSTNAMES = new Set([
    "localhost",
    "localhost.localdomain",
    "ip6-localhost",
    "ip6-loopback"
]);

const BLOCKED_HOSTNAME_SUFFIXES = [
    ".localhost",
    ".local",
    ".internal"
];

const ipv4ToInt = (ip) => {
    const parts = ip.split(".").map(Number);
    if (parts.length !== 4 || parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) {
        return null;
    }
    return ((parts[0] << 24) | (parts[1] << 16) | (parts[2] << 8) | parts[3]) >>> 0;
};

const inIpv4Cidr = (ipInt, baseStr, prefixLen) => {
    const baseInt = ipv4ToInt(baseStr);
    if (baseInt === null) return false;
    const mask = prefixLen === 0 ? 0 : (~((1 << (32 - prefixLen)) - 1)) >>> 0;
    return (ipInt & mask) === (baseInt & mask);
};

const BLOCKED_IPV4_CIDRS = [
    ["0.0.0.0", 8],         // Current network
    ["10.0.0.0", 8],        // RFC1918 private
    ["100.64.0.0", 10],     // CGNAT (RFC6598)
    ["127.0.0.0", 8],       // Loopback
    ["169.254.0.0", 16],    // Link-local / cloud metadata
    ["172.16.0.0", 12],     // RFC1918 private
    ["192.0.0.0", 24],      // IETF protocol assignments
    ["192.0.2.0", 24],      // TEST-NET-1
    ["192.168.0.0", 16],    // RFC1918 private
    ["198.18.0.0", 15],     // Benchmarking
    ["198.51.100.0", 24],   // TEST-NET-2
    ["203.0.113.0", 24],    // TEST-NET-3
    ["224.0.0.0", 4],       // Multicast
    ["240.0.0.0", 4]        // Reserved / broadcast
];

const parseIpv6Groups = (ip) => {
    // Strip zone index if present (e.g. fe80::1%eth0)
    const clean = ip.split("%")[0].toLowerCase();

    // Handle embedded IPv4 tail (e.g. ::ffff:127.0.0.1)
    let work = clean;
    const lastColon = work.lastIndexOf(":");
    if (lastColon !== -1 && work.slice(lastColon + 1).includes(".")) {
        const ipv4Int = ipv4ToInt(work.slice(lastColon + 1));
        if (ipv4Int === null) return null;
        const hi = ((ipv4Int >>> 16) & 0xffff).toString(16);
        const lo = (ipv4Int & 0xffff).toString(16);
        work = `${work.slice(0, lastColon)}:${hi}:${lo}`;
    }

    const halves = work.split("::");
    if (halves.length > 2) return null;

    const left = halves[0] ? halves[0].split(":").filter(Boolean) : [];
    const right = halves.length === 2 && halves[1] ? halves[1].split(":").filter(Boolean) : [];

    if (halves.length === 1 && left.length !== 8) return null;
    if (halves.length === 2 && left.length + right.length >= 8) return null;

    const missing = halves.length === 2 ? 8 - (left.length + right.length) : 0;
    const full = [...left, ...Array(missing).fill("0"), ...right];
    if (full.length !== 8) return null;

    const groups = full.map((g) => parseInt(g, 16));
    if (groups.some((n) => Number.isNaN(n) || n < 0 || n > 0xffff)) return null;
    return groups;
};

const isPrivateOrReservedIp = (ip) => {
    if (typeof ip !== "string" || !ip.trim()) return true;
    const trimmed = ip.trim().replace(/^\[|\]$/g, "");
    const clean = trimmed.split("%")[0];
    const family = net.isIP(clean);

    if (family === 4) {
        const ipInt = ipv4ToInt(clean);
        if (ipInt === null) return true;
        return BLOCKED_IPV4_CIDRS.some(([base, prefix]) =>
            inIpv4Cidr(ipInt, base, prefix)
        );
    }

    if (family === 6) {
        const groups = parseIpv6Groups(clean);
        if (!groups) return true;

        // :: (unspecified) and ::1 (loopback)
        const isAllZeroPrefix = groups.slice(0, 7).every((g) => g === 0);
        if (isAllZeroPrefix && (groups[7] === 0 || groups[7] === 1)) {
            return true;
        }

        // ::ffff:0:0/96 (IPv4-mapped IPv6)
        if (
            groups.slice(0, 5).every((g) => g === 0) &&
            groups[5] === 0xffff
        ) {
            const ipv4Int = ((groups[6] << 16) | groups[7]) >>> 0;
            return BLOCKED_IPV4_CIDRS.some(([base, prefix]) =>
                inIpv4Cidr(ipv4Int, base, prefix)
            );
        }

        // 64:ff9b::/96 (NAT64)
        if (
            groups[0] === 0x0064 &&
            groups[1] === 0xff9b &&
            groups.slice(2, 6).every((g) => g === 0)
        ) {
            const ipv4Int = ((groups[6] << 16) | groups[7]) >>> 0;
            return BLOCKED_IPV4_CIDRS.some(([base, prefix]) =>
                inIpv4Cidr(ipv4Int, base, prefix)
            );
        }

        // 100::/64 (discard)
        if (groups[0] === 0x0100 && groups.slice(1, 4).every((g) => g === 0)) {
            return true;
        }

        // fc00::/7 (unique local addresses)
        if ((groups[0] & 0xfe00) === 0xfc00) {
            return true;
        }

        // fe80::/10 (link-local)
        if ((groups[0] & 0xffc0) === 0xfe80) {
            return true;
        }

        // ff00::/8 (multicast)
        if ((groups[0] & 0xff00) === 0xff00) {
            return true;
        }

        return false;
    }

    return true;
};

const createSsrfError = (message, statusCode = 400) => {
    const error = new Error(message);
    error.statusCode = statusCode;
    error.code = "SSRF_BLOCKED";
    return error;
};

const defaultLookup = (hostname, options) => {
    return dns.promises.lookup(hostname, options);
};

const assertSafeWebhookUrl = async (rawUrl, options = {}) => {
    const allowPrivate =
        options.allowPrivate !== undefined
            ? Boolean(options.allowPrivate)
            : process.env.ALLOW_PRIVATE_WEBHOOK_URLS === "true";

    const resolveDns = options.resolveDns !== false;
    const lookupFn = options.lookup || defaultLookup;

    if (typeof rawUrl !== "string" || !rawUrl.trim()) {
        throw createSsrfError("A valid endpoint URL is required");
    }

    let parsedUrl;
    try {
        parsedUrl = new URL(rawUrl.trim());
    } catch {
        throw createSsrfError("Enter a valid URL");
    }

    if (!["http:", "https:"].includes(parsedUrl.protocol)) {
        throw createSsrfError("Only HTTP and HTTPS URLs are allowed");
    }

    if (parsedUrl.username || parsedUrl.password) {
        throw createSsrfError("Webhook URLs must not contain embedded credentials");
    }

    const hostname = parsedUrl.hostname.replace(/^\[|\]$/g, "").toLowerCase();
    if (!hostname) {
        throw createSsrfError("Enter a valid URL");
    }

    if (!allowPrivate) {
        if (
            BLOCKED_HOSTNAMES.has(hostname) ||
            BLOCKED_HOSTNAME_SUFFIXES.some((suffix) => hostname.endsWith(suffix))
        ) {
            throw createSsrfError("Webhook URLs targeting local or internal hostnames are blocked");
        }

        if (net.isIP(hostname) !== 0) {
            if (isPrivateOrReservedIp(hostname)) {
                throw createSsrfError("Webhook URLs targeting private or reserved IP addresses are blocked");
            }

            return {
                url: parsedUrl,
                addresses: [{ address: hostname, family: net.isIP(hostname) }]
            };
        }
    }

    if (!resolveDns) {
        return { url: parsedUrl, addresses: [] };
    }

    let resolved;
    try {
        resolved = await lookupFn(hostname, { all: true, verbatim: true });
    } catch {
        throw createSsrfError("Unable to resolve webhook hostname", 400);
    }

    const addresses = Array.isArray(resolved) ? resolved : [resolved];
    if (addresses.length === 0) {
        throw createSsrfError("Unable to resolve webhook hostname", 400);
    }

    if (!allowPrivate) {
        for (const entry of addresses) {
            if (!entry || isPrivateOrReservedIp(entry.address)) {
                throw createSsrfError(
                    "Webhook URL resolves to a private or reserved IP address"
                );
            }
        }
    }

    return {
        url: parsedUrl,
        addresses
    };
};

const createPinnedLookup = (expectedHostname, addresses) => {
    const normalizedExpected = expectedHostname.replace(/^\[|\]$/g, "").toLowerCase();
    const validAddresses = (addresses || []).filter((a) => a && a.address);

    return (hostname, opts, cb) => {
        if (typeof opts === "function") {
            cb = opts;
            opts = {};
        }

        const normalizedHost = String(hostname || "").replace(/^\[|\]$/g, "").toLowerCase();
        if (normalizedHost !== normalizedExpected || validAddresses.length === 0) {
            return cb(createSsrfError("Blocked unexpected hostname resolution during delivery"));
        }

        let candidates = validAddresses;
        if (opts && (opts.family === 4 || opts.family === 6)) {
            const byFamily = validAddresses.filter((a) => a.family === opts.family);
            if (byFamily.length > 0) {
                candidates = byFamily;
            }
        }

        if (opts && opts.all) {
            return cb(null, candidates);
        }

        const chosen = candidates[0];
        return cb(null, chosen.address, chosen.family || net.isIP(chosen.address));
    };
};

const createSafeAgents = (expectedHostname, addresses) => {
    const lookup = createPinnedLookup(expectedHostname, addresses);
    return {
        httpAgent: new http.Agent({ keepAlive: false, lookup }),
        httpsAgent: new https.Agent({ keepAlive: false, lookup })
    };
};

module.exports = {
    isPrivateOrReservedIp,
    assertSafeWebhookUrl,
    createPinnedLookup,
    createSafeAgents
};
