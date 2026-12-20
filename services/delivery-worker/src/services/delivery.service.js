
const axios = require("axios");
const crypto = require("crypto");

const Event = require("../models/Event");
const Endpoint = require("../models/Endpoint");
const DeliveryAttempt = require("../models/DeliveryAttempt");
const DeliveryJob = require("../models/DeliveryJob");

const { getRetryDelay } = require("../utils/retry");
const {
    assertSafeWebhookUrl,
    createSafeAgents
} = require("../../../shared/security/ssrf");

const REQUEST_TIMEOUT = Number(
    process.env.REQUEST_TIMEOUT || 10000
);

const processDelivery = async (job) => {
    const startedAt = Date.now();

    let statusCode = null;
    let errorMessage = null;
    let success = false;
    let nonRetryable = false;

    const nextAttemptNumber = job.attempts + 1;

    // Verify that this worker still owns the job
    const ownsJob = await DeliveryJob.exists({
        _id: job._id,
        status: "processing",
        claimToken: job.claimToken
    });

    if (!ownsJob) {
        console.log(`Job ${job._id} is no longer owned by this worker`);
        return;
    }

    try {
        // 1. Fetch event
        const event = await Event.findById(job.eventId);

        // 2. Fetch endpoint and its secret
        const endpoint = await Endpoint.findById(
            job.endpointId
        ).select("+secret");

        if (!event) {
            throw new Error("Event not found");
        }

        if (!endpoint) {
            throw new Error("Endpoint not found");
        }

        if (!endpoint.isActive) {
            throw new Error("Endpoint is inactive");
        }

        if (!endpoint.secret) {
            throw new Error("Endpoint secret not found");
        }

        // 3. SSRF guard: validate destination URL & pin resolved IPs
        const { url: parsedUrl, addresses } = await assertSafeWebhookUrl(
            endpoint.url
        );

        const { httpAgent, httpsAgent } = createSafeAgents(
            parsedUrl.hostname,
            addresses
        );

        // 4. Prepare payload
        const payload = {
            id: String(event._id),
            eventType: event.eventType,
            data: event.data,
            createdAt: event.createdAt
        };

        const rawBody = JSON.stringify(payload);

        // 5. Generate HMAC SHA-256 signature
        const signature = crypto
            .createHmac("sha256", endpoint.secret)
            .update(rawBody)
            .digest("hex");

        // 6. Send webhook request (redirects disabled to prevent SSRF bypass)
        const response = await axios.post(
            endpoint.url,
            rawBody,
            {
                timeout: REQUEST_TIMEOUT,
                maxRedirects: 0,
                httpAgent,
                httpsAgent,

                headers: {
                    "Content-Type": "application/json",
                    "X-HookRelay-Event": event.eventType,
                    "X-HookRelay-Delivery": String(job._id),
                    "X-HookRelay-Signature": `sha256=${signature}`
                },

                validateStatus: () => true
            }
        );

        statusCode = response.status;

        success =
            statusCode >= 200 &&
            statusCode < 300;

        if (!success) {
            errorMessage = `Webhook returned HTTP ${statusCode}`;
        }

    } catch (error) {
        if (error.code === "SSRF_BLOCKED") {
            nonRetryable = true;
        }

        errorMessage = error.response
            ? `HTTP ${error.response.status}`
            : error.message;

        console.error(
            `Delivery failed for job ${job._id}:`,
            errorMessage
        );
    }

    const responseTime = Date.now() - startedAt;

    // 6. Record delivery attempt
    await DeliveryAttempt.create({
        deliveryJobId: job._id,
        endpointId: job.endpointId,
        attemptNumber: nextAttemptNumber,
        statusCode,
        responseTime,
        success,
        error: errorMessage
    });

    // Common ownership filter for every job update
    const ownershipFilter = {
        _id: job._id,
        status: "processing",
        claimToken: job.claimToken
    };

    // 7. Successful delivery
    if (success) {
        const result = await DeliveryJob.updateOne(
            ownershipFilter,
            {
                $set: {
                    status: "delivered",
                    attempts: nextAttemptNumber,
                    lockedAt: null,
                    lockedBy: null,
                    claimToken: null,
                    lastError: null
                }
            }
        );

        if (result.modifiedCount === 1) {
            console.log(`Job ${job._id} delivered successfully`);
        } else {
            console.log(`Job ${job._id} ownership changed before update`);
        }

        return;
    }

    // 8. Maximum attempts reached or non-retryable policy block
    if (nonRetryable || nextAttemptNumber >= job.maxAttempts) {
        const result = await DeliveryJob.updateOne(
            ownershipFilter,
            {
                $set: {
                    status: "dead",
                    attempts: nextAttemptNumber,
                    lockedAt: null,
                    lockedBy: null,
                    claimToken: null,
                    lastError: errorMessage
                }
            }
        );

        if (result.modifiedCount === 1) {
            console.log(`Job ${job._id} moved to dead-letter state`);
        } else {
            console.log(`Job ${job._id} ownership changed before update`);
        }

        return;
    }

    // 9. Schedule retry
    const delay = getRetryDelay(nextAttemptNumber);

    const result = await DeliveryJob.updateOne(
        ownershipFilter,
        {
            $set: {
                status: "retrying",
                attempts: nextAttemptNumber,
                nextRetryAt: new Date(Date.now() + delay),
                lockedAt: null,
                lockedBy: null,
                claimToken: null,
                lastError: errorMessage
            }
        }
    );

    if (result.modifiedCount === 1) {
        console.log(
            `Job ${job._id} failed. Retry scheduled in ${delay / 1000} seconds`
        );
    } else {
        console.log(`Job ${job._id} ownership changed before update`);
    }
};

module.exports = {
    processDelivery
};
