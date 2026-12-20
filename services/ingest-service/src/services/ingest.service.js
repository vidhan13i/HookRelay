
const mongoose = require("mongoose");

const Endpoint = require("../models/Endpoint");
const Event = require("../models/Event");
const DeliveryJob = require("../models/DeliveryJob");

const ingestEvent = async (userId, eventType, data) => {

    // 1. Validate user ID
    if (!mongoose.isValidObjectId(userId)) {
        const error = new Error("Invalid user ID");
        error.statusCode = 400;
        throw error;
    }

    // 2. Validate event type
    if (
        typeof eventType !== "string" ||
        !/^[a-zA-Z0-9_-]+(\.[a-zA-Z0-9_-]+)*$/.test(eventType)
    ) {
        const error = new Error("Invalid event type");
        error.statusCode = 400;
        throw error;
    }

    // 3. Validate event data
    if (
        data === undefined ||
        data === null ||
        typeof data !== "object" ||
        Array.isArray(data)
    ) {
        const error = new Error("Event data must be a JSON object");
        error.statusCode = 400;
        throw error;
    }

    // 4. Find active endpoints subscribed to this event
    const endpoints = await Endpoint.find({
        createdBy: userId,
        isActive: true,
        events: eventType
    }).select("_id");

    // 5. Save the incoming event
    const event = await Event.create({
        eventType,
        data,
        userId
    });

    // 6. Prepare delivery jobs
    const jobDocuments = endpoints.map((endpoint) => ({
        eventId: event._id,
        endpointId: endpoint._id,
        status: "pending",
        attempts: 0,
        maxAttempts: 5,
        nextRetryAt: new Date()
    }));

    // 7. Insert jobs into MongoDB
    let jobs = [];

    if (jobDocuments.length > 0) {
        jobs = await DeliveryJob.insertMany(jobDocuments);
    }

    // 8. Return ingestion result
    return {
        event,
        matchedEndpoints: endpoints.length,
        jobsCreated: jobs.length
    };
};

const getEvents = async (userId, limit = 50) => {
    if (!mongoose.isValidObjectId(userId)) {
        const error = new Error("Invalid user ID");
        error.statusCode = 400;
        throw error;
    }

    const safeLimit = Math.min(Math.max(Number(limit) || 50, 1), 100);

    const [events, count] = await Promise.all([
        Event.find({ userId })
            .sort({ createdAt: -1 })
            .limit(safeLimit)
            .lean(),
        Event.countDocuments({ userId })
    ]);

    return {
        count,
        events
    };
};

module.exports = {
    ingestEvent,
    getEvents
};
