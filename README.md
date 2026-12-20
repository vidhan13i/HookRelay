# HookRelay

**Reliable, self-hosted webhook delivery infrastructure with atomic job claiming, HMAC-SHA256 payload signing, exponential backoff retries, and dead-letter handling.**

<p align="left">
  <img src="https://img.shields.io/badge/Node.js-339933?style=for-the-badge&logo=nodedotjs&logoColor=white" alt="Node.js" />
  <img src="https://img.shields.io/badge/Express_5-000000?style=for-the-badge&logo=express&logoColor=white" alt="Express 5" />
  <img src="https://img.shields.io/badge/MongoDB_7-47A248?style=for-the-badge&logo=mongodb&logoColor=white" alt="MongoDB" />
  <img src="https://img.shields.io/badge/Mongoose_9-880000?style=for-the-badge&logo=mongoose&logoColor=white" alt="Mongoose" />
  <img src="https://img.shields.io/badge/React_19-61DAFB?style=for-the-badge&logo=react&logoColor=black" alt="React" />
  <img src="https://img.shields.io/badge/Vite-646CFF?style=for-the-badge&logo=vite&logoColor=white" alt="Vite" />
  <img src="https://img.shields.io/badge/Tailwind_CSS_4-06B6D4?style=for-the-badge&logo=tailwindcss&logoColor=white" alt="Tailwind CSS" />
  <img src="https://img.shields.io/badge/JWT-000000?style=for-the-badge&logo=jsonwebtokens&logoColor=white" alt="JWT" />
  <img src="https://img.shields.io/badge/Docker-2496ED?style=for-the-badge&logo=docker&logoColor=white" alt="Docker" />
  <img src="https://img.shields.io/badge/Axios-5A29E4?style=for-the-badge&logo=axios&logoColor=white" alt="Axios" />
</p>

---

## Why I Built HookRelay

Sending webhooks looks simple until you ship it to production. If your API fires `POST` requests inline while handling a user action, a slow or offline customer server stalls your own request pipeline. If a network blip happens, the event is gone forever. And if you spin up multiple background workers without proper locking, customers get hit with duplicate deliveries—or have no way to verify that a payload actually came from you.

I built **HookRelay** to solve those problems cleanly without overcomplicating the infrastructure:

- **Decouple ingestion from delivery:** Accepting an event immediately records it and fans out background delivery jobs, returning fast to the caller.
- **No extra queue broker required:** Instead of introducing Redis or RabbitMQ from day one, HookRelay uses **MongoDB atomic `findOneAndUpdate`** with claim tokens and lock timeouts so multiple workers can safely run side by side.
- **Verifiable & resilient out of the box:** Every endpoint gets a unique signing secret for `HMAC-SHA256` signatures, failed deliveries back off exponentially (`1m → 5m → 30m → 2h`), and permanently failing jobs move to a `dead` state instead of clogging the queue.
- **Clean service boundaries:** Auth/routing, endpoint management, event ingestion, background delivery, and the dashboard are separated into focused services that are easy to reason about and scale independently.

---

## System Architecture

HookRelay is split into four Node.js backend services, a React + Vite dashboard, and a shared MongoDB instance:

```mermaid
flowchart LR
    User["Developer / Client App"] -->|"HTTPS / UI"| Client["React Dashboard<br/>(Vite :5173)"]
    Client -->|"REST + JWT"| Gateway["Gateway Service<br/>(:4000)<br/>Auth, Rate Limit, Proxy"]

    Gateway -->|"/api/auth/*"| Mongo[("MongoDB 7<br/>(:27017 / hookrelay)")]
    Gateway -->|"/api/endpoints/*"| EndpointSvc["Endpoint Service<br/>(:4001)<br/>CRUD & Secrets"]
    Gateway -->|"/api/events/*"| IngestSvc["Ingest Service<br/>(:4002)<br/>Validation & Fan-out"]

    EndpointSvc -->|"endpoints"| Mongo
    IngestSvc -->|"events + deliveryjobs"| Mongo

    Mongo <-->|"Atomic findOneAndUpdate<br/>+ DeliveryAttempt logs"| Worker1["Delivery Worker #1"]
    Mongo <-->|"Atomic findOneAndUpdate<br/>+ DeliveryAttempt logs"| Worker2["Delivery Worker #N"]

    Worker1 -->|"POST + X-HookRelay-Signature"| TargetA["Customer Webhook A"]
    Worker2 -->|"POST + X-HookRelay-Signature"| TargetB["Customer Webhook B"]
```

