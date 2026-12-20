const mongoose = require("mongoose");

const Event = require("../models/Event");
const Endpoint = require("../models/Endpoint");
const DeliveryJob = require("../models/DeliveryJob");
const DeliveryAttempt = require("../models/DeliveryAttempt");

const ALLOWED_STATUSES = new Set([
    "pending",
    "processing",
    "delivered",
    "retrying",
    "dead"
]);

const getDeliveries = async (userId, { status, limit = 50 } = {}) => {
    if (!mongoose.isValidObjectId(userId)) {
        const error = new Error("Invalid user ID");
        error.statusCode = 400;
        throw error;
    }

    const events = await Event.find({ userId })
        .select("_id eventType createdAt")
        .lean();

    const summary = {
        total: 0,
        delivered: 0,
        retrying: 0,
        processing: 0,
        pending: 0,
        dead: 0
    };

    if (events.length === 0) {
        return { summary, deliveries: [] };
    }

    const eventIds = events.map((e) => e._id);
    const eventById = new Map(events.map((e) => [String(e._id), e]));

    const [statusCounts, jobs] = await Promise.all([
        DeliveryJob.aggregate([
            { $match: { eventId: { $in: eventIds } } },
            { $group: { _id: "$status", count: { $sum: 1 } } }
        ]),
        DeliveryJob.find({
            eventId: { $in: eventIds },
            ...(status && ALLOWED_STATUSES.has(status) ? { status } : {})
        })
            .sort({ updatedAt: -1 })
            .limit(Math.min(Math.max(Number(limit) || 50, 1), 100))
            .lean()
    ]);

    for (const row of statusCounts) {
        if (Object.prototype.hasOwnProperty.call(summary, row._id)) {
            summary[row._id] = row.count;
            summary.total += row.count;
        }
    }

    if (jobs.length === 0) {
        return { summary, deliveries: [] };
    }

    const endpointIds = [...new Set(jobs.map((j) => String(j.endpointId)))];
    const jobIds = jobs.map((j) => j._id);

    const [endpoints, attempts] = await Promise.all([
        Endpoint.find({ _id: { $in: endpointIds } })
            .select("_id name url isActive")
            .lean(),
        DeliveryAttempt.find({ deliveryJobId: { $in: jobIds } })
            .sort({ attemptNumber: -1 })
            .lean()
    ]);

    const endpointById = new Map(endpoints.map((ep) => [String(ep._id), ep]));
    const attemptsByJobId = new Map();

    for (const attempt of attempts) {
        const key = String(attempt.deliveryJobId);
        if (!attemptsByJobId.has(key)) {
            attemptsByJobId.set(key, []);
        }
        attemptsByJobId.get(key).push(attempt);
    }

    const deliveries = jobs.map((job) => {
        const event = eventById.get(String(job.eventId));
        const endpoint = endpointById.get(String(job.endpointId));
        const jobAttempts = attemptsByJobId.get(String(job._id)) || [];

        return {
            id: job._id,
            status: job.status,
            attempts: job.attempts,
            maxAttempts: job.maxAttempts,
            nextRetryAt: job.nextRetryAt,
            lastError: job.lastError,
            createdAt: job.createdAt,
            updatedAt: job.updatedAt,
            event: event
                ? {
                    id: event._id,
                    eventType: event.eventType,
                    createdAt: event.createdAt
                }
                : null,
            endpoint: endpoint
                ? {
                    id: endpoint._id,
                    name: endpoint.name,
                    url: endpoint.url,
                    isActive: endpoint.isActive
                }
                : null,
            latestAttempt: jobAttempts[0] || null,
            attemptHistory: jobAttempts
        };
    });

    return { summary, deliveries };
};

module.exports = {
    getDeliveries
};
