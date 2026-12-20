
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
let sleepTimer = null;
let wakeSleep = null;
let lastIdleKey = null;

const claimJob = async (workerId = WORKER_ID) => {
    const now = new Date();

    const expiredLock = new Date(
        now.getTime() - LOCK_TIMEOUT
    );

    return DeliveryJob.findOneAndUpdate(
        {
            // Respect each job's own maximum attempts (defaulting if omitted).
            $expr: {
                $lt: [
                    { $ifNull: ["$attempts", 0] },
                    { $ifNull: ["$maxAttempts", 5] }
                ]
            },

            $or: [
                {
                    status: { $in: ["pending", "retrying"] },
                    $or: [
                        { nextRetryAt: { $lte: now } },
                        { nextRetryAt: null },
                        { nextRetryAt: { $exists: false } }
                    ]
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
                lockedBy: workerId,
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

const logIdleDiagnostics = async () => {
    const [counts, nextScheduled] = await Promise.all([
        DeliveryJob.aggregate([
            {
                $match: {
                    status: { $in: ["pending", "retrying", "processing"] }
                }
            },
            {
                $group: {
                    _id: "$status",
                    count: { $sum: 1 }
                }
            }
        ]),
        DeliveryJob.findOne({
            status: { $in: ["pending", "retrying"] },
            nextRetryAt: { $ne: null }
        })
            .sort({ nextRetryAt: 1 })
            .select("status nextRetryAt attempts maxAttempts")
            .lean()
    ]);

    const byStatus = { pending: 0, retrying: 0, processing: 0 };
    for (const row of counts) {
        byStatus[row._id] = row.count;
    }

    const nextRetryIso = nextScheduled?.nextRetryAt
        ? new Date(nextScheduled.nextRetryAt).toISOString()
        : "none";

    const idleKey = `${byStatus.pending}:${byStatus.retrying}:${byStatus.processing}:${nextRetryIso}`;
    if (idleKey === lastIdleKey) {
        return;
    }
    lastIdleKey = idleKey;

    console.log(
        `[${WORKER_ID} pid=${process.pid}] Idle: no claimable jobs (pending=${byStatus.pending}, retrying=${byStatus.retrying}, processing=${byStatus.processing}, nextRetryAt=${nextRetryIso})`
    );
};

const sleep = (ms) => {
    if (stopping) {
        return Promise.resolve();
    }

    return new Promise((resolve) => {
        wakeSleep = () => {
            if (sleepTimer) {
                clearTimeout(sleepTimer);
                sleepTimer = null;
            }
            wakeSleep = null;
            resolve();
        };

        sleepTimer = setTimeout(() => {
            sleepTimer = null;
            wakeSleep = null;
            resolve();
        }, ms);
    });
};

const startWorker = async () => {
    console.log(
        `Delivery Worker started: ${WORKER_ID} (pid=${process.pid}, db=${DeliveryJob.db.name}, collection=${DeliveryJob.collection.name}, pollInterval=${POLL_INTERVAL}ms, lockTimeout=${LOCK_TIMEOUT}ms)`
    );

    while (!stopping) {
        try {
            const job = await claimJob();

            if (!job) {
                await logIdleDiagnostics();
                await sleep(POLL_INTERVAL);
                continue;
            }

            lastIdleKey = null;
            console.log(
                `[${WORKER_ID} pid=${process.pid}] Claimed job: ${job._id} (attempt=${job.attempts + 1}/${job.maxAttempts}, claimToken=${job.claimToken})`
            );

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
    if (wakeSleep) {
        wakeSleep();
    }
};

module.exports = {
    claimJob,
    startWorker,
    stopWorker
};
