module.exports = (mongoose) => {
    if (mongoose.models.DeliveryJob) {
        return mongoose.models.DeliveryJob;
    }

    const deliveryJobSchema = new mongoose.Schema(
        {
            eventId: {
                type: mongoose.Schema.Types.ObjectId,
                ref: "Event",
                required: true,
                index: true
            },
            endpointId: {
                type: mongoose.Schema.Types.ObjectId,
                ref: "Endpoint",
                required: true,
                index: true
            },
            status: {
                type: String,
                enum: ["pending", "processing", "delivered", "retrying", "dead"],
                default: "pending",
                index: true
            },
            attempts: {
                type: Number,
                default: 0
            },
            maxAttempts: {
                type: Number,
                default: 5
            },
            nextRetryAt: {
                type: Date,
                default: Date.now,
                index: true
            },
            lockedAt: {
                type: Date,
                default: null
            },
            lockedBy: {
                type: String,
                default: null
            },
            claimToken: {
                type: String,
                default: null
            },
            lastError: {
                type: String,
                default: null
            }
        },
        {
            timestamps: true,
            collection: "deliveryjobs"
        }
    );

    deliveryJobSchema.index({
        status: 1,
        nextRetryAt: 1
    });

    return mongoose.model("DeliveryJob", deliveryJobSchema);
};
