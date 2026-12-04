# Roister Lead Generation — Project Overview, Pipeline Architecture & Scalability Guide

## 1. What This Project Is About

**Roister** is a scalable, modular-monolith **B2B Lead List Qualification Platform**. It automates the end-to-end workflow of taking large, messy prospect CSV lists (up to **110 MB**) and an **Ideal Customer Profile (ICP)** PDF, normalizing and deduplicating companies and job titles before any LLM call, evaluating fit using resilient multi-provider AI pipelines, running deterministic post-fit hygiene checks, and streaming qualified leads back out as downloadable CSVs.

### Core Design Principles
- **Decoupled Two-Process Architecture**: The backend runs as two independent Node.js processes—an **API Server** (`backend/src/server.ts`) for low-latency HTTP requests and a **Background Worker** (`backend/src/worker.ts`) for heavy I/O, streaming, and LLM workloads—communicating asynchronously via **PostgreSQL + `pg-boss`**.
- **Deduplicate Before Calling LLMs**: Instead of evaluating every lead row with an LLM (which is slow and expensive), Roister deduplicates **companies** (`companies` table) and **distinct job titles from qualified companies only** (`job_titles` table), drastically reducing AI token usage and API calls.
- **Human-in-the-Loop Prompt Control**: After extracting structured ICP criteria from the uploaded PDF, Roister synthesizes editable `COMPANY_FIT` and `TITLE_FIT` prompts and pauses at `AWAITING_PROMPT_REVIEW` until a user reviews and approves them.
- **Constant-Memory Streaming & Batching**: Large CSV uploads, ingestion, qualification, and exports are processed via streams, bounded batches, keyset/cursor pagination, and explicit per-batch memory cleanup.

---

## 2. Technology Stack

| Layer | Technologies |
|---|---|
| **Backend Runtime & Language** | Node.js 22 (`>=20`), TypeScript `^5.8.2`, Express `^4.21.2`, Zod `^3.24.2` |
| **Database & Queueing** | PostgreSQL 16 (`postgres:16-alpine`), Prisma ORM `^6.5.0`, `pg-boss` `^10.1.5` |
| **File Parsing & Streaming** | `fast-csv` `^5.0.8` (streaming CSV parser & formatter), `unpdf` `^2.2.3` (PDF text extraction) |
| **Object Storage** | `@aws-sdk/client-s3` `^3.750.0`, `@aws-sdk/s3-request-presigner` `^3.1183.0` (AWS S3 in production, MinIO locally) |
| **AI / LLM Providers** | `openai` `^4.104.0` (OpenAI, Groq, Cloudflare Workers AI, NVIDIA), `@google/genai` `^3.6.1` (Google Gemini) |
| **Frontend** | React `^19.0.0`, React Router `^7.3.0`, TypeScript `^5.8.2`, Vite `^6.2.1` |
| **Reverse Proxy & Web Server** | Nginx `1.27-alpine` (`frontend/nginx.conf` serving built SPA and proxying `/api/` → `http://api:4000/api/`) |
| **Containers & Orchestration** | Docker (multi-stage Alpine builds), Docker Compose (`docker-compose.yml`, `docker-compose.prod.yml`) |
| **CI/CD & Registry** | Automated CI/CD pipeline and container registry |
| **Cloud Hosting** | AWS EC2 + AWS S3 |

---

## 3. End-to-End Pipeline & Workflow Diagram

