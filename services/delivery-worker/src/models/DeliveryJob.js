const mongoose = require("mongoose");
const createDeliveryJobModel = require("../../../shared/models/DeliveryJob");

module.exports = createDeliveryJobModel(mongoose);
