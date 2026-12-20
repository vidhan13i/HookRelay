const mongoose = require("mongoose");
const Endpoint = require("../models/Endpoint");
const { assertSafeWebhookUrl } = require("../../../shared/security/ssrf");

const createEndpoint = async (userId, data) => {
    const { name, url, events = [] } = data;

    if (
        typeof name !== "string" ||
        !name.trim() ||
        typeof url !== "string" ||
        !url.trim()
    ) {
        throw Object.assign(
            new Error("Name and URL are required"),
            { statusCode: 400 }
        );
    }

    if (!Array.isArray(events) ||
        !events.every(event =>
            typeof event === "string" && event.trim()
        )) {
        throw Object.assign(
            new Error("Events must be an array of non-empty strings"),
            { statusCode: 400 }
        );
    }

    await assertSafeWebhookUrl(url);

    const endpoint = await Endpoint.create({
        name: name.trim(),
        url: url.trim(),
        events: [...new Set(events.map(event => event.trim()))],
        createdBy: userId
    });

    return {
        id: endpoint._id,
        name: endpoint.name,
        url: endpoint.url,
        events: endpoint.events,
        isActive: endpoint.isActive,
        secret: endpoint.secret,
        createdAt: endpoint.createdAt
    };
};

const getEndpoints = async (userId) => {
    return Endpoint.find({ createdBy: userId })
        .select("-secret")
        .sort({ createdAt: -1 });
};

const getEndpointById = async (userId, endpointId) => {
    if (!mongoose.isValidObjectId(endpointId)) {
        throw Object.assign(
            new Error("Invalid endpoint ID"),
            { statusCode: 400 }
        );
    }

    const endpoint = await Endpoint.findOne({
        _id: endpointId,
        createdBy: userId
    }).select("-secret");

    if (!endpoint) {
        throw Object.assign(
            new Error("Endpoint not found"),
            { statusCode: 404 }
        );
    }

    return endpoint;
};

const updateEndpoint = async (userId, endpointId, data) => {
    if (!mongoose.isValidObjectId(endpointId)) {
        throw Object.assign(
            new Error("Invalid endpoint ID"),
            { statusCode: 400 }
        );
    }

    const allowedFields = ["name", "url", "events"];
    const updates = {};

    for (const field of allowedFields) {
        if (Object.prototype.hasOwnProperty.call(data, field)) {
            updates[field] = data[field];
        }
    }

    if (Object.keys(updates).length === 0) {
        throw Object.assign(
            new Error("No valid fields provided for update"),
            { statusCode: 400 }
        );
    }

    if (
        Object.prototype.hasOwnProperty.call(updates, "name") &&
        (typeof updates.name !== "string" || !updates.name.trim())
    ) {
        throw Object.assign(
            new Error("Endpoint name must be a non-empty string"),
            { statusCode: 400 }
        );
    }

    if (updates.name) {
        updates.name = updates.name.trim();
    }

    if (updates.url !== undefined) {
        if (typeof updates.url !== "string" || !updates.url.trim()) {
            throw Object.assign(
                new Error("A valid endpoint URL is required"),
                { statusCode: 400 }
            );
        }

        updates.url = updates.url.trim();
        await assertSafeWebhookUrl(updates.url);
    }

    if (updates.events !== undefined) {
        if (
            !Array.isArray(updates.events) ||
            !updates.events.every(
                event => typeof event === "string" && event.trim()
            )
        ) {
            throw Object.assign(
                new Error("Events must be an array of non-empty strings"),
                { statusCode: 400 }
            );
        }

        updates.events = [
            ...new Set(updates.events.map(event => event.trim()))
        ];
    }

    const endpoint = await Endpoint.findOneAndUpdate(
        { _id: endpointId, createdBy: userId },
        { $set: updates },
        {
            new: true,
            runValidators: true
        }
    ).select("-secret");

    if (!endpoint) {
        throw Object.assign(
            new Error("Endpoint not found"),
            { statusCode: 404 }
        );
    }

    return endpoint;
};

const updateEndpointStatus = async (userId, endpointId, isActive) => {
    if (!mongoose.isValidObjectId(endpointId)) {
        throw Object.assign(
            new Error("Invalid endpoint ID"),
            { statusCode: 400 }
        );
    }

    if (typeof isActive !== "boolean") {
        throw Object.assign(
            new Error("isActive must be a boolean"),
            { statusCode: 400 }
        );
    }

    const endpoint = await Endpoint.findOneAndUpdate(
        { _id: endpointId, createdBy: userId },
        { $set: { isActive } },
        { new: true }
    ).select("-secret");

    if (!endpoint) {
        throw Object.assign(
            new Error("Endpoint not found"),
            { statusCode: 404 }
        );
    }

    return endpoint;
};

const deleteEndpoint = async (userId, endpointId) => {
    if (!mongoose.isValidObjectId(endpointId)) {
        throw Object.assign(
            new Error("Invalid endpoint ID"),
            { statusCode: 400 }
        );
    }

    const endpoint = await Endpoint.findOneAndDelete({
        _id: endpointId,
        createdBy: userId
    });

    if (!endpoint) {
        throw Object.assign(
            new Error("Endpoint not found"),
            { statusCode: 404 }
        );
    }

    return true;
};

module.exports = {
    createEndpoint,
    getEndpoints,
    getEndpointById,
    updateEndpoint,
    updateEndpointStatus,
    deleteEndpoint
};