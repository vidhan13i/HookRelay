const assert = require("node:assert/strict");
const crypto = require("node:crypto");
const http = require("node:http");
const net = require("node:net");
const path = require("node:path");
const { spawn } = require("node:child_process");

const axios = require("../services/gateway-service/node_modules/axios");
const mongoose = require("../services/delivery-worker/node_modules/mongoose");

const ROOT_DIR = path.resolve(__dirname, "..");
const MONGO_URI =
    process.env.SMOKE_MONGO_URI || "mongodb://localhost:27017/hookrelay_smoke_test";
const JWT_SECRET = "smoke_test_jwt_secret_minimum_32_characters_long";

const getFreePort = () =>
    new Promise((resolve, reject) => {
        const srv = net.createServer();
        srv.unref();
        srv.on("error", reject);
        srv.listen(0, "127.0.0.1", () => {
            const { port } = srv.address();
            srv.close(() => resolve(port));
        });
    });

const waitForHttp = async (url, timeoutMs = 10000) => {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
        try {
            const res = await axios.get(url, { timeout: 1000, validateStatus: () => true });
            if (res.status < 500) return res;
        } catch {
            // Retry until service is listening
        }
        await new Promise((r) => setTimeout(r, 150));
    }
    throw new Error(`Timed out waiting for ${url}`);
};

const spawnService = (name, relDir, envOverrides) => {
    const cwd = path.join(ROOT_DIR, relDir);
    const child = spawn("node", ["src/index.js"], {
        cwd,
        env: {
            ...process.env,
            NODE_ENV: "test",
            MONGO_URI,
            JWT_SECRET,
            ...envOverrides
        },
        stdio: ["ignore", "pipe", "pipe"]
    });

    let logs = "";
    child.stdout.on("data", (d) => {
        logs += d.toString();
    });
    child.stderr.on("data", (d) => {
        logs += d.toString();
    });

    return {
        name,
        child,
        getLogs: () => logs
    };
};

const stopProcess = (proc) =>
    new Promise((resolve) => {
        if (!proc || proc.exitCode !== null) return resolve();
        const timer = setTimeout(() => {
            proc.kill("SIGKILL");
        }, 3000);
        proc.once("exit", () => {
            clearTimeout(timer);
            resolve();
        });
        proc.kill("SIGINT");
    });

const verifySignature = (rawBody, signatureHeader, secret) => {
    assert.ok(signatureHeader && signatureHeader.startsWith("sha256="), "Missing sha256 signature");
    const expected =
        "sha256=" +
        crypto.createHmac("sha256", secret).update(rawBody).digest("hex");
    return crypto.timingSafeEqual(
        Buffer.from(expected),
        Buffer.from(signatureHeader)
    );
};

