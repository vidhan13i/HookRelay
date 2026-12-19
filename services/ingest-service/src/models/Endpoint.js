
const mongoose = require("mongoose");

const endpointSchema = new mongoose.Schema({
    name: String,

    url: String,

    secret: {
        type: String,
        select: false
    },

    events: [String],

    isActive: {
        type: Boolean,
        default: true
    },

    createdBy: {
        type: mongoose.Schema.Types.ObjectId,
        ref: "User"
    }
}, {
    collection: "endpoints"
});

module.exports = mongoose.model("Endpoint", endpointSchema);
