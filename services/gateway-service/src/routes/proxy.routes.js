
const express = require("express");
const axios = require("axios");

const router = express.Router();

// Generic proxy function
const proxyRequest = (serviceUrl) => {
    return async (req, res) => {
        try {
            if (!serviceUrl) {
                return res.status(503).json({
                    success: false,
                    message: "Target service is not configured"
                });
            }

            // Remove the /api prefix before forwarding
            const downstreamPath = req.originalUrl;

            const response = await axios({
                method: req.method,
                url: `${serviceUrl}${downstreamPath}`,
                data: req.body,
                headers: {
                    Authorization: req.headers.authorization || "",
                    "Content-Type": req.headers["content-type"] || "application/json"
                },
                timeout: 10000,
                validateStatus: () => true
            });

            return res.status(response.status).send(response.data);

        } catch (error) {
            console.error("Gateway proxy error:", error.message);

            return res.status(502).json({
                success: false,
                message: "Downstream service unavailable"
            });
        }
    };
};

// Endpoint Service proxy
const endpointProxy = proxyRequest(
    process.env.ENDPOINT_SERVICE_URL
);

// Ingest Service proxy
const ingestProxy = proxyRequest(
    process.env.INGEST_SERVICE_URL
);

// Forward endpoint requests
router.use("/endpoints", endpointProxy);

// Forward event requests
router.use("/events", ingestProxy);

// Forward delivery history requests
router.use("/deliveries", ingestProxy);

module.exports = router;
