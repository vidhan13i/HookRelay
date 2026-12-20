const { describe, it, afterEach } = require("node:test");
const assert = require("node:assert/strict");

const Endpoint = require("../src/models/Endpoint");
const Event = require("../src/models/Event");
const DeliveryJob = require("../src/models/DeliveryJob");
const DeliveryAttempt = require("../src/models/DeliveryAttempt");
const { ingestEvent, getEvents } = require("../src/services/ingest.service");
const { getDeliveries } = require("../src/services/delivery.service");

describe("Ingest Service", () => {
    const origEndpointFind = Endpoint.find;
    const origEventCreate = Event.create;
    const origEventFind = Event.find;
    const origEventCount = Event.countDocuments;
    const origJobInsertMany = DeliveryJob.insertMany;
    const origJobAggregate = DeliveryJob.aggregate;
    const origJobFind = DeliveryJob.find;
    const origAttemptFind = DeliveryAttempt.find;

    afterEach(() => {
        Endpoint.find = origEndpointFind;
        Event.create = origEventCreate;
        Event.find = origEventFind;
        Event.countDocuments = origEventCount;
        DeliveryJob.insertMany = origJobInsertMany;
        DeliveryJob.aggregate = origJobAggregate;
        DeliveryJob.find = origJobFind;
        DeliveryAttempt.find = origAttemptFind;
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

    it("lists events and delivery history with summary and latest attempt", async () => {
        Event.find = (q) => {
            if (q && q.userId) {
                return {
                    sort: () => ({ limit: () => ({ lean: async () => [{ _id: "evt-1", eventType: "order.created" }] }) }),
                    select: () => ({ lean: async () => [{ _id: "evt-1", eventType: "order.created", createdAt: new Date() }] })
                };
            }
            return { select: () => ({ lean: async () => [] }) };
        };
        Event.countDocuments = async () => 1;

        const evRes = await getEvents("6b2654a41d956d2168384810");
        assert.equal(evRes.count, 1);
        assert.equal(evRes.events[0].eventType, "order.created");

        DeliveryJob.aggregate = async () => [{ _id: "delivered", count: 1 }];
        DeliveryJob.find = () => ({
            sort: () => ({
                limit: () => ({
                    lean: async () => [{
                        _id: "job-1",
                        eventId: "evt-1",
                        endpointId: "ep-1",
                        status: "delivered",
                        attempts: 1,
                        maxAttempts: 5
                    }]
                })
            })
        });
        Endpoint.find = () => ({
            select: () => ({
                lean: async () => [{ _id: "ep-1", name: "Orders", url: "https://example.com/hook", isActive: true }]
            })
        });
        DeliveryAttempt.find = () => ({
            sort: () => ({
                lean: async () => [{ deliveryJobId: "job-1", attemptNumber: 1, statusCode: 200, responseTime: 18, success: true }]
            })
        });

        const delRes = await getDeliveries("6b2654a41d956d2168384810");
        assert.equal(delRes.summary.total, 1);
        assert.equal(delRes.summary.delivered, 1);
        assert.equal(delRes.deliveries[0].endpoint.name, "Orders");
        assert.equal(delRes.deliveries[0].latestAttempt.statusCode, 200);
    });
});
