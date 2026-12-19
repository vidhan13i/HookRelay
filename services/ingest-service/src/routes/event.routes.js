
const express = require("express");

const protect = require("../middleware/auth");

const asyncHandler = require("../utils/asyncHandler");

const eventController = require("../controllers/event.controller");

const router = express.Router();

// All event routes require authentication
router.use(protect);

// Create and ingest an event
router.post(
    "/",
    asyncHandler(eventController.createEvent)
);

module.exports = router;
