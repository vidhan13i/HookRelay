
require("dotenv").config();

const connectDB = require("./config/db");

const {
    startWorker,
    stopWorker
} = require("./services/worker");

const start = async () => {
    try {
        await connectDB();

        startWorker();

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