### Services at a Glance

| Service | Port | Responsibility |
| --- | --- | --- |
| **React Client** | `5173` | Auth screens, endpoint management, event testing, and workspace overview |
| **Gateway Service** | `4000` | User registration/login (JWT + `bcryptjs`), Helmet, CORS, rate limiting, and reverse proxy |
| **Endpoint Service** | `4001` | Register, update, toggle (`isActive`), and delete webhook destinations with auto-generated secrets |
| **Ingest Service** | `4002` | Validates incoming `eventType` & JSON payload, saves the event, and fans out `pending` `DeliveryJob` docs |
| **Delivery Worker** | — | Polls MongoDB, claims jobs atomically, signs payloads with `HMAC-SHA256`, delivers, and manages retries/DLQ |

---

## How Webhook Delivery Works

### 1. Ingestion to Delivery & Retry Lifecycle

```mermaid
flowchart TD
    A["POST /api/events<br/>(eventType + JSON data)"] --> B{"Valid user, eventType<br/>& JSON object?"}
    B -- "No" --> C["Return 400 Bad Request"]
    B -- "Yes" --> D["Save Event & find active<br/>subscribed Endpoints"]
    D --> E["Insert DeliveryJob docs<br/>(status: pending, attempts: 0)"]

    E --> F["Worker polls MongoDB<br/>via atomic findOneAndUpdate"]
    F --> G{"Job claimed?"}
    G -- "No" --> H["Log idle summary on state change<br/>& sleep POLL_INTERVAL"] --> F
    G -- "Yes" --> I["Lock job: status = processing,<br/>lockedAt = now, claimToken = UUID"]

    I --> J["Fetch Event + Endpoint (+secret)<br/>& verify job ownership"]
    J --> K["Compute HMAC-SHA256 signature<br/>over raw JSON payload"]
    K --> L["POST to endpoint.url<br/>(timeout: REQUEST_TIMEOUT)"]
    L --> M["Save DeliveryAttempt audit record<br/>(statusCode, responseTime, error)"]

    M --> N{"HTTP 2xx?"}
    N -- "Yes" --> O["Update job (matching claimToken)<br/>status = delivered"]
    N -- "No" --> P{"attemptNumber >= maxAttempts (5)?"}
    P -- "Yes" --> Q["Move to Dead-Letter state<br/>status = dead"]
    P -- "No" --> R["Compute backoff delay<br/>(1m -> 5m -> 30m -> 2h)"]
    R --> S["Update job (matching claimToken)<br/>status = retrying, nextRetryAt"]
```

### 2. Atomic Job Claiming & Lock Fencing

When multiple worker instances run concurrently, two protections prevent duplicate deliveries and stale overwrites:

```mermaid
sequenceDiagram
    participant DB as MongoDB (deliveryjobs)
    participant W1 as Worker 1
    participant W2 as Worker 2

    Note over DB: Job J1: status=pending, attempts=0, nextRetryAt <= now
    par Concurrent Poll
        W1->>DB: findOneAndUpdate(filter, $set: {status: processing, claimToken: T1})
        W2->>DB: findOneAndUpdate(filter, $set: {status: processing, claimToken: T2})
    end
    DB-->>W1: Returns J1 (status=processing, claimToken=T1)
    DB-->>W2: Returns null (J1 no longer matches filter)

    W1->>W1: Delivers webhook & records DeliveryAttempt
    W1->>DB: updateOne({_id: J1, status: processing, claimToken: T1}, {$set: {status: delivered}})
    Note over DB: If W1 stalled past LOCK_TIMEOUT and W2 reclaimed J1 with T2,<br/>W1's late update matches 0 docs and cannot overwrite W2's state.
```

---

## Tech Stack

