const mongoose = require("mongoose");
const createDeliveryAttemptModel = require("../../../shared/models/DeliveryAttempt");

module.exports = createDeliveryAttemptModel(mongoose);