```mermaid
flowchart TD
    User["Browser / React SPA"] -->|"1. POST /api/campaigns"| API["API Server (Express)"]
    User -->|"2. POST /uploads/init"| API
    API -->|"Presigned PUT / Multipart URLs"| User
    User -->|"3. Direct Upload (CSV <= 110MB, ICP PDF)"| S3["AWS S3 / MinIO"]
    User -->|"4. POST /uploads/:fileId/complete"| API
    API -->|"Enqueue LEAD_INGESTION & ICP_EXTRACTION"| Queue["pg-boss (PostgreSQL)"]

    subgraph Worker["Background Worker (worker.ts)"]
        Queue -->|"LEAD_INGESTION"| Ingest["IngestionService\n(Stream + Normalize + Batch 1000)"]
        Ingest -->|"Upsert Companies, Leads, Errors + Cursor"| DB[("PostgreSQL 16")]

        Queue -->|"ICP_EXTRACTION"| ICP["ICPService\n(unpdf + LLM JSON -> Prompts)"]
        ICP -->|"Save ICP & Draft Prompts"| DB
    end

    User -->|"5. Review/Edit & POST /prompts/approve"| API
    User -->|"6. POST /qualify"| API
    API -->|"Enqueue COMPANY_QUALIFICATION"| Queue

    subgraph QualPipeline["Qualification Pipeline (Worker)"]
        Queue -->|"COMPANY_QUALIFICATION"| CoQual["CompanyQualificationService\n(Cursor + AI Fallback + Bisection)"]
        CoQual -->|"Sync companies & leads.companyFitStatus per batch"| DB
        CoQual -->|"Enqueue TITLE_QUALIFICATION\n(or mid-way stop)"| Queue

        Queue -->|"TITLE_QUALIFICATION"| TitleQual["TitleQualificationService\n(Distinct titles of qualified companies)"]
        TitleQual -->|"Sync job_titles & leads.titleFitStatus"| DB
        TitleQual -->|"Enqueue POST_FIT_CHECKS"| Queue

        Queue -->|"POST_FIT_CHECKS"| PostCheck["PostFitCheckService\n(Personal email / domain mismatch / name cleanup)"]
        PostCheck -->|"Final QUALIFIED / DISQUALIFIED"| DB
    end

    User -->|"7. GET /analytics & GET /leads (paginated)"| API
    User -->|"8. POST /exports"| API
    API -->|"Enqueue CSV_EXPORT"| Queue
    Queue -->|"CSV_EXPORT"| Exporter["ExportService\n(Keyset 500 + fast-csv PassThrough Stream)"]
    Exporter -->|"Stream CSV directly"| S3
    API -->|"Presigned GET URL"| User
    User -->|"Download CSV directly"| S3
```

---

## 4. Detailed Stage-by-Stage Working

### Stage 0: Decoupled Composition Roots
- **API Process** (`backend/src/server.ts` → `createApiContainer()`): Registers only the `storage` plugin, builds Express routes (`buildApp()`), validates payloads with Zod, generates presigned URLs, and enqueues jobs into `pg-boss`.
- **Worker Process** (`backend/src/worker.ts` → `createWorkerContainer()`): Registers `storage`, `csvParser`, `pdfProcessor`, and `aiProvider` plugins, and starts `WorkerManager.registerAll()` to consume `pg-boss` queues.
- Both processes share `InfraContainer` (`backend/src/container/InfraContainer.ts`) with separate connection pools (`API_DB_POOL_SIZE`, `WORKER_DB_POOL_SIZE`, `PGBOSS_POOL_SIZE`) and graceful `SIGINT`/`SIGTERM` shutdown.

### Stage 1: Direct-to-Object-Storage Upload
1. **Init (`POST /api/campaigns/:id/uploads/init`)**: `UploadValidator` checks filename, extension, content type, and size (`MAX_CSV_SIZE_BYTES = 115343360` / 110 MB). `UploadService.initUpload()` creates a `PENDING` row in `uploaded_files` and returns either:
   - A `SINGLE_PUT` presigned URL (for files ≤ `MULTIPART_CHUNK_SIZE_BYTES`, e.g., 5 MB ICP PDFs), or
   - A `MULTIPART` upload ID with presigned part URLs (5 MB chunks for large CSVs).
2. **Direct Browser Upload**: `frontend/src/utils/directUpload.ts` uploads parts directly to S3/MinIO and collects `ETag`s.
3. **Complete (`POST /api/campaigns/:id/uploads/:fileId/complete`)**: `UploadService.completeUpload()` verifies the object via `headObject()` (or `completeMultipartUpload()`), marks `uploaded_files` as `UPLOADED`, and enqueues `LEAD_INGESTION` or `ICP_EXTRACTION` in `pg-boss`.

