
const { ingestEvent, getEvents: listEvents } = require("../services/ingest.service");

const createEvent = async (req, res) => {

    const { eventType, data } = req.body || {};

    // Validate request body
    if (
        typeof eventType !== "string" ||
        data === undefined
    ) {
        return res.status(400).json({
            success: false,
            message: "eventType and data are required"
        });
    }

    // Call ingestion service
    const result = await ingestEvent(
        req.user.userId,
        eventType,
        data
    );

    // Send response
    return res.status(201).json({
        success: true,
        message: "Event ingested successfully",

        event: {
            id: result.event._id,
            eventType: result.event.eventType,
            data: result.event.data,
            createdAt: result.event.createdAt
        },

        matchedEndpoints: result.matchedEndpoints,
        jobsCreated: result.jobsCreated
    });
};

const getEvents = async (req, res) => {
    const result = await listEvents(req.user.userId, req.query.limit);

    return res.status(200).json({
        success: true,
        count: result.count,
        events: result.events
    });
};

module.exports = {
    createEvent,
    getEvents
};
