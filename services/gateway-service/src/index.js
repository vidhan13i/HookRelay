require("dotenv").config();

const express = require("express");
const cors = require("cors");
const helmet = require("helmet");
const morgan = require("morgan");
const rateLimit = require("express-rate-limit");

const connectDB = require("./config/db");

const authRoutes = require("./routes/auth.routes");
const proxyRoutes = require("./routes/proxy.routes");

const errorHandler = require("./middleware/errorHandler");

const app = express();

app.use(helmet());

app.use(cors({
    origin: process.env.CLIENT_URL || "http://localhost:5173"
}));

app.use(express.json({ limit: "1mb" }));

app.use(morgan("dev"));

app.use(rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: 100,
    standardHeaders: true,
    legacyHeaders: false
}));

app.get("/", (req, res) => {
    res.status(200).json({
        success: true,
        message: "HookRelay Gateway Service is running"
    });
});

app.use("/api/auth", authRoutes);

app.use("/api", proxyRoutes);

app.use((req, res) => {
    res.status(404).json({
        success: false,
        message: "Route not found"
    });
});

app.use(errorHandler);

const startServer = async () => {
    if (!process.env.JWT_SECRET || process.env.JWT_SECRET.length < 32) {
        throw new Error("JWT_SECRET must be at least 32 characters");
    }

    await connectDB();

    const PORT = process.env.GATEWAY_PORT || 4000;

    app.listen(PORT, () => {
        console.log(`Gateway Service running on port ${PORT}`);
    });
};

startServer().catch((error) => {
    console.error("Gateway startup failed:", error.message);
    process.exit(1);
});