### Stage 2: Streaming CSV Ingestion & Normalization
- `LeadIngestionWorker` invokes `IngestionService.ingestCampaignCSV(campaignId, objectKey)`.
- Opens a storage `Readable` stream (`getObjectStream`) piped through `fast-csv` (`parseStream`).
- `LeadNormalizer.normalizeRow()` standardizes:
  - **Email**: Matches headers like `email`, `email_address`, `work_email`, `email_business`, `business_email`, `e-mail`; trims/lowercases; routes blank or invalid emails to `ingestion_errors`.
  - **Job Title**: Trims, lowercases, and collapses whitespace.
  - **Company & Domain Key**: Strips `http(s)://`, `www.`, and paths; falls back to corporate email domain (ignoring free email providers); strips legal suffixes (`Inc`, `LLC`, `Ltd`, `Corp`, etc.) to form `normalizedKey` (`domain:<domain>` or `name:<normalizedName>`).
- Every `INGESTION_BATCH_SIZE` (default `1000`) rows, `ParameterizedBatchWriter.writeBatch()` atomically upserts `companies`, bulk-inserts `leads` (`skipDuplicates: true`), records `ingestion_errors`, and updates `processing_batches` (`stage = INGESTING`, `cursorId = lastRowNumber`).

### Stage 3: ICP Extraction & Prompt Synthesis
- `ICPExtractionWorker` invokes `ICPService.extractICP(campaignId, objectKey)`.
- Downloads the PDF stream from S3/MinIO, extracts text with `unpdf`, and calls `aiProviderPlugin.generateStructuredJSON()` with `structuredICPSchema` (Zod) to extract `summary`, `targetIndustries`, `companySizes`, `geographies`, `targetTitles`, `excludedCriteria`, and `keySignals`.
- Stores the result in `campaign_icps`, sets stage to `AWAITING_PROMPT_REVIEW`, and calls `PromptService.generateDefaultPromptsFromICP()` to generate `COMPANY_FIT` and `TITLE_FIT` prompts in `campaign_prompts`.
- User reviews/edits prompts and approves both via `POST /api/campaigns/:id/prompts/approve`.

### Stage 4: Three-Phase Qualification Pipeline
Triggered by `POST /api/campaigns/:id/qualify` (`QualificationOrchestrationService.startQualification()`):
1. **Company Fit (`CompanyQualificationService`)**:
   - Fetches `PENDING` companies in batches (`COMPANY_QUAL_BATCH_SIZE`, `orderBy: { id: 'asc' }`).
   - Evaluates each batch via `evaluateBatchWithIsolation()`.
   - Inside `prisma.$transaction`: updates `companies`, **immediately syncs `leads."companyFitStatus"`** for that batch (enabling live analytics), and updates `processing_batches` (`processedCount`, `cursorId`).
   - Supports **mid-way stop** (`POST /api/campaigns/:id/stop-company-fit`) to stop Company Fit early and immediately enqueue `TITLE_QUALIFICATION` for all companies evaluated so far.
2. **Title Fit (`TitleQualificationService`)**:
   - Runs `INSERT INTO job_titles ... SELECT ... FROM leads WHERE companyFitStatus = 'QUALIFIED' AND normalizedTitle IS NOT NULL GROUP BY normalizedTitle ON CONFLICT DO NOTHING` so **only distinct titles from qualified companies** are evaluated.
   - Evaluates `PENDING` rows in `job_titles` in batches, propagates `qualificationStatus` to `leads."titleFitStatus"` via SQL `UPDATE`, marks blank titles `DISQUALIFIED`, and enqueues `POST_FIT_CHECKS`.
3. **Deterministic Post-Fit Checks (`PostFitCheckService`)**:
   - Runs **only** on leads where `companyFitStatus = 'QUALIFIED'`, `titleFitStatus = 'QUALIFIED'`, and `postCheckStatus = 'PENDING'`.
   - Flags personal email domains (`PERSONAL_EMAIL_DOMAINS`) and email-domain vs. company-domain mismatches (`DOMAIN_MISMATCH`), and populates `cleanedFirstName`, `cleanedLastName`, and `cleanedCompanyName`.
   - Marks checked leads (`PASSED`/`FAILED` → `QUALIFIED`/`DISQUALIFIED`) and bulk-marks all remaining non-qualified leads as `processingStatus = 'DISQUALIFIED'` in a single SQL `UPDATE`, then marks the campaign `COMPLETED`.
