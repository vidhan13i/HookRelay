const express = require("express");

const endpointController = require("../controllers/endpoint.controller");
const protect = require("../middleware/auth");
const asyncHandler = require("../utils/asyncHandler");

const router = express.Router();

router.use(protect);

router.post("/", asyncHandler(endpointController.createEndpoint));

router.get("/", asyncHandler(endpointController.getEndpoints));

router.get("/:id", asyncHandler(endpointController.getEndpointById));

router.patch("/:id", asyncHandler(endpointController.updateEndpoint));

router.patch(
    "/:id/status",
    asyncHandler(endpointController.updateEndpointStatus)
);

router.delete("/:id", asyncHandler(endpointController.deleteEndpoint));

module.exports = router;