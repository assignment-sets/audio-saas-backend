# Audio Streaming Backend Platform

An effort to build scalable audio streaming (SaaS like) backend platform built with **Node.js**, **TypeScript**, **Express**, **Prisma (PostgreSQL)**, **Auth0**, **OpenFGA**, **BullMQ**, **AWS S3**, and **Stripe**.

> 🖥️ **Frontend MVP Prototype**: Looking for the user interface client? Check out the frontend MVP prototype repository at [helloGourab/audio-saas-ui](https://github.com/helloGourab/audio-saas-ui).

---

## High-Level Architecture Overview

```mermaid
graph TD
    Client["Clients and API Key Consumers"] -->|"HTTP REST API"| API["Audio SaaS Express API Backend"]
    API --> Auth["Auth0 and OpenFGA Authorization"]
    API --> DB[("PostgreSQL Database")]
    API --> Redis[("Redis - Cache, Rate Limit and Queues")]
    API --> Storage[("AWS S3 Storage")]
    API --> Transcoder["Audio Transcoding Submodule"]
    API --> Stripe["Stripe Billing and Metering"]
```

---

## Key Features & Capabilities

### 🔐 Authentication & Real-Time Sync

Integrated with **Auth0** for JWT authentication. Uses **Auth0 Actions** to trigger real-time user database synchronization upon registration, alongside custom API Key generation and management.

### 🛡️ Fine-Grained Authorization (FGA)

Relationship-based access control powered by **OpenFGA** (`model.fga`) to enforce fine-grained permissions for artist profile owners, manager delegations, album visibility, and playlist collaboration.

### 🎧 Audio Transcoding Pipeline

Direct-to-S3 presigned upload workflow paired with an isolated **FFmpeg audio transcoding container** that processes raw audio files into HLS web streaming formats asynchronously.

### 💳 Tiered & Metered Stripe Billing

Supports fixed subscription tiers (`FREE`, `LITE`, `PRO`) alongside **Pay-As-You-Go Metered Billing** for API-key consumers using Stripe's Metered Usage API and upfront card vaulting (`mode: 'setup'`).

### 🔄 Eventual Consistency via Outbox Pattern

Ensures database operations and asynchronous external side-effects (OpenFGA relationship updates, S3 cleanup) remain synchronized using the **Transactional Outbox Pattern** with **BullMQ**.

### ⚡ High-Throughput Batch Engagement

Buffers play counts and engagement events in Redis queues, which are periodically flushed to PostgreSQL in high-efficiency bulk batches via the `engagement-bg-svc` microservice.

---

## 🛠️ Technology Stack

| Category                      | Technology                                                 |
| :---------------------------- | :--------------------------------------------------------- |
| **Core Framework**            | Node.js (v20+), TypeScript, Express.js (v5)                |
| **Database & ORM**            | PostgreSQL, Prisma ORM (with `@prisma/adapter-pg`)         |
| **Auth & Security**           | Auth0 (JWT & Auth0 Actions), OpenFGA (ReBAC)               |
| **Async Queues & Caching**    | BullMQ, Redis (ioredis), Transactional Outbox              |
| **Storage & Processing**      | AWS S3 SDK, FFmpeg Audio Transcoding Container             |
| **Payments & Billing**        | Stripe (Subscriptions & Metered Usage API)                 |
| **Documentation & API Specs** | OpenAPI 3.0, Swagger UI (`@asteasolutions/zod-to-openapi`) |
| **Testing & Quality**         | Vitest, Supertest, Husky, Commitlint, Prettier             |

---

## 📁 Workspace Architecture

The repository is structured as a **Modular Monolith** alongside submodules and dedicated microservices:

```bash
.
├── src/                          # Main Express Application Source
│   ├── config/                   # Environment (Zod validated), Logger (Pino), Constants
│   ├── lib/                      # Reusable clients (Prisma, Auth0, FGA, Stripe, Redis, S3)
│   ├── middleware/               # Auth, Metered Billing, Rate Limiting, Validation, Errors
│   ├── modules/                  # Domain Modules (Modular Monolith)
│   │   ├── album/                # Album lifecycle, tracklist reordering & publishing
│   │   ├── artist/               # Profiles, manager delegation & follower graphs
│   │   ├── payment/              # Stripe webhooks, checkout sessions & setup intents
│   │   ├── playlist/             # Playlist CRUD, capacity limits & re-sequencing
│   │   ├── search/               # Trigram index multi-entity search
│   │   ├── track/                # Audio uploads, stream links, likes & batch plays
│   │   └── users/                # Profile lifecycle, Auth0 sync & API Key management
│   └── queues/                   # BullMQ worker implementations & outbox handlers
├── audio-processing-container/   # (Git Submodule) FFmpeg Audio Transcoding Service
├── packages/
│   └── engagement-bg-svc/        # Redis-to-PostgreSQL Batch Engagement Flush Service
├── fga/                          # OpenFGA Authorization Model Spec (`model.fga`)
├── docs/                         # Module & Fetaure wise architectural & infra docs written in md files for explaining design choice and implementation details or easy ai agent onboarding (not API docs)
├── observability.env             # Centralized telemetry, log-shipping & stdout log controls
├── Makefile                      # Shortcuts for Docker Compose, dev server, tests & migrations
└── docker-compose.yaml           # Infrastructure Services (PostgreSQL + Isolated Redis Instances)
```

---

## 🚀 Getting Started & Local Development

### Prerequisites

Ensure you have the following installed locally:

- **Node.js** (v20 or higher)
- **Docker** and **Docker Compose**
- **Git**
- **GNU Make** _(optional — convenient shortcuts in [`Makefile`](Makefile); equivalent `docker compose` / `npm` commands are shown below)_

### 1. Clone Repository (With Submodules)

Because this repository utilizes a Git submodule for the audio processing container, clone using `--recurse-submodules`:

```bash
git clone --recurse-submodules <repository-url>
cd audio-sass-backend
```

_If you already cloned the repository without submodules, initialize them by running:_

```bash
git submodule update --init --recursive
```

### 2. Install Dependencies

```bash
npm install
```

### 3. Infrastructure Setup (Docker Compose)

Spin up local PostgreSQL, Redis instances, and background services (without Datadog by default):

```bash
# Using Make (if installed):
make up
# Or with Datadog Agent enabled (observability profile):
make up-obs

# Without Make (raw Docker Compose):
docker compose up -d
# Or with Datadog Agent enabled:
docker compose --env-file observability.env --profile observability up -d
```

If you have `make` installed, run `make help` to view all shortcuts (`up`, `up-obs`, `stop`, `down`, `nuke`, `build`, `logs`, `ps`, `dev`, `test`, `migrate`).

### 4. Environment Configuration

Copy the example environment file and fill in your credentials (Auth0, Stripe, AWS, OpenFGA):

```bash
cp .env.example .env
```

- Set `CACHE_ENABLED=false` in `.env` if you want to bypass Redis metadata caching (`6382`) for benchmarking or debugging (defaults to `true`).
- To toggle Datadog APM telemetry, container log shipping, or local stdout logging (`LOG_ENABLED`, `LOG_LEVEL`, `LOG_FORMAT`) across the main API and all companion containers, edit [`observability.env`](observability.env).

### 5. Database Migration & Prisma Client Generation

Run Prisma database migrations and generate the Prisma Client:

```bash
npm run migrate
npm run gen
```

### 6. Start Development Server

Run the main application server with live reload (`tsx watch`):

```bash
npm run dev
```

The server will start at `http://localhost:3000`.

---

## 🧪 Testing & Quality Assurance

Unit testing is powered by **Vitest** and **Supertest** with `@vitest/coverage-v8`.

```bash
# Run all unit test suites
npm run test

# Run tests in watch mode
npm run test:watch

# Generate test coverage report
npm run test:coverage
```

### Test Suite & Coverage Summary

All **392 unit tests** across **16 test files** pass (`392 / 392`).

| Module                          | Test Cases | Passed  | Statements |  Branches  | Functions |   Lines    |
| :------------------------------ | :--------: | :-----: | :--------: | :--------: | :-------: | :--------: |
| `album`                         |     54     |   54    |   98.51%   |   89.92%   |   100%    |   98.46%   |
| `artist`                        |     66     |   66    |    100%    |   94.50%   |   100%    |    100%    |
| `payment`                       |     43     |   43    |    100%    |    100%    |   100%    |    100%    |
| `playlist`                      |     74     |   74    |    100%    |   98.97%   |   100%    |    100%    |
| `search`                        |     21     |   21    |    100%    |    100%    |   100%    |    100%    |
| `track`                         |     65     |   65    |    100%    |   93.18%   |   100%    |    100%    |
| `users`                         |     58     |   58    |    100%    |   97.67%   |   100%    |    100%    |
| `middleware` (`meteredBilling`) |     8      |    8    |     —      |     —      |     —     |     —      |
| `config` (`env.schema`)         |     3      |    3    |     —      |     —      |     —     |     —      |
| **Total Application**           |  **392**   | **392** | **99.73%** | **95.13%** | **100%**  | **99.72%** |

> **Overall Coverage:** Across the covered backend modules, the application achieves **99.73% statement**, **95.13% branch**, **100% function**, and **99.72% line** coverage. _(Shared infrastructure, global middlewares, queues, and declarative schema/route/OpenAPI files are excluded per `vitest.config.ts`.)_

---

## 📊 Performance Benchmarks & System Metrics

All benchmarks below were measured locally against the running Express API, PostgreSQL, Redis, S3, OpenFGA, and Dockerized worker stack (single-node, sequential execution—no synthetic load simulation).

### 1. Service-Level Redis Caching (`CACHE_ENABLED=false` vs. `CACHE_ENABLED=true`)

Measured across 25 sequential requests per endpoint after warmup (with dynamic per-user `isLiked` hydration still executed against PostgreSQL on every request):

| Endpoint                         | Metric | Cache Off | Cache On | Latency Reduction |
| :------------------------------- | :----- | --------: | -------: | ----------------: |
| `GET /api/v1/search`             | p50    |   9.11 ms |  5.88 ms |        **-35.5%** |
| `GET /api/v1/search`             | mean   |  10.55 ms |  6.08 ms |        **-42.4%** |
| `GET /api/v1/search`             | p95    |  18.29 ms |  8.01 ms |        **-56.2%** |
| `GET /api/v1/artist/:artistName` | p50    |  13.24 ms |  3.81 ms |        **-71.2%** |
| `GET /api/v1/artist/:artistName` | mean   |  13.46 ms |  4.10 ms |        **-69.5%** |
| `GET /api/v1/artist/:artistName` | p95    |  18.05 ms |  6.64 ms |        **-63.2%** |

> **Conclusion:** Across the tested endpoints, enabling Redis metadata caching (`CACHE_ENABLED=true`) cut average read latency from **12.01 ms → 5.09 ms** (**~2.36× faster / 57.6% average reduction**; p95 down **59.7%**) while still hydrating per-user `isLiked` state live from PostgreSQL.

### 2. End-to-End Audio Transcoding Pipeline

Measured sequentially across 6 MP3 tracks through the full live pipeline: `POST /api/v1/track` → Transactional Outbox → OpenFGA tuple write → BullMQ → `audio-transcoding-svc` (S3 download + single-decode 3-rung `64k/128k/256k` ABR HLS + S3 upload) → Webhook → `ready`:

| Sample  | Duration (s) | File Size (MB) | `POST /track` Ingestion (ms) | E2E Transcode Time (s) | Speed Multiplier |
| :------ | -----------: | -------------: | ---------------------------: | ---------------------: | ---------------: |
| #1      |          210 |           3.21 |                       310.89 |                  14.94 |           14.05× |
| #2      |          218 |           3.32 |                       300.14 |                  16.91 |           12.89× |
| #3      |          262 |           3.99 |                       396.29 |                  15.87 |           16.51× |
| #4      |          285 |           4.36 |                       325.21 |                  17.41 |           16.37× |
| #5      |          320 |           4.89 |                       341.43 |                  19.33 |           16.55× |
| #6      |          342 |           5.22 |                       324.49 |                  19.77 |           17.30× |
| **Avg** |   **272.83** |       **4.16** |                   **333.07** |              **17.37** |       **15.61×** |

> **Conclusion:** On average, a **4.55-minute (4.16 MB)** MP3 track is accepted by `POST /api/v1/track` in **333.07 ms** and completes full S3-to-S3 3-rung ABR HLS transcoding (`64k/128k/256k`) end-to-end in **17.37 s** (**15.61× faster than real-time**).

### 3. Algorithmic Efficiency & System Surface

| Metric / Component                 | Verified Measurement                                                                                              |
| :--------------------------------- | :---------------------------------------------------------------------------------------------------------------- |
| **API & OpenAPI Surface**          | **49 REST endpoints** across **7 modules** (**35 OpenAPI paths**, **48 documented operations**)                   |
| **Database & Search Indexing**     | **14 Prisma models**, **2 enums**, **4 GIN trigram indexes** (`gin_trgm_ops`), **2 SQL triggers**                 |
| **OpenFGA Authorization Model**    | **6 resource types**, **23 defined relations/permissions**                                                        |
| **Infrastructure Isolation**       | **4 isolated Redis instances**, **3 BullMQ workers**, **2 standalone background services**                        |
| **Engagement Write-Behind Buffer** | Batches up to **1,000** Redis `RPUSH` events into **1** `createMany` SQL insert (**up to 99.9% fewer DB writes**) |
| **Playlist Bulk Re-Sequencing**    | Single dynamic SQL `CASE` update (**100 → 1 query**, **99% query reduction** at max `LITE` capacity)              |

> **Conclusion:** Write-behind Redis batching (`1,000:1`) and bulk SQL `CASE` re-sequencing (`100:1`) reduce database write round-trips by **99%–99.9%** across **49 REST endpoints**, **14 Prisma models**, and **23 OpenFGA relations**.

### Overall Summary

By decoupling heavy media and permission side effects through the Transactional Outbox + BullMQ (`~333 ms` ingestion, `15.61×` real-time E2E HLS transcoding), isolating service-level metadata in Redis (**~2.36× faster** average read latency), and batching high-frequency SQL mutations (**99%–99.9%** fewer write queries), the backend keeps synchronous API paths fast without sacrificing eventual consistency or per-user personalization.

---

## 🤝 Contributor Guidelines & Git Standards

To maintain clean code quality and git history standards across all contributions, this project enforces **Husky** hooks, **Commitlint**, and **Prettier**.

### 1. Git Commit Message Rules (Commitlint)

Commit messages must adhere strictly to the [Conventional Commits](https://www.conventionalcommits.org/) specification (`@commitlint/config-conventional`).

#### Formatting Rule:

```text
<type>(<optional-scope>): <short description>
```

#### Allowed Commit Types:

- `feat`: A new user-facing or API feature
- `fix`: A bug fix
- `docs`: Documentation changes only
- `style`: Code style/formatting changes (no production logic change)
- `refactor`: Code refactoring without fixing a bug or adding a feature
- `perf`: Code changes that improve performance
- `test`: Adding or updating unit/integration tests
- `build` / `ci`: Build system or CI/CD configuration changes
- `chore`: Maintenance tasks (dependency updates, tool config)

#### Length & Header Constraints:

- **Maximum Header Length**: **200 characters** (enforced by `commitlint.config.js`).

#### Valid Commit Examples:

- `feat(payment): add metered billing setup checkout session`
- `fix(track): resolve idempotency handling on unlike endpoint`
- `docs: update root README with architectural overview`

---

### 2. Automated Git Hooks (Husky)

Husky automatically executes hooks during the Git lifecycle:

- **Pre-commit (`.husky/pre-commit`)**: Automatically triggers `npx lint-staged`, running **Prettier** formatting across all modified `.js`, `.ts`, `.json`, `.yaml`, and `.md` files before allowing the commit.
- **Commit Message Validation (`.husky/commit-msg`)**: Triggers `commitlint` to validate your commit message header against conventional commit rules. Invalid commit messages will be rejected.

You can also run Prettier manually anytime:

```bash
npm run format
```

---

## 📄 Interactive API Documentation (Swagger)

Interactive OpenAPI / Swagger documentation is generated automatically from Zod schemas and served directly by the server:

- **Swagger UI**: [http://localhost:3000/api-docs](http://localhost:3000/api-docs)
- **Raw OpenAPI JSON Spec**: [http://localhost:3000/openapi.json](http://localhost:3000/openapi.json)

---

## 📚 Documentation & Deep Dives

For detailed architectural specifications, API endpoints, dynamic tier matrices, and infrastructure internals, refer to the [docs/INDEX.md](docs/INDEX.md) index:

- [Authentication & User Sync Architecture](docs/modules/auth/authMiddleware.md)
- [Subscription Limits & Tier Matrix](docs/modules/payment/subscriptionLimits.md)
- [Payment & Subscription Systems](docs/modules/payment/paymentSubscription.md)
- [Metadata Caching Strategy](docs/infrastructure/metadataCaching.md)
- [Sliding-Window Rate Limiting](docs/infrastructure/rateLimiting.md)
