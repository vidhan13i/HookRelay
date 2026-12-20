const { describe, it, beforeEach, afterEach } = require("node:test");
const assert = require("node:assert/strict");

const {
    isPrivateOrReservedIp,
    assertSafeWebhookUrl,
    createPinnedLookup
} = require("../../shared/security/ssrf");

const Endpoint = require("../src/models/Endpoint");
const endpointService = require("../src/services/endpoint.service");

describe("SSRF Guard", () => {
    const prevAllow = process.env.ALLOW_PRIVATE_WEBHOOK_URLS;

    beforeEach(() => {
        delete process.env.ALLOW_PRIVATE_WEBHOOK_URLS;
    });

    afterEach(() => {
        if (prevAllow === undefined) {
            delete process.env.ALLOW_PRIVATE_WEBHOOK_URLS;
        } else {
            process.env.ALLOW_PRIVATE_WEBHOOK_URLS = prevAllow;
        }
    });

    it("detects private, loopback, link-local, and reserved IPv4/IPv6 addresses", () => {
        const blocked = [
            "127.0.0.1",
            "127.10.20.30",
            "10.0.0.1",
            "172.16.0.1",
            "172.31.255.254",
            "192.168.1.100",
            "169.254.169.254",
            "100.64.0.1",
            "0.0.0.0",
            "255.255.255.255",
            "::1",
            "::",
            "::ffff:127.0.0.1",
            "::ffff:169.254.169.254",
            "fe80::1",
            "fc00::1",
            "fd12:3456::1",
            "ff02::1"
        ];

        for (const ip of blocked) {
            assert.equal(isPrivateOrReservedIp(ip), true, `Expected ${ip} to be blocked`);
        }

        const allowed = [
            "93.184.216.34",
            "8.8.8.8",
            "1.1.1.1",
            "172.32.0.1",
            "192.169.1.1",
            "2606:4700:4700::1111"
        ];

        for (const ip of allowed) {
            assert.equal(isPrivateOrReservedIp(ip), false, `Expected ${ip} to be allowed`);
        }
    });

    it("blocks localhost, .internal, non-HTTP protocols, credentials, and private IPs", async () => {
        const badUrls = [
            "http://localhost:4000/hook",
            "http://api.internal/hook",
            "http://printer.local/hook",
            "http://127.0.0.1:8080/hook",
            "http://169.254.169.254/latest/meta-data/",
            "http://[::1]:8080/hook",
            "http://user:pass@93.184.216.34/hook",
            "ftp://93.184.216.34/hook",
            "file:///etc/passwd"
        ];

        for (const url of badUrls) {
            await assert.rejects(
                () => assertSafeWebhookUrl(url),
                (err) => err.code === "SSRF_BLOCKED" && err.statusCode === 400,
                `Expected SSRF rejection for ${url}`
            );
        }
    });

    it("blocks hostnames whose DNS resolves to private IPs (DNS rebinding guard)", async () => {
        await assert.rejects(
            () =>
                assertSafeWebhookUrl("https://evil.example.com/webhook", {
                    lookup: async () => [{ address: "10.0.0.5", family: 4 }]
                }),
            /private or reserved IP/
        );
    });

    it("allows hostnames resolving to public IPs and pins lookup results", async () => {
        const result = await assertSafeWebhookUrl("https://hooks.example.com/webhook", {
            lookup: async () => [{ address: "93.184.216.34", family: 4 }]
        });

        assert.equal(result.addresses[0].address, "93.184.216.34");

        const pinned = createPinnedLookup(result.url.hostname, result.addresses);
        await new Promise((resolve, reject) => {
            pinned("hooks.example.com", {}, (err, address, family) => {
                if (err) return reject(err);
                assert.equal(address, "93.184.216.34");
                assert.equal(family, 4);
                resolve();
            });
        });

        await new Promise((resolve) => {
            pinned("other.example.com", {}, (err) => {
                assert.ok(err);
                assert.equal(err.code, "SSRF_BLOCKED");
                resolve();
            });
        });
    });

    it("permits private URLs only when allowPrivate is explicitly enabled", async () => {
        const res = await assertSafeWebhookUrl("http://127.0.0.1:9999/hook", {
            allowPrivate: true,
            resolveDns: false
        });
        assert.equal(res.url.hostname, "127.0.0.1");
    });
});

describe("Endpoint Service", () => {
    const origCreate = Endpoint.create;
    const origFindOneAndUpdate = Endpoint.findOneAndUpdate;
    const prevAllow = process.env.ALLOW_PRIVATE_WEBHOOK_URLS;

    beforeEach(() => {
        delete process.env.ALLOW_PRIVATE_WEBHOOK_URLS;
    });

    afterEach(() => {
        Endpoint.create = origCreate;
        Endpoint.findOneAndUpdate = origFindOneAndUpdate;
        if (prevAllow === undefined) {
            delete process.env.ALLOW_PRIVATE_WEBHOOK_URLS;
        } else {
            process.env.ALLOW_PRIVATE_WEBHOOK_URLS = prevAllow;
        }
    });

    it("rejects SSRF URLs on createEndpoint before touching the database", async () => {
        let called = false;
        Endpoint.create = async () => {
            called = true;
            return {};
        };

        await assert.rejects(
            () =>
                endpointService.createEndpoint("6b2654a41d956d2168384810", {
                    name: "Metadata probe",
                    url: "http://169.254.169.254/latest/meta-data",
                    events: ["user.created"]
                }),
            (err) => err.statusCode === 400 && err.code === "SSRF_BLOCKED"
        );

        assert.equal(called, false);
    });

    it("rejects SSRF URLs on updateEndpoint", async () => {
        let called = false;
        Endpoint.findOneAndUpdate = async () => {
            called = true;
            return {};
        };

        await assert.rejects(
            () =>
                endpointService.updateEndpoint(
                    "6b2654a41d956d2168384810",
                    "6b2654a41d956d2168384811",
                    { url: "http://127.0.0.1:4001/health" }
                ),
            (err) => err.statusCode === 400 && err.code === "SSRF_BLOCKED"
        );

        assert.equal(called, false);
    });

    it("creates endpoint and deduplicates event names when URL is valid", async () => {
        process.env.ALLOW_PRIVATE_WEBHOOK_URLS = "true";
        Endpoint.create = async (doc) => ({
            _id: "6b2654a41d956d2168384899",
            ...doc,
            isActive: true,
            secret: "a".repeat(64),
            createdAt: new Date()
        });

        const created = await endpointService.createEndpoint("6b2654a41d956d2168384810", {
            name: "  Local Hook  ",
            url: "http://127.0.0.1:9000/hook",
            events: ["user.created", "user.created", " payment.success "]
        });

        assert.equal(created.name, "Local Hook");
        assert.deepEqual(created.events, ["user.created", "payment.success"]);
        assert.equal(created.secret.length, 64);
    });
});
