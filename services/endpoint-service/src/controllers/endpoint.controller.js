const endpointService = require("../services/endpoint.service");

const createEndpoint = async (req, res) => {
    const endpoint = await endpointService.createEndpoint(
        req.user.userId,
        req.body || {}
    );

    res.status(201).json({
        success: true,
        message: "Endpoint created successfully",
        endpoint
    });
};

const getEndpoints = async (req, res) => {
    const endpoints = await endpointService.getEndpoints(
        req.user.userId
    );

    res.status(200).json({
        success: true,
        count: endpoints.length,
        endpoints
    });
};

const getEndpointById = async (req, res) => {
    const endpoint = await endpointService.getEndpointById(
        req.user.userId,
        req.params.id
    );

    res.status(200).json({
        success: true,
        endpoint
    });
};

const updateEndpoint = async (req, res) => {
    const endpoint = await endpointService.updateEndpoint(
        req.user.userId,
        req.params.id,
        req.body || {}
    );

    res.status(200).json({
        success: true,
        message: "Endpoint updated successfully",
        endpoint
    });
};

const updateEndpointStatus = async (req, res) => {
    const endpoint = await endpointService.updateEndpointStatus(
        req.user.userId,
        req.params.id,
        req.body?.isActive
    );

    res.status(200).json({
        success: true,
        message: "Endpoint status updated successfully",
        endpoint
    });
};

const deleteEndpoint = async (req, res) => {
    await endpointService.deleteEndpoint(
        req.user.userId,
        req.params.id
    );

    res.status(200).json({
        success: true,
        message: "Endpoint deleted successfully"
    });
};

module.exports = {
    createEndpoint,
    getEndpoints,
    getEndpointById,
    updateEndpoint,
    updateEndpointStatus,
    deleteEndpoint
};