<p>
  <img src="https://img.shields.io/badge/Runtime-Node.js-339933?style=flat-square&logo=nodedotjs&logoColor=white" alt="Node.js" />
  <img src="https://img.shields.io/badge/API-Express%205-000000?style=flat-square&logo=express&logoColor=white" alt="Express" />
  <img src="https://img.shields.io/badge/Database-MongoDB%207-47A248?style=flat-square&logo=mongodb&logoColor=white" alt="MongoDB" />
  <img src="https://img.shields.io/badge/ODM-Mongoose%209-880000?style=flat-square&logo=mongoose&logoColor=white" alt="Mongoose" />
  <img src="https://img.shields.io/badge/Frontend-React%2019%20%2B%20Vite%208-61DAFB?style=flat-square&logo=react&logoColor=black" alt="React" />
  <img src="https://img.shields.io/badge/Styling-Tailwind%20CSS%204-06B6D4?style=flat-square&logo=tailwindcss&logoColor=white" alt="Tailwind CSS" />
  <img src="https://img.shields.io/badge/Icons-Lucide%20React-F56565?style=flat-square" alt="Lucide React" />
  <img src="https://img.shields.io/badge/Security-Helmet%20%7C%20JWT%20%7C%20HMAC--SHA256-4A5568?style=flat-square&logo=jsonwebtokens&logoColor=white" alt="Security" />
  <img src="https://img.shields.io/badge/HTTP-Axios-5A29E4?style=flat-square&logo=axios&logoColor=white" alt="Axios" />
  <img src="https://img.shields.io/badge/Container-Docker%20Compose-2496ED?style=flat-square&logo=docker&logoColor=white" alt="Docker" />
</p>

---

## Live Dashboard Walkthrough

The screenshots below walk through an end-to-end webhook lifecycle inside the HookRelay dashboard—from registering a destination to observing a verified `HTTP 200` delivery.

### 1. Registering a Webhook Destination

A user opens the **Create endpoint** modal to register `Orders Webhook` targeting `http://localhost:9000/webhook` and subscribes it to `order.created` and `payment.succeeded`. The **Endpoint Service** validates the URL (including SSRF checks) and generates a unique 32-byte `HMAC-SHA256` signing secret.

![Create Endpoint Modal](demo-1-create-endpoint.jpg)

### 2. Active Endpoint & Event Subscriptions

Once created, `Orders Webhook` appears in the **Endpoints** table marked `Active`, displaying its subscribed event tags (`order.created`, `payment.succeeded`) alongside quick status toggle and delete controls.

![Registered Endpoints Table](demo-2-endpoints-list.jpg)

### 3. Publishing an Event

From **Send Event**, an `order.created` event with a JSON order payload (`ord_1042`) is published. The **Gateway Service** authenticates the JWT and proxies the payload to the **Ingest Service**, which validates the JSON object, persists the `Event`, matches active subscribers, and inserts a `pending` `DeliveryJob` into MongoDB.

![Send Event Form](demo-3-send-event.jpg)

### 4. Atomic Delivery & Live Observability

The **Delivery Worker** atomically claims the pending job (`findOneAndUpdate` with a unique `claimToken`), signs the raw JSON body with `HMAC-SHA256`, delivers the `POST` request, and records a `DeliveryAttempt`. In the **Deliveries** view, the job transitions to **Delivered** (`1 / 5` attempts) with `HTTP 200` in `91 ms`.

![Deliveries Observability View](demo-4-deliveries.jpg)

---

## Verifying Webhook Signatures & Deduplicating Deliveries

Every outbound webhook request includes these headers:

- `Content-Type: application/json`
- `X-HookRelay-Event`: Event name (for example, `user.created`)
- `X-HookRelay-Delivery`: Unique `DeliveryJob` ID (**stable across retries**)
- `X-HookRelay-Signature`: `sha256=<hex_digest>` computed over the exact raw JSON body using the endpoint's 32-byte hex signing `secret`

> **At-least-once delivery & deduplication:** HookRelay guarantees **at-least-once** delivery. If your server processes a webhook but times out before returning `2xx`, or a worker lock expires mid-flight, the job will be retried. Receivers should treat `X-HookRelay-Delivery` as an idempotency key and deduplicate processed deliveries against it (since its value stays identical on every retry).

Example verification + deduplication handler in Express:

