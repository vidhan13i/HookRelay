require("dotenv").config();

const express = require("express");
const cors = require("cors");
const helmet = require("helmet");
const morgan = require("morgan");

const connectDB = require("./config/db");
const endpointRoutes = require("./routes/endpoint.routes");
const errorHandler = require("./middleware/errorHandler");

const app = express();

app.use(helmet());
app.use(cors());
app.use(express.json({ limit: "1mb" }));
app.use(morgan("dev"));

app.get("/health", (req, res) => {
    res.status(200).json({
        success: true,
        service: "endpoint-service",
        message: "Endpoint Service is healthy"
    });
});

app.use("/api/endpoints", endpointRoutes);

app.use((req, res) => {
    res.status(404).json({
        success: false,
        message: "Route not found"
    });
});

app.use(errorHandler);

const startServer = async () => {
    try {
        if (!process.env.JWT_SECRET) {
            throw new Error("JWT_SECRET is not configured");
        }

        await connectDB();

        const PORT = process.env.PORT || 4001;

        const server = app.listen(PORT, () => {
            console.log(`Endpoint Service running on port ${PORT}`);
        });

        server.on("error", (error) => {
            console.error("Endpoint Service listen error:", error);
            process.exitCode = 1;
        });
    } catch (error) {
        console.error("Endpoint Service startup failed:", error);
        process.exitCode = 1;
    }
};

startServer();