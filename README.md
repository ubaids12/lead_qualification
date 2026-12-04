# Roister — Lead List Qualification Platform

A modular-monolith B2B lead qualification platform built with TypeScript, Express, PostgreSQL (Prisma + `pg-boss`), S3/MinIO object storage, OpenAI/Gemini LLMs, and React. Designed to ingest large CSV prospect lists (~100MB+), deduplicate companies and job titles before LLM evaluation, apply deterministic post-fit checks, and stream qualified leads back to CSV.

---

## Architecture Overview

```text
┌─────────────────────────┐       Direct Presigned PUT / GET        ┌───────────────────────┐
│   React SPA (Vite)      │ ──────────────────────────────────────▶ │  MinIO / AWS S3       │
│   frontend/             │ ◀────────────────────────────────────── │  Object Storage       │
└───────────┬─────────────┘                                         └───────────▲───────────┘
            │ REST (/api/*)                                                     │ Stream Read/Write
            ▼                                                                   │
┌─────────────────────────┐       pg-boss (PostgreSQL)              ┌───────────┴───────────┐
│   API Server            │ ──────────────────────────────────────▶ │   Background Worker   │
│   backend/src/server.ts │                                         │   backend/src/worker.ts
└───────────┬─────────────┘                                         └───────────┬───────────┘
            │                                                                   │
            └───────────────────────────┬───────────────────────────────────────┘
                                        ▼
                            ┌───────────────────────┐
                            │   PostgreSQL 16       │
                            │   Prisma + pg-boss    │
                            └───────────────────────┘
```

- **Manual DI Composition Root:** [Container.ts](backend/src/container/Container.ts) wires repositories, services, validators, controllers, workers, and plugins (`IStoragePlugin`, `ICSVParserPlugin`, `IPDFProcessorPlugin`, `IAIProviderPlugin`) via [PluginRegistry.ts](backend/src/container/PluginRegistry.ts).
- **Independent Processes:** `api` (`dist/server.js`) and `worker` (`dist/worker.js`) run as separate processes with independent PostgreSQL connection pools (`API_DB_POOL_SIZE`, `WORKER_DB_POOL_SIZE`, `PGBOSS_POOL_SIZE`).

---

## Application Workflow

1. **Create Campaign:** User creates a campaign (`POST /api/campaigns`).
2. **Direct Upload:** Browser uploads Leads CSV and ICP PDF directly to MinIO/S3 via presigned URLs (single PUT or 5 MB multipart chunks) and notifies `/uploads/:fileId/complete`.
3. **CSV Ingestion (`LeadIngestionWorker`):** Streams the CSV from storage, validates/normalizes emails, deduplicates companies & job titles, records invalid/blank/duplicate rows in `ingestion_errors`, and batch-inserts leads with `ProcessingBatch` cursor tracking.
4. **ICP Extraction & Prompt Generation (`ICPExtractionWorker`):** Extracts PDF text, generates structured ICP JSON via OpenAI/Gemini, and seeds editable `COMPANY_FIT` and `TITLE_FIT` prompts.
5. **Prompt Review & Approval:** User inspects/edits prompts and approves both (`POST /api/campaigns/:id/prompts/approve`).
6. **Company-Fit Qualification (`CompanyQualificationWorker`):** Evaluates unique deduplicated `Company` records in bounded batches against the ICP and propagates decisions to their leads.
7. **Title-Fit Qualification (`TitleQualificationWorker`):** Evaluates unique normalized `JobTitle` records for company-qualified leads.
8. **Deterministic Post-Fit Checks (`PostFitCheckWorker`):** Flags personal email domains (`gmail.com`, etc., with company-domain exception), checks email-domain vs company-domain consistency, cleans names/company suffixes, and marks final `QUALIFIED` leads.
9. **Analytics & Results:** Server-side paginated/searchable/sortable leads (`GET /api/campaigns/:id/leads`) and SQL-aggregated funnel analytics (`GET /api/campaigns/:id/analytics`).
10. **Streaming CSV Export (`ExportWorker`):** Keyset-paginated export streamed via `fast-csv` directly to S3/MinIO, generating a presigned download URL and cleaning up expired exports hourly.