```js
const crypto = require("crypto");

const processedDeliveries = new Set(); // Use Redis or your database in production

function verifyHookRelaySignature(rawBody, signatureHeader, secret) {
  if (!signatureHeader || !signatureHeader.startsWith("sha256=")) {
    return false;
  }

  const expected =
    "sha256=" +
    crypto.createHmac("sha256", secret).update(rawBody).digest("hex");

  const expectedBuf = Buffer.from(expected);
  const actualBuf = Buffer.from(signatureHeader);

  if (expectedBuf.length !== actualBuf.length) {
    return false;
  }

  return crypto.timingSafeEqual(expectedBuf, actualBuf);
}

// Inside your raw-body webhook route:
// const deliveryId = req.get("X-HookRelay-Delivery");
// if (processedDeliveries.has(deliveryId)) return res.status(200).send("Already processed");
// processedDeliveries.add(deliveryId);
```

---

## Project Structure

```text
hookrelay/
├── .env.example                        # Root reference of environment variables across services
├── docker-compose.yml                  # MongoDB 7 container only (local dev database)
├── client/                             # React 19 + Vite + Tailwind CSS dashboard (:5173)
│   └── src/
│       ├── App.jsx                     # Auth, Overview, Endpoints, Send Event, Deliveries, Settings
│       └── services/api.js             # Axios client with JWT bearer interceptor
└── services/
    ├── shared/                         # Canonical Mongoose model factories & SSRF guard
    │   ├── models/
    │   │   ├── Endpoint.js
    │   │   ├── Event.js
    │   │   └── DeliveryJob.js
    │   └── security/
    │       └── ssrf.js                 # IP/DNS SSRF guard, IP pinning, redirect block
    ├── gateway-service/                # Auth + rate-limited API Gateway (:4000)
    ├── endpoint-service/               # Endpoint CRUD, URL validation, secret generation (:4001)
    ├── ingest-service/                 # Event validation & DeliveryJob fan-out (:4002)
    └── delivery-worker/                # Atomic job claiming, HMAC signing, backoff retries & DLQ
        └── src/
            ├── config/db.js            # MongoDB connection
            ├── models/                 # Re-exports shared models + DeliveryAttempt
            ├── services/
            │   ├── worker.js           # Polling loop, atomic claimJob, idle diagnostics, graceful stop
            │   └── delivery.service.js # Signing, HTTP delivery, ownership checks, retry/dead transitions
            └── utils/retry.js          # Exponential backoff schedule (1m, 5m, 30m, 2h)
```

---

## API Endpoints (via Gateway `:4000`)

| Method | Path | Auth | Description |
| --- | --- | --- | --- |
| `GET` | `/` | Public | Gateway health/status check |
| `POST` | `/api/auth/register` | Public | Register a new user account |
| `POST` | `/api/auth/login` | Public | Authenticate and receive a JWT |
| `GET` | `/api/auth/profile` | JWT | Verify token and return current user |
| `POST` | `/api/endpoints` | JWT | Create a webhook endpoint (returns signing `secret` once) |
| `GET` | `/api/endpoints` | JWT | List user endpoints (`secret` excluded) |
| `GET` | `/api/endpoints/:id` | JWT | Fetch a single endpoint |
| `PATCH` | `/api/endpoints/:id` | JWT | Update `name`, `url`, or `events` |
| `PATCH` | `/api/endpoints/:id/status` | JWT | Enable or disable an endpoint (`isActive`) |
| `DELETE` | `/api/endpoints/:id` | JWT | Delete an endpoint |
| `POST` | `/api/events` | JWT | Ingest an event (`eventType`, `data`) and create delivery jobs |
| `GET` | `/api/events` | JWT | List recent ingested events and total event count |
| `GET` | `/api/deliveries` | JWT | List delivery jobs, status summary, retry schedules, and attempt history |

---

## Getting Started

### Prerequisites

- **Node.js** `>= 20` and **npm**
- **Docker** & **Docker Compose** (for MongoDB 7)

### 1. Start MongoDB (Docker)

`docker-compose.yml` is **MongoDB-only** for local development—the Node.js services and React client run locally via `npm run dev` (individual service `Dockerfile`s are not wired into Compose).

If you build a service image directly, pass `services/` as the Docker build context so `services/shared/` is included:

```sh
docker build -f services/gateway-service/Dockerfile services
docker build -f services/endpoint-service/Dockerfile services
docker build -f services/ingest-service/Dockerfile services
docker build -f services/delivery-worker/Dockerfile services
```

```sh
docker compose up -d
```

> **Local dev security note:** `docker-compose.yml` exposes MongoDB on port `27017` **without authentication** for local development convenience. Never expose an unauthenticated MongoDB instance on a public network or in production—enable SCRAM authentication and bind to private networking before deploying.