async function runSmokeTest() {
    const processes = [];
    let receiverServer = null;

    try {
        await mongoose.connect(MONGO_URI);
        await mongoose.connection.dropDatabase();

        const receivedDeliveries = [];
        receiverServer = http.createServer((req, res) => {
            let rawBody = "";
            req.on("data", (chunk) => {
                rawBody += chunk.toString();
            });
            req.on("end", () => {
                if (req.url === "/webhook/fail") {
                    receivedDeliveries.push({
                        path: req.url,
                        headers: req.headers,
                        rawBody,
                        status: 500
                    });
                    res.writeHead(500, { "Content-Type": "application/json" });
                    res.end(JSON.stringify({ ok: false }));
                    return;
                }

                receivedDeliveries.push({
                    path: req.url,
                    headers: req.headers,
                    rawBody,
                    status: 200
                });
                res.writeHead(200, { "Content-Type": "application/json" });
                res.end(JSON.stringify({ ok: true }));
            });
        });

        await new Promise((resolve) => receiverServer.listen(0, "127.0.0.1", resolve));
        const receiverPort = receiverServer.address().port;

        const endpointPort = await getFreePort();
        const ingestPort = await getFreePort();
        const gatewayPort = await getFreePort();

        const endpointSvc = spawnService("endpoint-service", "services/endpoint-service", {
            PORT: String(endpointPort),
            ALLOW_PRIVATE_WEBHOOK_URLS: "true"
        });
        processes.push(endpointSvc);

        const ingestSvc = spawnService("ingest-service", "services/ingest-service", {
            PORT: String(ingestPort)
        });
        processes.push(ingestSvc);

        const gatewaySvc = spawnService("gateway-service", "services/gateway-service", {
            GATEWAY_PORT: String(gatewayPort),
            ENDPOINT_SERVICE_URL: `http://127.0.0.1:${endpointPort}`,
            INGEST_SERVICE_URL: `http://127.0.0.1:${ingestPort}`,
            CLIENT_URL: "http://localhost:5173"
        });
        processes.push(gatewaySvc);

        const workerSvc = spawnService("delivery-worker", "services/delivery-worker", {
            WORKER_ID: "smoke-worker",
            POLL_INTERVAL: "200",
            LOCK_TIMEOUT: "60000",
            REQUEST_TIMEOUT: "5000",
            ALLOW_PRIVATE_WEBHOOK_URLS: "true"
        });
        processes.push(workerSvc);

        await Promise.all([
            waitForHttp(`http://127.0.0.1:${endpointPort}/health`),
            waitForHttp(`http://127.0.0.1:${ingestPort}/health`),
            waitForHttp(`http://127.0.0.1:${gatewayPort}/`)
        ]);

        const gatewayBase = `http://127.0.0.1:${gatewayPort}/api`;

        // 1. Register & login via Gateway
        const regRes = await axios.post(`${gatewayBase}/auth/register`, {
            name: "Smoke Tester",
            email: "smoke@example.com",
            password: "smokepassword123"
        });
        assert.equal(regRes.status, 201);

        const loginRes = await axios.post(`${gatewayBase}/auth/login`, {
            email: "smoke@example.com",
            password: "smokepassword123"
        });
        assert.equal(loginRes.status, 200);
        const token = loginRes.data.token;
        assert.ok(token);

        const authHeaders = { Authorization: `Bearer ${token}` };

        const profileRes = await axios.get(`${gatewayBase}/auth/profile`, {
            headers: authHeaders
        });
        assert.equal(profileRes.status, 200);

        // 2. Create healthy + failing endpoints via Gateway -> Endpoint Service
        const okEpRes = await axios.post(
            `${gatewayBase}/endpoints`,
            {
                name: "Smoke OK Receiver",
                url: `http://127.0.0.1:${receiverPort}/webhook/ok`,
                events: ["order.created"]
            },
            { headers: authHeaders }
        );
        assert.equal(okEpRes.status, 201);
        const okSecret = okEpRes.data.endpoint.secret;
        assert.ok(okSecret);

        const failEpRes = await axios.post(
            `${gatewayBase}/endpoints`,
            {
                name: "Smoke Fail Receiver",
                url: `http://127.0.0.1:${receiverPort}/webhook/fail`,
                events: ["order.created"]
            },
            { headers: authHeaders }
        );
        assert.equal(failEpRes.status, 201);

        // 3. Ingest event via Gateway -> Ingest Service
        const eventRes = await axios.post(
            `${gatewayBase}/events`,
            {
                eventType: "order.created",
                data: { orderId: "ord_1001", amount: 49.99 }
            },
            { headers: authHeaders }
        );
        assert.equal(eventRes.status, 201);
        assert.equal(eventRes.data.matchedEndpoints, 2);
        assert.equal(eventRes.data.jobsCreated, 2);

        // 4. Wait for Delivery Worker to process both jobs
        const jobsCol = mongoose.connection.db.collection("deliveryjobs");
        const attemptsCol = mongoose.connection.db.collection("deliveryattempts");

        const deadline = Date.now() + 10000;
        let jobs = [];
        while (Date.now() < deadline) {
            jobs = await jobsCol.find({}).toArray();
            if (
                jobs.length === 2 &&
                jobs.every((j) => j.status === "delivered" || j.status === "retrying")
            ) {
                break;
            }
            await new Promise((r) => setTimeout(r, 150));
        }

        const okJob = jobs.find((j) => String(j.endpointId) === String(okEpRes.data.endpoint.id));
        const failJob = jobs.find((j) => String(j.endpointId) === String(failEpRes.data.endpoint.id));

        assert.ok(okJob, "Expected delivered job record");
        assert.equal(okJob.status, "delivered");
        assert.equal(okJob.attempts, 1);

        assert.ok(failJob, "Expected retrying job record");
        assert.equal(failJob.status, "retrying");
        assert.equal(failJob.attempts, 1);
        assert.ok(new Date(failJob.nextRetryAt).getTime() > Date.now());

        const okDelivery = receivedDeliveries.find((d) => d.path === "/webhook/ok");
        assert.ok(okDelivery, "Expected local receiver to receive healthy webhook");
        assert.equal(okDelivery.headers["x-hookrelay-event"], "order.created");
        assert.equal(okDelivery.headers["x-hookrelay-delivery"], String(okJob._id));
        assert.equal(
            verifySignature(
                okDelivery.rawBody,
                okDelivery.headers["x-hookrelay-signature"],
                okSecret
            ),
            true
        );

        const parsedPayload = JSON.parse(okDelivery.rawBody);
        assert.equal(parsedPayload.eventType, "order.created");
        assert.deepEqual(parsedPayload.data, { orderId: "ord_1001", amount: 49.99 });

        const attempts = await attemptsCol.find({}).toArray();
        assert.equal(attempts.length, 2);

        // 5. Verify Gateway read APIs (GET /api/events & GET /api/deliveries)
        const eventsListRes = await axios.get(`${gatewayBase}/events`, {
            headers: authHeaders
        });
        assert.equal(eventsListRes.status, 200);
        assert.equal(eventsListRes.data.count, 1);

        const deliveriesListRes = await axios.get(`${gatewayBase}/deliveries`, {
            headers: authHeaders
        });
        assert.equal(deliveriesListRes.status, 200);
        assert.equal(deliveriesListRes.data.summary.total, 2);
        assert.equal(deliveriesListRes.data.summary.delivered, 1);
        assert.equal(deliveriesListRes.data.summary.retrying, 1);

        console.log("END-TO-END SMOKE TEST PASSED:", {
            gatewayPort,
            endpointPort,
            ingestPort,
            receiverPort,
            deliveredJobId: String(okJob._id),
            retryingJobId: String(failJob._id),
            attemptsRecorded: attempts.length
        });
    } finally {
        for (const proc of processes) {
            await stopProcess(proc.child);
        }
        if (receiverServer) {
            await new Promise((resolve) => receiverServer.close(resolve));
        }
        if (mongoose.connection.readyState === 1) {
            await mongoose.connection.dropDatabase();
            await mongoose.disconnect();
        }
    }
}

runSmokeTest().catch((err) => {
    console.error("SMOKE TEST FAILED:", err);
    process.exit(1);
});