---

## Technology Stack

- **Backend:** Node.js `>=20`, TypeScript, Express, Prisma ORM, PostgreSQL 16, `pg-boss`, Zod, `fast-csv`, `unpdf`, `@aws-sdk/client-s3`, `openai`, `@google/genai`
- **Frontend:** React 19, React Router 7, TypeScript, Vite
- **Infrastructure:** Docker, PostgreSQL 16, MinIO (local S3-compatible) or AWS S3, Nginx (production SPA)

---

## Folder Structure

```text
roister-lead-generation/
├── backend/
│   ├── Dockerfile
│   ├── prisma/
│   │   ├── schema.prisma
│   │   └── migrations/
│   ├── src/
│   │   ├── config/          # Zod-validated AppConfig
│   │   ├── container/       # Container & PluginRegistry
│   │   ├── modules/         # campaign, upload, ingestion, icp, prompt, qualification, results, analytics, export
│   │   ├── plugins/         # contracts + ai, csv, pdf, storage implementations
│   │   ├── shared/          # database, errors, middleware, queue
│   │   ├── workers/         # pg-boss workers & WorkerManager
│   │   ├── app.ts           # Express app factory
│   │   ├── server.ts        # API entrypoint
│   │   └── worker.ts        # Worker entrypoint
│   └── tests/               # unit, integration, e2e, and 100MB benchmark
├── frontend/
│   ├── Dockerfile
│   ├── nginx.conf
│   └── src/
│       ├── api/             # Typed API clients
│       ├── components/      # AppLayout
│       ├── pages/           # CampaignListPage & campaign/* workflow steps
│       └── utils/           # Direct-to-storage multipart uploader
├── docker-compose.yml       # Local Postgres + MinIO
├── docker-compose.prod.yml  # Production stack (postgres, minio, migrate, api, worker, frontend)
└── .env.example
```

---

## Local Setup & Development

1. **Configure environment variables:**
   ```bash
   cp .env.example .env
   # Set OPENAI_API_KEY or GEMINI_API_KEY in .env
   ```

2. **Start PostgreSQL & MinIO:**
   ```bash
   docker compose up -d postgres minio
   ```

   The backend and frontend images are built separately:
   ```bash
   docker compose build backend
   docker compose build frontend
   ```
   Or build both with `docker compose build backend frontend`.

3. **Install dependencies, run migrations, and generate Prisma client:**
   ```bash
   cd backend
   npm install
   npx prisma migrate deploy
   npm run prisma:generate

   cd ../frontend
   npm install
   ```

4. **Start API, Worker, and Frontend (3 terminals):**
   ```bash
   # Terminal 1 — API (http://localhost:4000)
   cd backend && npm run dev:api

   # Terminal 2 — Background Workers
   cd backend && npm run dev:worker

   # Terminal 3 — Frontend (http://localhost:5173)
   cd frontend && npm run dev
   ```

---

## Environment Variables (`.env.example`)

