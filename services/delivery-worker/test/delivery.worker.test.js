const { describe, it, beforeEach, afterEach } = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("crypto");
const axios = require("axios");

const { getRetryDelay } = require("../src/utils/retry");
const Event = require("../src/models/Event");
const Endpoint = require("../src/models/Endpoint");
const DeliveryAttempt = require("../src/models/DeliveryAttempt");
const DeliveryJob = require("../src/models/DeliveryJob");
const { processDelivery } = require("../src/services/delivery.service");

describe("Retry Backoff Schedule", () => {
    it("returns exponential retry delays and caps at 2 hours", () => {
        assert.equal(getRetryDelay(1), 60 * 1000);
        assert.equal(getRetryDelay(2), 5 * 60 * 1000);
        assert.equal(getRetryDelay(3), 30 * 60 * 1000);
        assert.equal(getRetryDelay(4), 2 * 60 * 60 * 1000);
        assert.equal(getRetryDelay(10), 2 * 60 * 60 * 1000);
    });
});

describe("Delivery Service", () => {
    const origExists = DeliveryJob.exists;
    const origUpdateOne = DeliveryJob.updateOne;
    const origEventFindById = Event.findById;
    const origEndpointFindById = Endpoint.findById;
    const origAttemptCreate = DeliveryAttempt.create;
    const origAxiosPost = axios.post;
    const prevAllow = process.env.ALLOW_PRIVATE_WEBHOOK_URLS;

    beforeEach(() => {
        delete process.env.ALLOW_PRIVATE_WEBHOOK_URLS;
    });

    afterEach(() => {
        DeliveryJob.exists = origExists;
        DeliveryJob.updateOne = origUpdateOne;
        Event.findById = origEventFindById;
        Endpoint.findById = origEndpointFindById;
        DeliveryAttempt.create = origAttemptCreate;
        axios.post = origAxiosPost;

        if (prevAllow === undefined) {
            delete process.env.ALLOW_PRIVATE_WEBHOOK_URLS;
        } else {
            process.env.ALLOW_PRIVATE_WEBHOOK_URLS = prevAllow;
        }
    });

    const mockValidFixtures = (url = "https://93.184.216.34/webhook") => {
        DeliveryJob.exists = async () => ({ _id: "job-1" });
        Event.findById = async () => ({
            _id: "evt-1",
            eventType: "user.created",
            data: { userId: "123" },
            createdAt: new Date("2026-12-20T00:00:00.000Z")
        });
        Endpoint.findById = () => ({
            select: async () => ({
                _id: "ep-1",
                url,
                secret: "supersecretkey",
                isActive: true
            })
        });
    };

    it("delivers webhook with valid HMAC-SHA256 signature and marks job delivered", async () => {
        mockValidFixtures();

        let posted = null;
        axios.post = async (url, body, config) => {
            posted = { url, body, config };
            return { status: 200 };
        };

        let recordedAttempt = null;
        DeliveryAttempt.create = async (doc) => {
            recordedAttempt = doc;
            return doc;
        };

        let jobUpdate = null;
        DeliveryJob.updateOne = async (filter, update) => {
            jobUpdate = { filter, update };
            return { modifiedCount: 1 };
        };

        await processDelivery({
            _id: "job-1",
            eventId: "evt-1",
            endpointId: "ep-1",
            attempts: 0,
            maxAttempts: 5,
            claimToken: "tok-1"
        });

        assert.ok(posted);
        assert.equal(posted.config.maxRedirects, 0);
        assert.equal(posted.config.headers["X-HookRelay-Delivery"], "job-1");
        assert.equal(posted.config.headers["X-HookRelay-Event"], "user.created");

        const expectedSig =
            "sha256=" +
            crypto
                .createHmac("sha256", "supersecretkey")
                .update(posted.body)
                .digest("hex");
        assert.equal(posted.config.headers["X-HookRelay-Signature"], expectedSig);

        assert.equal(recordedAttempt.success, true);
        assert.equal(recordedAttempt.statusCode, 200);
        assert.equal(jobUpdate.filter.claimToken, "tok-1");
        assert.equal(jobUpdate.update.$set.status, "delivered");
        assert.equal(jobUpdate.update.$set.attempts, 1);
    });

    it("schedules exponential retry when webhook returns HTTP 500", async () => {
        mockValidFixtures();

        axios.post = async () => ({ status: 500 });
        DeliveryAttempt.create = async (doc) => doc;

        let jobUpdate = null;
        DeliveryJob.updateOne = async (_filter, update) => {
            jobUpdate = update;
            return { modifiedCount: 1 };
        };

        const before = Date.now();
        await processDelivery({
            _id: "job-2",
            eventId: "evt-1",
            endpointId: "ep-1",
            attempts: 1,
            maxAttempts: 5,
            claimToken: "tok-2"
        });

        assert.equal(jobUpdate.$set.status, "retrying");
        assert.equal(jobUpdate.$set.attempts, 2);
        assert.equal(jobUpdate.$set.lastError, "Webhook returned HTTP 500");
        // Attempt 2 delay = 5 minutes (300,000 ms)
        assert.ok(jobUpdate.$set.nextRetryAt.getTime() >= before + 295000);
    });

    it("moves job to dead-letter state once maxAttempts is reached", async () => {
        mockValidFixtures();

        axios.post = async () => ({ status: 502 });
        DeliveryAttempt.create = async (doc) => doc;

        let jobUpdate = null;
        DeliveryJob.updateOne = async (_filter, update) => {
            jobUpdate = update;
            return { modifiedCount: 1 };
        };

        await processDelivery({
            _id: "job-3",
            eventId: "evt-1",
            endpointId: "ep-1",
            attempts: 4,
            maxAttempts: 5,
            claimToken: "tok-3"
        });

        assert.equal(jobUpdate.$set.status, "dead");
        assert.equal(jobUpdate.$set.attempts, 5);
    });

    it("blocks SSRF destinations at delivery time without calling axios.post and dead-letters the job", async () => {
        mockValidFixtures("http://169.254.169.254/latest/meta-data/");

        let postCalled = false;
        axios.post = async () => {
            postCalled = true;
            return { status: 200 };
        };

        let recordedAttempt = null;
        DeliveryAttempt.create = async (doc) => {
            recordedAttempt = doc;
            return doc;
        };

        let jobUpdate = null;
        DeliveryJob.updateOne = async (_filter, update) => {
            jobUpdate = update;
            return { modifiedCount: 1 };
        };

        await processDelivery({
            _id: "job-ssrf",
            eventId: "evt-1",
            endpointId: "ep-1",
            attempts: 0,
            maxAttempts: 5,
            claimToken: "tok-ssrf"
        });

        assert.equal(postCalled, false);
        assert.equal(recordedAttempt.success, false);
        assert.match(recordedAttempt.error, /private or reserved IP/i);
        assert.equal(jobUpdate.$set.status, "dead");
    });
});