### 2. Configure Environment Variables

See [`.env.example`](.env.example) at the repo root for the full reference, and create a `.env` file in each service folder:

**`services/gateway-service/.env`**
```env
NODE_ENV=development
GATEWAY_PORT=4000
MONGO_URI=mongodb://localhost:27017/hookrelay
JWT_SECRET=replace-with-a-long-random-secret-at-least-32-chars
ENDPOINT_SERVICE_URL=http://localhost:4001
INGEST_SERVICE_URL=http://localhost:4002
CLIENT_URL=http://localhost:5173
```

**`services/endpoint-service/.env`**
```env
PORT=4001
MONGO_URI=mongodb://localhost:27017/hookrelay
JWT_SECRET=replace-with-a-long-random-secret-at-least-32-chars
NODE_ENV=development
```

**`services/ingest-service/.env`**
```env
PORT=4002
MONGO_URI=mongodb://localhost:27017/hookrelay
JWT_SECRET=replace-with-a-long-random-secret-at-least-32-chars
NODE_ENV=development
```

**`services/delivery-worker/.env`** (see [`services/delivery-worker/.env.example`](services/delivery-worker/.env.example))
```env
MONGO_URI=mongodb://localhost:27017/hookrelay
WORKER_ID=worker-1
POLL_INTERVAL=3000
LOCK_TIMEOUT=60000
REQUEST_TIMEOUT=10000
```

> Make sure `JWT_SECRET` is identical across `gateway-service`, `endpoint-service`, and `ingest-service`.

### 3. Install Dependencies & Run Services

Open a terminal for each service (or run them in separate panes):

```sh
# 1. Endpoint Service
cd services/endpoint-service && npm install && npm run dev

# 2. Ingest Service
cd services/ingest-service && npm install && npm run dev

# 3. Gateway Service
cd services/gateway-service && npm install && npm run dev

# 4. Delivery Worker
cd services/delivery-worker && npm install && npm run dev

# 5. React Dashboard
cd client && npm install && npm run dev
```

Once running, open `http://localhost:5173`, create an account, register a webhook endpoint (save the generated signing secret), and send a test event from the **Send Event** tab.

---

## SSRF Protection

HookRelay blocks Server-Side Request Forgery (SSRF) at both **endpoint registration/update** (`endpoint-service`) and **outbound delivery time** (`delivery-worker`):

- Enforces `http://` and `https://` URLs with no embedded credentials.
- Blocks `localhost`, `.local`, `.internal`, loopback (`127.0.0.0/8`, `::1`), RFC1918 private ranges (`10/8`, `172.16/12`, `192.168/16`), CGNAT (`100.64/10`), link-local/cloud metadata (`169.254/16`, `fe80::/10`), IPv4-mapped IPv6 (`::ffff:...`), and multicast/reserved CIDRs.
- Resolves DNS before connecting and pins the TCP `lookup` to the verified IP(s) with `maxRedirects: 0` to prevent DNS rebinding and open-redirect pivots.
- For local smoke tests against a `127.0.0.1` receiver, set `ALLOW_PRIVATE_WEBHOOK_URLS=true` explicitly (defaults to `false`).

---

## Testing

### Unit Tests (per service)

```sh
npm --prefix services/endpoint-service test
npm --prefix services/ingest-service test
npm --prefix services/delivery-worker test
npm --prefix services/gateway-service test
```

### End-to-End Smoke Test

Requires MongoDB running on `localhost:27017` (`docker compose up -d`). Spawns all 4 services against an isolated `hookrelay_smoke_test` database and a local HTTP receiver, exercises auth → endpoint creation → event ingestion → delivery → HMAC verification → retry recording, and cleans up automatically:

```sh
node scripts/smoke-test.js
```

---

## Roadmap

- [x] JWT authentication & rate-limited API Gateway
- [x] Endpoint management with URL validation & auto-generated signing secrets
- [x] Event ingestion & fan-out to subscribed active endpoints
- [x] Atomic MongoDB job claiming with `claimToken` fencing & stale lock recovery
- [x] `HMAC-SHA256` request signing, exponential backoff retries, and dead-letter handling
- [x] Delivery history & attempt inspection API wired to the dashboard's **Deliveries** view
- [ ] Manual replay endpoint for `dead` jobs