| Variable | Description | Default |
|---|---|---|
| `NODE_ENV` | `development` \| `test` \| `production` | `development` |
| `PORT` | API HTTP port | `4000` |
| `CORS_ORIGIN` | Allowed frontend origin | `http://localhost:5173` |
| `DATABASE_URL` | PostgreSQL connection string | `postgresql://roister:...` |
| `API_DB_POOL_SIZE` / `WORKER_DB_POOL_SIZE` / `PGBOSS_POOL_SIZE` | Independent DB pool sizes | `10` / `10` / `5` |
| `STORAGE_PROVIDER` | `minio` or `s3` | `minio` |
| `MINIO_*` | Local MinIO endpoint, credentials, bucket, region | `http://localhost:9000` |
| `S3_*` | Production AWS S3 bucket, region, optional endpoint & keys | — |
| `MAX_CSV_SIZE_BYTES` / `MAX_PDF_SIZE_BYTES` | Upload size limits | `115343360` / `20971520` |
| `MULTIPART_CHUNK_SIZE_BYTES` / `UPLOAD_CONCURRENCY` | Direct upload chunking | `5242880` / `3` |
| `PRESIGNED_URL_TTL_SECONDS` | Presigned PUT/GET URL TTL | `900` |
| `AI_PROVIDER` | `openai`, `gemini`, or `groq` | `openai` |
| `OPENAI_API_KEY` / `OPENAI_MODEL` | OpenAI credentials & model | `gpt-4o-mini` |
| `GEMINI_API_KEY` / `GEMINI_MODEL` | Gemini credentials & model | `gemini-3.8-flash` |
| `GROQ_API_KEY` / `GROQ_MODEL` | Groq credentials & model | `qwen/qwen3.8-27b` |
| `INGESTION_BATCH_SIZE` / `INGESTION_CONCURRENCY` | CSV ingestion batching | `1000` / `2` |
| `COMPANY_QUAL_*` / `TITLE_QUAL_*` / `POST_CHECK_BATCH_SIZE` | Qualification batching & concurrency | `20/3`, `25/3`, `1000` |
| `VITE_API_BASE_URL` | Frontend API base path | `/api` |

---

## Testing & Benchmarking

```bash
cd backend

# Typecheck, lint, and build
npm run typecheck
npm run lint
npm run build

# Run all unit, integration, and E2E tests (requires Postgres running)
npm test

# Run ~100MB CSV streaming & normalization benchmark
npx tsx tests/benchmark-100mb.ts
```

---

## Production Deployment

1. Copy `.env.example` to `.env` and set production `DATABASE_URL` (or Postgres credentials), `CORS_ORIGIN`, `AI_PROVIDER` + API key, and `STORAGE_PROVIDER` (`s3` or `minio`).
2. Build and start the full production stack (runs `prisma migrate deploy` automatically before `api` and `worker` boot):
   ```bash
   docker compose -f docker-compose.prod.yml up -d --build
   ```
3. To scale workers independently:
   ```bash
   docker compose -f docker-compose.prod.yml up -d --scale worker=2
   ```
4. Verify health: `GET http://<host>/api/health`.

---

## Large CSV Strategy & Scalability

- **Direct-to-Storage Uploads:** Files never pass through Node.js; the browser uploads 5 MB multipart chunks directly to MinIO/S3.
- **Bounded-Memory Streaming:** Both `IngestionService` (`getObjectStream` + `fast-csv` + 1,000-row parameterized batch inserts) and `ExportService` (500-row keyset pagination + `fast-csv` piped to 5 MB S3 multipart `uploadStream`) keep heap usage flat regardless of file size.
- **Deduplicated LLM Calls:** Companies and job titles are normalized and deduplicated per campaign before calling the LLM, drastically reducing token usage and API calls.
- **SQL-Level Aggregations & Keyset/Indexed Pagination:** Analytics queries run entirely in PostgreSQL; results queries use composite indexes and enforce a `pageSize` cap of `100`.

---

## Known Limitations

- **Single-Tenant / No Auth:** Campaigns are isolated by `campaignId` UUID, but user authentication/RBAC is not included in this scope.
- **LLM Throughput:** Very large campaigns with tens of thousands of unique companies depend on external OpenAI/Gemini rate limits (mitigated by exponential backoff retries and batching).
- **Local Benchmark:** Execution in this workspace's macOS sandbox hit `SecItemCopyMatching failed -50` when invoking Node; run `npm test` and `npx tsx tests/benchmark-100mb.ts` in your local terminal to record environment-specific timings.
