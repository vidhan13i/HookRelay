const express = require("express");
const axios = require("axios");
const protect = require("../middleware/auth");

const router = express.Router();

const forwardRequest = (serviceUrl, servicePath) => {
    return async (req, res, next) => {
        try {
            const response = await axios({
                method: req.method,
                url: `${serviceUrl}${servicePath}${req.url}`,
                data: req.body,
                headers: {
                    "x-user-id": req.user.userId,
                    "content-type": req.headers["content-type"] || "application/json"
                },
                timeout: 10000
            });

            res.status(response.status).json(response.data);

        } catch (error) {
            if (error.response) {
                return res.status(error.response.status).json(
                    error.response.data
                );
            }

            const proxyError = new Error(
                "Downstream service unavailable"
            );

            proxyError.statusCode = 502;

            next(proxyError);
        }
    };
};

// Endpoint Service
router.use(
    "/endpoints",
    protect,
    forwardRequest(
        process.env.ENDPOINT_SERVICE_URL,
        "/api/endpoints"
    )
);

// Ingest Service
router.use(
    "/events",
    protect,
    forwardRequest(
        process.env.INGEST_SERVICE_URL,
        "/api/events"
    )
);

module.exports = router;