4. **Retry / Resume (`POST /api/campaigns/:id/retry`)**:
   - `QualificationOrchestrationService.retryStuckOrFailedStage()` resumes a failed or stuck stage cleanly from its last saved `cursorId` in `processing_batches`.

### Stage 5: Live Analytics, Results & Streaming Export
- **Live Analytics (`GET /api/campaigns/:id/analytics`)**: SQL-aggregated funnel counts updated in real time as each batch commits.
- **Paginated Results (`GET /api/campaigns/:id/leads`)**: Server-side paginated, searchable, sortable, and filterable (including Company Fit quick-filters) lead table.
- **Streaming Export (`POST /api/campaigns/:id/exports`)**: `ExportWorker` → `ExportService.processExport()` keyset-paginates `leads` (`KEYSET_BATCH_SIZE = 500`), streams rows through `fast-csv` into a `PassThrough` stream directly to S3/MinIO, and returns a presigned `GET` URL. Expired exports (`EXPORT_TTL_MS = 24h`) are cleaned up hourly.

---

## 5. How the System Is Made Scalable

### 1. Pre-Signed URLs (Zero API Bandwidth Bottleneck)
- **Uploads**: `UploadService` issues S3/MinIO presigned `PUT` URLs (files ≤ 5 MB) and **5 MB multipart presigned part URLs** (large CSVs up to 110 MB). The browser uploads directly to S3/MinIO (`frontend/src/utils/directUpload.ts`), so 100+ MB files never pass through the Node.js API server's memory or network interface.
- **Downloads**: `ExportService.toDTOWithUrl()` generates presigned `GET` URLs so users download exported CSVs directly from S3/MinIO.

### 2. Multi-Provider AI Fallback, Rate-Limit Pacing & Recursive Bisection
Implemented in `backend/src/plugins/ai/FallbackAIProviderPlugin.ts` and the qualification services:
- **Ordered Target Pool**: Combines `AI_PROVIDER`, `AI_FALLBACK_PROVIDERS`, and comma-separated API keys/models (`cloudflare`, `groq`, `gemini`, `openai`, `nvidia`) into an ordered list of `AITarget`s.
- **Instant Failover**: Underlying provider plugins run with `maxRetries: 0` inside the pool so rate-limit/transient errors fail over in milliseconds rather than sleeping on a blocked key.
- **Error-Aware Cooldowns**: On `429`, `5xx`, `401`/`403`, `404`, `413`, or `400` (`max_tokens`/`context_window`), the target enters cooldown (honoring `retry-after` / `try again in Xs`, `AI_RATE_LIMIT_COOLDOWN_MS` default `60s`, or `1h` for daily quota/auth errors) and traffic routes to the next healthy target.
- **Sliding-Window Pacing**: Tracks per-target `AI_MAX_REQUESTS_PER_SECOND`, `AI_MAX_REQUESTS_PER_MINUTE`, and `AI_MAX_TOKENS_PER_MINUTE`, shifting traffic proactively before hitting provider limits.
- **Wait-and-Resume**: If all targets are temporarily throttled within `maxWaitMs` (default `90s`), the plugin sleeps until the earliest target becomes ready.
- **Schema Validation Resilience & Recursive Bisection**: `AIResponseValidationError` triggers failover to another target. If a batch still fails validation (e.g., output truncation), `evaluateBatchWithIsolation()` recursively splits the batch in half (`N → N/2 + N/2`) down to a single item, marking only an unparseable single item as `FAILED` so the campaign never halts.

### 3. Cursor-Based Processing & Keyset Pagination
- **CSV Ingestion**: Saves `cursorId = String(lastRowNumber)` in `processing_batches` after every 1,000-row batch. On retry, `IngestionService` skips rows `<= resumeAfterRow` without duplicating already-committed leads.
- **Company & Title Qualification**: Queries `WHERE qualificationStatus = 'PENDING' ORDER BY id ASC LIMIT batchSize` and checkpoints `cursorId = lastId` in `processing_batches` inside every transaction.
- **CSV Export**: `ExportRepository.findLeadsBatchKeyset()` uses keyset pagination (`id > cursorId`, `KEYSET_BATCH_SIZE = 500`) instead of `OFFSET`, keeping query latency constant ($O(1)$ index seek) even at 100,000+ rows.

