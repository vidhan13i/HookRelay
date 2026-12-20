
const path = require("path");

require("dotenv").config({
    path: path.resolve(__dirname, "../.env")
});

const mongoose = require("mongoose");
const connectDB = require("./config/db");

const {
    startWorker,
    stopWorker
} = require("./services/worker");

const start = async () => {
    try {
        await connectDB();

        await startWorker();

        await mongoose.disconnect();
        console.log("Delivery Worker disconnected from MongoDB");

    } catch (error) {
        console.error(
            "Delivery Worker failed to start:",
            error.message
        );

        process.exit(1);
    }
};

process.on("SIGINT", () => {
    console.log("Shutdown signal received");
    stopWorker();
});

process.on("SIGTERM", () => {
    console.log("Termination signal received");
    stopWorker();
});

start();
