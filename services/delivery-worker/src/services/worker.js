
const { randomUUID } = require("crypto");

const DeliveryJob = require("../models/DeliveryJob");
const { processDelivery } = require("./delivery.service");

const WORKER_ID = process.env.WORKER_ID || "worker-1";

const POLL_INTERVAL = Number(
    process.env.POLL_INTERVAL || 3000
);

const LOCK_TIMEOUT = Number(
    process.env.LOCK_TIMEOUT || 60000
);

let stopping = false;

const claimJob = async () => {
    const now = new Date();

    const expiredLock = new Date(
        now.getTime() - LOCK_TIMEOUT
    );

    return DeliveryJob.findOneAndUpdate(
        {
            // Respect each job's own maximum attempts.
            $expr: {
                $lt: ["$attempts", "$maxAttempts"]
            },

            $or: [
                {
                    status: { $in: ["pending", "retrying"] },
                    nextRetryAt: { $lte: now }
                },
                {
                    status: "processing",
                    lockedAt: { $lte: expiredLock }
                }
            ]
        },
        {
            $set: {
                status: "processing",
                lockedAt: now,
                lockedBy: WORKER_ID,
                claimToken: randomUUID()
            }
        },
        {
            returnDocument: "after",
            sort: {
                nextRetryAt: 1,
                createdAt: 1
            }
        }
    );
};

const sleep = (ms) => {
    return new Promise((resolve) => setTimeout(resolve, ms));
};

const startWorker = async () => {
    console.log(`Delivery Worker started: ${WORKER_ID}`);

    while (!stopping) {
        try {
            const job = await claimJob();

            if (!job) {
                await sleep(POLL_INTERVAL);
                continue;
            }

            console.log(`Claimed job: ${job._id}`);

            await processDelivery(job);

        } catch (error) {
            console.error(
                "Worker processing error:",
                error.message
            );

            await sleep(POLL_INTERVAL);
        }
    }

    console.log("Delivery Worker stopped");
};

const stopWorker = () => {
    stopping = true;
};

module.exports = {
    startWorker,
    stopWorker
};
