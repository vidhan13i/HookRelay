
const mongoose = require("mongoose");

const eventSchema = new mongoose.Schema({
    eventType: {
        type: String,
        required: true,
        trim: true
    },

    data: {
        type: mongoose.Schema.Types.Mixed,
        required: true
    },

    userId: {
        type: mongoose.Schema.Types.ObjectId,
        required: true,
        index: true
    }
}, {
    timestamps: true,
    collection: "events"
});

module.exports = mongoose.model("Event", eventSchema);