---

## AI-Assisted Development & Engineering Analysis

### Overview

During development and hardening of HookRelay—across the **Gateway Service**, **Endpoint Service**, **Ingest Service**, **Delivery Worker**, and React + Vite client—**Code0** was used as an engineering analysis companion alongside manual code inspection and testing. The focus was on reviewing cross-service architecture, inspecting module dependencies, debugging MongoDB worker locking, auditing retry behavior and security boundaries, and structuring test scenarios.

### AI-Assisted Development Activities

| Activity | AI-Assisted Analysis | Engineering Outcome |
| --- | --- | --- |
| **Architecture Review** | Reviewed React-to-Gateway API communication, Gateway reverse-proxying to the Endpoint and Ingest services, endpoint management, event ingestion, subscription matching, and worker delivery. | Highlighted architectural trade-offs and weaknesses: non-atomic event and job creation across separate writes, shared database/model schema coupling, and MongoDB polling overhead. |
| **Code Dependency Graph** | Used **Code0 Graph** to map relationships across client modules, backend services, shared modules, scripts, and third-party packages. | Clarified module boundaries, shared-code touchpoints (`services/shared/models` and `services/shared/security`), and overall project structure. |
| **MongoDB Worker Debugging** | Analyzed `findOneAndUpdate` filter/update semantics, atomic job claiming, `claimToken` fencing, `lockedAt` timestamps, retry eligibility, MongoDB connection configuration, worker concurrency, and stale-lock recovery. | Identified conditions under which an eligible-looking job can appear unclaimed (such as concurrent/duplicate worker processes, `nextRetryAt` timestamps or null/missing fields, and unclosed worker shutdown paths). |
| **Retry Mechanism Review** | Inspected exponential backoff delays, `maxAttempts` enforcement, `dead` (dead-letter) transitions, worker crash recovery via expired locks, and duplicate delivery risks under at-least-once semantics. | Documented the configured retry schedule (`1 minute`, `5 minutes`, `30 minutes`, and `2 hours`) and receiver deduplication on `X-HookRelay-Delivery`. During its review, Code0 reported **five Delivery Worker tests passing** in that specific run. |
| **Security Review** | Audited JWT authentication, user ownership checks on endpoints, `HMAC-SHA256` payload signatures, webhook URL validation, SSRF protection, and environment variable handling. | Distinguished **verified protections** (`bcrypt` + JWT auth, user-scoped endpoint queries, `HMAC-SHA256` signing, IP/DNS SSRF checks with `maxRedirects: 0`) from **recommended improvements** (enabling MongoDB authentication in production, strict `JWT_SECRET` lifecycle/rotation and validation policies, and keeping `ALLOW_PRIVATE_WEBHOOK_URLS` disabled outside local dev). |
| **Testing Strategy** | Generated test scenarios covering registration/login, endpoint CRUD, event ingestion, subscription matching, `2xx` delivery, failed delivery, exponential retries, dead-letter handling, and concurrent workers. | Produced a structured testing plan to guide test authoring; this plan serves as coverage guidance rather than proof that every scenario in the plan was executed. |

### Code Dependency Graph

The Code0 dependency graph below illustrates how modules across the React client, backend services, shared utilities, standalone scripts, and third-party packages connect:

![Code0 Dependency Graph](code0-dependency-graph.jpg)

**Graph Legend:**
- **Blue:** Client modules (`client`)
- **Orange:** Backend service modules (`services`)
- **Green:** Scripts (`scripts`)
- **Grey:** Third-party dependencies
- **Arrows:** Dependency direction (pointing toward the depended-on module)
- **Node size:** Number of connections

Using this view makes it easier to spot cross-service coupling (such as multiple services depending on `shared/models`, `security`, and `mongoose`) and keep the React frontend and standalone scripts cleanly decoupled from backend internals.

### Human Verification and Engineering Responsibility

All AI-assisted findings, diagnostics, and recommendations were manually reviewed against the actual HookRelay codebase, MongoDB state, and runtime behavior. Final architectural decisions, security trade-offs, code changes, and verification remained the developer's responsibility.

### Limitations

AI-assisted analysis supports faster inspection and structured reviews, but it does not replace end-to-end integration testing under realistic failure modes, formal production security auditing, or load and performance testing.