### 4. Bounded Batching
- **Ingestion**: `INGESTION_BATCH_SIZE` (1,000 rows) per `prisma.$transaction`.
- **Qualification**: `COMPANY_QUAL_BATCH_SIZE` and `TITLE_QUAL_BATCH_SIZE` per LLM call and DB transaction, syncing `leads."companyFitStatus"` per batch.
- **Export**: `KEYSET_BATCH_SIZE` (500 rows) per DB read batch.

### 5. End-to-End Streaming & Backpressure
- **Ingestion**: `storagePlugin.getObjectStream(objectKey)` → `fast-csv` async iterator (`for await`), processing one row at a time into a bounded buffer.
- **Export**: `fast-csv` formatter piped to Node.js `PassThrough` stream → `storagePlugin.uploadStream()`, awaiting `once(csvFormatter, 'drain')` whenever the stream buffer fills so memory stays flat regardless of export size.

### 6. Campaign State Retention & No Lead Fetching on Status/Campaign Endpoints
- *Implementation note*: There is **no** `getSession` endpoint or user-session table in this codebase. Instead, workflow progress and UI state are retained server-side in PostgreSQL (`campaigns.currentStage`, `processing_states`, `processing_batches`, `campaign_icps`, `campaign_prompts`).
- When the frontend loads or polls a campaign via `GET /api/campaigns/:id` (`CampaignController.getById` → `CampaignRepository.findById`) or `GET /api/campaigns/:id/status` (`CampaignController.getStatus` → `CampaignRepository.findStatusById`), **no leads are fetched**—only lightweight campaign metadata and `processing_states` are returned.
- Lead rows are fetched strictly on-demand with server-side pagination, filtering, and sorting via `GET /api/campaigns/:id/leads` (`ResultsController.listLeads`).

### 7. Explicit Memory Cleanup After Each Batch
- **Ingestion (`Ingestion.Service.ts`)**: Resets `leadsBuffer = []` and `errorsBuffer = []` immediately after every intermediate and final `writeBatch()`, and again in `finally`, while calling `stream?.destroy()` to close the S3/MinIO socket.
- **Company & Title Qualification (`CompanyQualificationService.ts`, `TitleQualification.Service.ts`)**: Uses explicit Prisma `select` projections (fetching only required fields), then calls `aiResult.clear()` and `batch.length = 0` after each batch transaction so V8 can garbage-collect immediately.
- **Post-Fit Checks (`PostFitCheck.Service.ts`)**: Uses a minimal `select` projection (omitting the large `rawData` JSON column) and clears `batch.length = 0` after each transaction.
- **Worker Heap Guard**: `docker-compose.prod.yml` configures `NODE_OPTIONS=--max-old-space-size=2048` on the `worker` container.

---

## 6. Database Tables Involved

All tables are defined in `backend/prisma/schema.prisma` (PostgreSQL 16):

