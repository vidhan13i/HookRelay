const { describe, it, afterEach } = require("node:test");
const assert = require("node:assert/strict");

const Endpoint = require("../src/models/Endpoint");
const Event = require("../src/models/Event");
const DeliveryJob = require("../src/models/DeliveryJob");
const { ingestEvent } = require("../src/services/ingest.service");

describe("Ingest Service", () => {
    const origEndpointFind = Endpoint.find;
    const origEventCreate = Event.create;
    const origJobInsertMany = DeliveryJob.insertMany;

    afterEach(() => {
        Endpoint.find = origEndpointFind;
        Event.create = origEventCreate;
        DeliveryJob.insertMany = origJobInsertMany;
    });

    it("rejects invalid userId, eventType, and non-object payloads", async () => {
        await assert.rejects(
            () => ingestEvent("not-an-id", "user.created", { ok: true }),
            (err) => err.statusCode === 400
        );

        await assert.rejects(
            () => ingestEvent("6b2654a41d956d2168384810", "bad event!", { ok: true }),
            (err) => err.statusCode === 400
        );

        await assert.rejects(
            () => ingestEvent("6b2654a41d956d2168384810", "user.created", ["not-object"]),
            (err) => err.statusCode === 400
        );
    });

    it("creates an Event and fans out pending DeliveryJobs for matching active endpoints", async () => {
        const fakeEndpoints = [
            { _id: "6b2654a41d956d2168384811" },
            { _id: "6b2654a41d956d2168384812" }
        ];

        Endpoint.find = () => ({
            select: async () => fakeEndpoints
        });

        Event.create = async (doc) => ({
            _id: "6b2654a41d956d2168384820",
            ...doc
        });

        let insertedDocs = [];
        DeliveryJob.insertMany = async (docs) => {
            insertedDocs = docs;
            return docs.map((d, i) => ({ _id: `job-${i}`, ...d }));
        };

        const result = await ingestEvent(
            "6b2654a41d956d2168384810",
            "user.created",
            { id: 42 }
        );

        assert.equal(result.matchedEndpoints, 2);
        assert.equal(result.jobsCreated, 2);
        assert.equal(insertedDocs[0].status, "pending");
        assert.equal(insertedDocs[0].attempts, 0);
        assert.equal(insertedDocs[0].maxAttempts, 5);
        assert.equal(insertedDocs[1].endpointId, "6b2654a41d956d2168384812");
    });
});
