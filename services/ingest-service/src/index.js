
require("dotenv").config();

const express = require("express");
const cors = require("cors");
const helmet = require("helmet");
const morgan = require("morgan");

const connectDB = require("./config/db");

const eventRoutes = require("./routes/event.routes");
const deliveryRoutes = require("./routes/delivery.routes");

const errorHandler = require("./middleware/errorHandler");

const app = express();

// Security middleware
app.use(helmet());

// CORS
app.use(cors());

// Parse JSON requests
app.use(express.json({ limit: "1mb" }));

// HTTP request logging
app.use(morgan("dev"));

// Health check
app.get("/health", (req, res) => {
    res.status(200).json({
        success: true,
        service: "ingest-service",
        status: "healthy"
    });
});

// Event routes
app.use("/api/events", eventRoutes);

// Delivery history routes
app.use("/api/deliveries", deliveryRoutes);

// Not found handler
app.use((req, res) => {
    res.status(404).json({
        success: false,
        message: "Route not found"
    });
});

// Global error handler
app.use(errorHandler);

// Server port
const PORT = process.env.PORT || 4002;

// Start server
const startServer = async () => {
    try {
        if (!process.env.JWT_SECRET) {
            throw new Error("JWT_SECRET is not configured");
        }

        await connectDB();

        app.listen(PORT, () => {
            console.log(`Ingest Service running on port ${PORT}`);
        });

    } catch (error) {
        console.error("Failed to start Ingest Service:", error.message);
        process.exit(1);
    }
};

startServer();
