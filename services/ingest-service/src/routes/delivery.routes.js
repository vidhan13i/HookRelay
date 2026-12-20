const express = require("express");

const protect = require("../middleware/auth");
const asyncHandler = require("../utils/asyncHandler");
const deliveryController = require("../controllers/delivery.controller");

const router = express.Router();

router.use(protect);

router.get("/", asyncHandler(deliveryController.listDeliveries));

module.exports = router;
