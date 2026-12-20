const mongoose = require("mongoose");
const createEventModel = require("../../../shared/models/Event");

module.exports = createEventModel(mongoose);