| Table | Purpose & Key Columns |
|---|---|
| `campaigns` | Core campaign record (`id`, `name`, `status`, `currentStage`, `organizationId`). |
| `processing_states` | 1:1 live state per campaign (`currentStage`, `status`, `isPaused`, `pausedAtStage`, `startedAt`, `completedAt`, `lastError`). |
| `uploaded_files` | Tracks `LEADS_CSV` & `ICP_PDF` uploads (`storageProvider`, `bucket`, `objectKey`, `sizeBytes`, `uploadStatus`, `isMultipart`, `uploadId`, `etag`). |
| `campaign_icps` | 1:1 extracted PDF `extractedText`, Zod-validated `structuredData` JSON, `schemaVersion`, `status`. |
| `campaign_prompts` | `COMPANY_FIT` & `TITLE_FIT` prompts (`content`, `version`, `approvalStatus`, `approvedAt`). Unique on `(campaignId, promptType)`. |
| `companies` | Deduplicated companies per campaign (`normalizedKey`, `rawName`, `domain`, `industry`, `employeeCountRaw`, `qualificationStatus`, `qualificationReason`, `confidenceScore`). Unique on `(campaignId, normalizedKey)`; indexed on `(campaignId, qualificationStatus, id)`. |
| `job_titles` | Deduplicated normalized titles extracted from qualified companies' leads (`normalizedTitle`, `sampleRawTitle`, `qualificationStatus`, `qualificationReason`, `confidenceScore`). Unique on `(campaignId, normalizedTitle)`; indexed on `(campaignId, qualificationStatus, id)`. |
| `leads` | Deduplicated leads (`normalizedEmail`, `companyId`, `jobTitle`, `normalizedTitle`, `rawData`, `companyFitStatus`, `titleFitStatus`, `postCheckStatus`, `postCheckFailureReasons`, `cleanedFirstName`, `cleanedLastName`, `cleanedCompanyName`, `processingStatus`). Unique on `(campaignId, normalizedEmail)`; indexed on `(campaignId, processingStatus, id)` and `(campaignId, companyFitStatus, titleFitStatus)`. |
| `ingestion_errors` | Rejected CSV rows (`rowNumber`, `errorType`: `MALFORMED_CSV \| BLANK_EMAIL \| INVALID_EMAIL \| DUPLICATE_EMAIL`, `rawRow`, `errorMessage`). |
| `processing_batches` | Per-stage checkpoint (`stage`, `batchStatus`, `processedCount`, `importedCount`, `rejectedCount`, `duplicateCount`, `malformedCount`, `totalCount`, `retryCount`, `cursorId`, `lastError`). Unique on `(campaignId, stage)`. |
| `export_jobs` | Async export jobs (`status`, `qualifiedOnly`, `objectKey`, `filename`, `rowCount`, `sizeBytes`, `expiresAt`). |
| `pgboss.*` | Internal `pg-boss` schema tables managing durable job queues, retries, and schedules. |

---

## 7. Production Deployment on AWS EC2 & CI/CD

### Docker & Docker Compose Topology (`docker-compose.prod.yml`)
On the EC2 instance (`/opt/roister`), `docker-compose.prod.yml` orchestrates 5 services:
1. **`postgres` (`postgres:16-alpine`)**: Persistent `postgres_prod_data` volume with `pg_isready` healthcheck.
2. **`migrate`**: One-shot container using the backend image running `npx prisma migrate deploy` after `postgres` is healthy.
3. **`api`**: Runs `node dist/server.js` (multi-stage non-root `node:22-alpine` image), bound to `127.0.0.1:4000`, with `/api/health` healthcheck and `20s` `stop_grace_period`.
4. **`worker`**: Runs `node dist/worker.js` with `NODE_OPTIONS=--max-old-space-size=2048` and `30s` `stop_grace_period`.
5. **`frontend` (`nginx:1.27-alpine`)**: Serves the compiled Vite/React SPA on port `80` and proxies `/api/*` requests to `api:4000`.

### CI/CD Pipeline
Runs validation on pushes and pull requests targeting `main`, and supports manual runs. Successful non-PR runs continue through three jobs:
1. **`ci` (Typecheck, Lint, Build & Unit Tests)**:
   - Sets up Node.js 22 with npm caching.
   - Runs `npm ci`, `npx prisma generate`, `npm run typecheck`, `npm run lint`, `npm run build`, and `npx tsx --test tests/unit.test.ts` on `backend/`.
   - Runs `npm ci` and `npm run build` on `frontend/`.
2. **`build-and-push` (Build & Push Images)** *(runs on non-PR events)*:
   - Builds the backend and frontend images using Docker Buildx and layer caching.
   - Authenticates to the configured container registry and publishes commit-specific and `latest` tags (with `VITE_API_BASE_URL=/api`).
3. **`deploy` (Deploy to AWS EC2)** *(runs on non-PR events, `production` environment)*:
   - Copies `docker-compose.prod.yml` to EC2 (`$DEPLOY_PATH`, default `/opt/roister`).
   - Connects to EC2 over SSH, logs into the configured container registry, sets `BACKEND_IMAGE` and `FRONTEND_IMAGE` to the exact commit tags, pulls images, starts `postgres`, runs `migrate`, and restarts `api`, `worker`, and `frontend` with `--remove-orphans`.
   - Polls `http://127.0.0.1/api/health` (up to 20 attempts × 3s), dumps container logs on failure, and runs `docker image prune -f` on success.
