module.exports = (mongoose) => {
    if (mongoose.models.DeliveryAttempt) {
        return mongoose.models.DeliveryAttempt;
    }

    const deliveryAttemptSchema = new mongoose.Schema(
        {
            deliveryJobId: {
                type: mongoose.Schema.Types.ObjectId,
                ref: "DeliveryJob",
                required: true,
                index: true
            },
            endpointId: {
                type: mongoose.Schema.Types.ObjectId,
                ref: "Endpoint",
                required: true
            },
            attemptNumber: {
                type: Number,
                required: true
            },
            statusCode: {
                type: Number,
                default: null
            },
            responseTime: {
                type: Number,
                default: null
            },
            success: {
                type: Boolean,
                required: true
            },
            error: {
                type: String,
                default: null
            }
        },
        {
            timestamps: true,
            collection: "deliveryattempts"
        }
    );

    return mongoose.model("DeliveryAttempt", deliveryAttemptSchema);
};
