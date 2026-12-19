const mongoose = require("mongoose");
const crypto = require("crypto");

const endpointSchema = new mongoose.Schema(
    {
        name: {
            type: String,
            required: [true, "Endpoint name is required"],
            trim: true,
            maxlength: 100
        },

        url: {
            type: String,
            required: [true, "Endpoint URL is required"],
            trim: true,
            maxlength: 2048
        },

        secret: {
            type: String,
            required: true,
            select: false
        },

        events: {
            type: [String],
            default: []
        },

        isActive: {
            type: Boolean,
            default: true
        },

        createdBy: {
            type: mongoose.Schema.Types.ObjectId,
            required: true,
            ref: "User",
            index: true
        }
    },
    {
        timestamps: true
    }
);

endpointSchema.index({ createdBy: 1, createdAt: -1 });

endpointSchema.pre("validate", function () {
    if (this.url) {
        try {
            const parsedUrl = new URL(this.url);

            if (!["http:", "https:"].includes(parsedUrl.protocol)) {
                this.invalidate("url", "Only HTTP and HTTPS URLs are allowed");
            }
        } catch {
            this.invalidate("url", "Enter a valid URL");
        }
    }
});

endpointSchema.pre("validate", function () {
    if (this.isNew && !this.secret) {
        this.secret = crypto.randomBytes(32).toString("hex");
    }
});

module.exports = mongoose.model("Endpoint", endpointSchema);