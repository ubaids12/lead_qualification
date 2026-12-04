# Roister Lead Generation — Pipeline Architecture, Function Call Flow & Session Technical Improvements

This document details the complete end-to-end architecture of the Roister Lead Generation platform—from CSV and ICP PDF upload through LLM qualification, deterministic post-checks, and CSV export—along with every technical improvement implemented in this session.

---

## 1. System Topology & Decoupled Dependency Injection

The backend runs as **two independent Node.js processes** that share infrastructure implementations and PostgreSQL/MinIO/S3, but construct only the dependencies each process needs:

| Process | Entrypoint | Composition Root | Plugins Registered | Responsibility |
|---|---|---|---|---|
| **API Server** | `backend/src/server.ts` | `createApiContainer()` (`backend/src/container/createApiContainer.ts`) | `storage` only | Express HTTP routes (`buildApp(container)`), validation, presigned URL generation, campaign/prompt/analytics/results APIs, enqueueing jobs into `pg-boss` |
| **Worker** | `backend/src/worker.ts` | `createWorkerContainer()` (`backend/src/container/createWorkerContainer.ts`) | `storage`, `csvParser`, `pdfProcessor`, `aiProvider` | Consuming `pg-boss` queues via `WorkerManager.registerAll()`, streaming CSV ingestion, PDF/ICP extraction, LLM qualification, post-fit checks, and CSV export |

### Shared Infrastructure (`InfraContainer`)
- File: `backend/src/container/InfraContainer.ts`
- Manages `AppConfig`, `PrismaClientManager` (separate `apiDbPoolSize` / `workerDbPoolSize`), `QueueManager` (`pg-boss`), and `PluginRegistry`.
- `initialize()` connects PostgreSQL, starts `pg-boss`, and configures MinIO bucket CORS—with automatic rollback cleanup if any step fails partway.
- `shutdown()` gracefully stops `pg-boss`, disconnects Prisma, and destroys storage clients on `SIGINT` / `SIGTERM`.

### Feature-Level Module Factories
Each domain constructs its own Repository, Validator, Service, and Controller/Worker from explicit typed dependencies:
- `createCampaignModule()` (`backend/src/modules/campaign/campaign.Module.ts`)
- `createUploadModule()` (`backend/src/modules/upload/upload.Module.ts`)
- `createPromptModule()` (`backend/src/modules/prompt/prompt.Module.ts`)
- `createICPModule()` (`backend/src/modules/icp/icp.Module.ts`)
- `createIngestionModule()` (`backend/src/modules/ingestion/ingestion.Module.ts`)
- `createQualificationApiModule()` & `createQualificationWorkerModule()` (`backend/src/modules/qualification/qualification.Module.ts`)
- `createResultsModule()` (`backend/src/modules/results/results.Module.ts`)
- `createAnalyticsModule()` (`backend/src/modules/analytics/analytics.Module.ts`)
- `createExportApiModule()` & `createExportWorkerModule()` (`backend/src/modules/export/export.Module.ts`)

---

## 2. End-to-End Pipeline & Function Invocation Flow

### Stage 1: Direct-to-Object-Storage Upload (CSV & ICP PDF)
**Technical Concept**: Presigned URLs (`SINGLE_PUT` for files ≤ 5 MB such as ICP PDFs; `MULTIPART` 5 MB chunks for large CSVs up to 110 MB) let the browser upload files directly to MinIO/S3 without buffering 100+ MB through the Node.js API server.

1. **Init Upload**:
   - `POST /api/campaigns/:id/uploads/init` → `UploadController.initUpload()` (`backend/src/modules/upload/Upload.Controller.ts`)
   - Validates filename/extension/content-type/max size via `UploadValidator.validateInit()` (`backend/src/modules/upload/UploadValidator.ts`).
   - Calls `UploadService.initUpload()` (`backend/src/modules/upload/Upload.Service.ts`):
     - If `LEADS_CSV` and `sizeBytes > multipartChunkSizeBytes`: calls `storagePlugin.createMultipartUpload()` + `storagePlugin.getPresignedPartUrls()`.
     - Otherwise: calls `storagePlugin.getPresignedPutUrl()`.
     - Inserts a `PENDING` record in `uploaded_files` via `UploadRepository`.
2. **Browser Direct Upload**:
   - Frontend `directUpload.ts` (`frontend/src/utils/directUpload.ts`) uploads chunks/object directly to MinIO/S3 using the presigned URLs.
3. **Complete Upload & Enqueue Worker Job**:
   - `POST /api/campaigns/:id/uploads/:fileId/complete` → `UploadController.completeUpload()` → `UploadService.completeUpload()`
   - Verifies object existence/size via `storagePlugin.headObject()` (or `completeMultipartUpload()` for multipart).
   - Marks `uploaded_files` as `UPLOADED` and pushes a job onto `pg-boss`:
     - For `LEADS_CSV`: `QUEUE_NAMES.LEAD_INGESTION` (`{ campaignId, fileId, objectKey }`)
     - For `ICP_PDF`: `QUEUE_NAMES.ICP_EXTRACTION` (`{ campaignId, fileId, objectKey }`)

---

### Stage 2: Streaming CSV Ingestion & Normalization
**Technical Concept**: Node.js `Readable` stream + `fast-csv` streaming parser + bounded batch writes (`INGESTION_BATCH_SIZE=1000`) + cursor checkpointing keep memory usage flat even for 100+ MB CSVs.

1. **Worker Invocation**:
   - `LeadIngestionWorker.register()` (`backend/src/workers/LeadIngestionWorker.ts`) consumes `QUEUE_NAMES.LEAD_INGESTION` and calls `IngestionService.ingestCampaignCSV(campaignId, objectKey)` (`backend/src/modules/ingestion/Ingestion.Service.ts`).
2. **Streaming & Normalization**:
   - Reads `stream = await storagePlugin.getObjectStream(objectKey)` and iterates `for await (const row of csvParserPlugin.parseStream(stream))`.
   - Each row is normalized by `LeadNormalizer.normalizeRow(rowNumber, rawData)` (`backend/src/modules/ingestion/LeadNormalizer.ts`):
     - **Email**: Picks from `email`, `email_address`, `email address`, `work_email`, `work email`, `email_business`, `email business`, `business_email`, `business email`, `e-mail`; trims & lowercases; rejects blank/invalid emails into `ingestion_errors`.
     - **Job Title**: `normalizeTitle()` trims, lowercases, and collapses whitespace (`"  VP   of Sales "` → `"vp of sales"`).
     - **Company & Domain Deduplication**: `normalizeDomain()` strips `http(s)://`, `www.`, paths, and falls back to the corporate email domain (ignoring free providers like `gmail.com`). `normalizeCompanyName()` strips legal suffixes (`Inc`, `LLC`, `Ltd`, `Corp`, etc.) and builds a deduplication key (`domain:<domain>` or `name:<normalizedName>`).
3. **Batch DB Persistence**:
   - Every 1,000 rows, `IngestionService` calls `ParameterizedBatchWriter.writeBatch(campaignId, batch)` (`backend/src/modules/ingestion/ParameterizedBatchWriter.ts`):
     - Upserts unique companies into `companies` (`ON CONFLICT ("campaignId", "normalizedKey")`).
     - Bulk-inserts deduplicated leads into `leads` (`createMany(..., { skipDuplicates: true })`).
     - Inserts rejected/malformed/duplicate rows into `ingestion_errors`.
     - Upserts progress (`processedCount`, `importedCount`, `rejectedCount`, `duplicateCount`, `cursorId`) into `processing_batches` (`stage = INGESTING`).

---

### Stage 3: ICP Extraction & Prompt Generation
**Technical Concept**: PDF text extraction (`unpdf`) + structured LLM JSON output validated by Zod (`structuredICPSchema`), followed by deterministic template prompt generation and human-in-the-loop prompt approval.

1. **Worker Invocation**:
   - `ICPExtractionWorker.register()` (`backend/src/workers/ICPExtractionWorker.ts`) consumes `QUEUE_NAMES.ICP_EXTRACTION` and calls `ICPService.extractICP(campaignId, objectKey)` (`backend/src/modules/icp/ICP.Service.ts`).
2. **Extraction & Prompt Synthesis**:
   - Downloads the PDF stream from MinIO/S3, converts to buffer, and calls `pdfProcessorPlugin.extractText(buffer)`.
   - Calls `aiProviderPlugin.generateStructuredJSON(ICP_SYSTEM_PROMPT, userPrompt, structuredICPSchema)` to extract `summary`, `targetIndustries`, `companySizes`, `geographies`, `targetTitles`, `excludedCriteria`, and `keySignals`.
   - Saves into `campaign_icps`, advances stage to `AWAITING_PROMPT_REVIEW`, and calls `PromptService.generateDefaultPromptsFromICP()` (`backend/src/modules/prompt/Prompt.Service.ts`) to create `COMPANY_FIT` and `TITLE_FIT` prompts in `campaign_prompts`.
3. **Review & Approval**:
   - User reviews/edits/approves prompts via `POST /api/campaigns/:id/prompts/approve` (`PromptController` → `PromptService`).

---

### Stage 4: Qualification Pipeline (Company Fit → Title Fit → Post-Fit Checks)

1. **Triggering Qualification**:
   - `POST /api/campaigns/:id/qualify` → `QualificationController.qualify()` → `QualificationOrchestrationService.startQualification(campaignId)` (`backend/src/modules/qualification/QualificationOrchestrationService.ts`).
   - Verifies `INGESTING` and ICP are `COMPLETED` and both `COMPANY_FIT` & `TITLE_FIT` prompts are `APPROVED`.
   - Sets campaign stage to `QUALIFYING_COMPANIES` and enqueues `QUEUE_NAMES.COMPANY_QUALIFICATION`.

2. **Company Fit (`CompanyQualificationService`)**:
   - **Worker**: `CompanyQualificationWorker` (`backend/src/workers/CompanyQualificationWorker.ts`) → `CompanyQualificationService.qualifyCompanies(campaignId)` (`backend/src/modules/qualification/CompanyQualificationService.ts`).
   - **Read Batch**: `prisma.company.findMany()` fetches `PENDING` companies with `id > cursorId`, `take: batchSize` (`COMPANY_QUAL_BATCH_SIZE`).
   - **LLM Evaluation**: `evaluateBatchWithIsolation()` calls `aiProviderPlugin.generateStructuredJSON(..., companyQualificationResponseSchema)`.
   - **Write Back (Per Batch)**: Inside `prisma.$transaction`:
     - Updates each `companies` row (`qualificationStatus`, `qualificationReason`, `confidenceScore`, `promptVersion`, `icpVersion`, `qualifiedAt`).
     - Immediately syncs `leads."companyFitStatus"` from `companies."qualificationStatus"` for that batch so live analytics and results reflect progress after every batch.
     - Increments `processing_batches.processedCount` and updates `cursorId`.
   - **Transition**: Once complete (or when stopped mid-way via `POST /stop-company-fit`), marks `QUALIFYING_COMPANIES` `COMPLETED` and enqueues `QUEUE_NAMES.TITLE_QUALIFICATION`.

3. **Title Fit (`TitleQualificationService`)**:
   - **Worker**: `TitleQualificationWorker` (`backend/src/workers/TitleQualificationWorker.ts`) → `TitleQualificationService.qualifyTitles(campaignId)` (`backend/src/modules/qualification/TitleQualification.Service.ts`).
   - **Deduplication**: `extractDistinctTitlesFromQualifiedCompanies()` runs `INSERT INTO job_titles ... SELECT ... FROM leads WHERE companyFitStatus = 'QUALIFIED' AND normalizedTitle IS NOT NULL GROUP BY normalizedTitle ON CONFLICT DO NOTHING`. Only titles belonging to **qualified** companies are ever sent to the LLM.
   - **Read Batch / LLM / Write Back**: Loops over `PENDING` rows in `job_titles` (`id > cursorId`, `take: batchSize`), calls `evaluateBatchWithIsolation()`, updates `job_titles` and `processing_batches`.
   - **Propagate & Transition**: Copies `job_titles."qualificationStatus"` to `leads."titleFitStatus"` via SQL `UPDATE`, marks blank titles `DISQUALIFIED`, marks `QUALIFYING_TITLES` `COMPLETED`, and enqueues `QUEUE_NAMES.POST_FIT_CHECKS`.

4. **Deterministic Post-Fit Checks (`PostFitCheckService`)**:
   - **Worker**: `PostFitCheckWorker` (`backend/src/workers/PostFitCheckWorker.ts`) → `PostFitCheckService.runPostChecks(campaignId)` (`backend/src/modules/qualification/PostFitCheck.Service.ts`).
   - **Scope**: Runs **only** on leads where `companyFitStatus = 'QUALIFIED'`, `titleFitStatus = 'QUALIFIED'`, and `postCheckStatus = 'PENDING'`.
   - **Checks**: `evaluateLeadDeterministically()` flags personal email domains (`PERSONAL_EMAIL_DOMAINS`) and email-domain vs. company-domain mismatches (`DOMAIN_MISMATCH`), and computes `cleanedFirstName`, `cleanedLastName`, `cleanedCompanyName`.
   - **Completion**: Updates checked leads (`PASSED`/`FAILED`, `processingStatus = QUALIFIED | DISQUALIFIED`) and bulk-marks all remaining leads (`companyFitStatus <> 'QUALIFIED' OR titleFitStatus <> 'QUALIFIED'`) as `processingStatus = 'DISQUALIFIED'` in a single SQL `UPDATE`, then marks the campaign `COMPLETED`.

---

### Stage 5: Streaming CSV Export
- `POST /api/campaigns/:id/exports` → `ExportController.create()` → `ExportService.requestExport()` (`backend/src/modules/export/ExportService.ts`) enqueues `QUEUE_NAMES.CSV_EXPORT`.
- `ExportWorker` (`backend/src/workers/ExportWorker.ts`) calls `ExportService.processExport()`: keyset-paginates `leads` (`findLeadsBatchKeyset`), formats rows through `fast-csv` into a `PassThrough` stream with backpressure (`once(csvFormatter, 'drain')`), uploads directly to MinIO/S3, and returns a presigned download URL.

---

## 3. Database Tables Used

| Table | Purpose in Pipeline |
|---|---|
| `campaigns` | Campaign metadata, `status` (`DRAFT`, `ACTIVE`, `PAUSED`, `COMPLETED`), and `currentStage` |
| `processing_states` | Tracks live `status`, `isPaused`, `pausedAtStage`, `currentStage`, and `lastError` |
| `uploaded_files` | Tracks `LEADS_CSV` and `ICP_PDF` object keys, multipart `uploadId`, size, and `UPLOADED` status |
| `campaign_icps` | Stores extracted raw PDF text and Zod-validated `structuredData` JSON |
| `campaign_prompts` | Stores versioned `COMPANY_FIT` and `TITLE_FIT` prompts and `APPROVED` status |
| `companies` | Deduplicated companies per campaign (`normalizedKey`), metadata, and AI `qualificationStatus` |
| `job_titles` | Deduplicated normalized titles extracted from qualified companies' leads, with AI `qualificationStatus` |
| `leads` | Deduplicated lead records (`normalizedEmail`), FK to `companies`, `companyFitStatus`, `titleFitStatus`, `postCheckStatus`, cleaned names, and final `processingStatus` |
| `ingestion_errors` | Bad CSV rows (`BLANK_EMAIL`, `INVALID_EMAIL`, `DUPLICATE_EMAIL`, `MALFORMED_CSV`) |
| `processing_batches` | Per-stage checkpoint (`processedCount`, `importedCount`, `rejectedCount`, `duplicateCount`, `cursorId`, `batchStatus`, `lastError`) |
| `export_jobs` | Async CSV export status, `objectKey`, `rowCount`, `sizeBytes`, and expiration |
| `pgboss.*` | Internal `pg-boss` PostgreSQL queue tables for reliable job delivery & retries |

---

## 4. Technical Improvements Implemented in This Session

### A. Decoupled Feature-Level Dependency Injection
- Removed the monolithic `Container.ts` and split composition into [`InfraContainer.ts`](file:///Users/apple/Documents/roister-lead-generation/backend/src/container/InfraContainer.ts), [`createApiContainer.ts`](file:///Users/apple/Documents/roister-lead-generation/backend/src/container/createApiContainer.ts), and [`createWorkerContainer.ts`](file:///Users/apple/Documents/roister-lead-generation/backend/src/container/createWorkerContainer.ts).
- Introduced feature-level `*.Module.ts` factories so routers only receive constructed controllers and workers only receive required worker services/plugins.

### B. 110 MB CSV Upload Limit & `Email Business` Support
- Increased `MAX_CSV_SIZE_BYTES` to `115343360` bytes (110 MB) in [`AppConfig.ts`](file:///Users/apple/Documents/roister-lead-generation/backend/src/config/AppConfig.ts), `.env`, `.env.example`, and `README.md`.
- Updated [`LeadNormalizer.ts`](file:///Users/apple/Documents/roister-lead-generation/backend/src/modules/ingestion/LeadNormalizer.ts) to recognize `Email Business` / `email_business` / `business email` / `email address` / `work email` headers so CSVs using `Email Business` are ingested rather than dropped as `BLANK_EMAIL`.

### C. Multi-Key / Multi-Model / Cross-Provider AI Failover, Cooldowns & Rate-Limit Pacing
- **Provider Pool & Failover** ([`FallbackAIProviderPlugin.ts`](file:///Users/apple/Documents/roister-lead-generation/backend/src/plugins/ai/FallbackAIProviderPlugin.ts)):
  - Accepts an ordered list of `{ provider, apiKey, model }` targets built from `AI_PROVIDER`, `AI_FALLBACK_PROVIDERS`, and comma-separated keys/models in `AppConfig.ts` and `InfraContainer.ts`.
  - Underlying plugins (`CloudflareProviderPlugin`, `GroqProviderPlugin`, `GeminiProviderPlugin`, `OpenAIProviderPlugin`) run with `maxRetries: 0` when inside the pool so rate-limit errors fail over immediately in milliseconds instead of sleeping on the failing key.
- **Cloudflare Workers AI** ([`CloudflareProviderPlugin.ts`](file:///Users/apple/Documents/roister-lead-generation/backend/src/plugins/ai/CloudflareProviderPlugin.ts)):
  - Integrated Cloudflare Workers AI (`CLOUDFLARE_ACCOUNT_ID`, `CLOUDFLARE_API_TOKEN`, `CLOUDFLARE_MODEL`) as first priority (`AI_PROVIDER=cloudflare`, `AI_FALLBACK_PROVIDERS=cloudflare,groq,gemini,openai`).
- **Cooldowns**:
  - On `429`, `5xx`, `401`/`403`, `404`, `413`, or `400` `max_tokens`/`context_window` errors, the failing target enters cooldown (`retry-after` / parsed `try again in Xs` duration, `AI_RATE_LIMIT_COOLDOWN_MS` default 60s, or 1 hour for daily/auth/quota errors) and requests immediately route to the next healthy target.
  - If all targets are temporarily throttled/cooling down within `maxWaitMs` (90s), the plugin sleeps until the earliest target is ready and resumes.
- **RPS / RPM / TPM Pacing**:
  - Sliding-window tracking enforces optional `AI_MAX_REQUESTS_PER_SECOND`, `AI_MAX_REQUESTS_PER_MINUTE`, and `AI_MAX_TOKENS_PER_MINUTE` caps per target, shifting traffic to the next target when a budget is reached.

### D. Batch Schema Validation Resilience (Failover + Recursive Bisection)
- Updated `FallbackAIProviderPlugin.ts` to fail over to other targets on `AIResponseValidationError` instead of aborting the batch on the first malformed response.
- Added recursive batch bisection in `CompanyQualificationService.evaluateBatchWithIsolation()` and `TitleQualificationService.evaluateBatchWithIsolation()`: if a batch fails validation across providers (e.g., due to output truncation), it splits in half (`N -> N/2 + N/2`), and if a single item still fails, isolates only that item as `FAILED` so the campaign never halts mid-way.

### E. Mid-Way Company Fit Stop-to-Title-Fit & Live Analytics Filtering
- **Per-Batch Lead Sync**: `CompanyQualificationService.qualifyCompanies()` now syncs `leads."companyFitStatus"` inside every batch transaction instead of waiting until all companies finish.
- **Stop Mid-Way**: Added `QualificationOrchestrationService.stopCompanyFitAndRunTitles()` (`POST /api/campaigns/:id/stop-company-fit`) and the **Stop Company Fit & Run Title Fit** button in `ProcessingStepPage.tsx` so users can stop Company Fit early and immediately run Title Fit on all companies evaluated so far.
- **Live Analytics & Filters**: Updated `ResultsStepPage.tsx` with 3-second live polling while qualification is active and Company Fit quick-filter buttons (`All`, `Company Fit`, `Company No-Fit`, `Pending`, `Failed`).

### F. Post-Fit Checks Scoping
- Updated [`PostFitCheck.Service.ts`](file:///Users/apple/Documents/roister-lead-generation/backend/src/modules/qualification/PostFitCheck.Service.ts) so deterministic post-checks run **only** on leads that passed both Company Fit and Title Fit (`companyFitStatus = QUALIFIED` and `titleFitStatus = QUALIFIED`), and remaining leads are bulk-marked `DISQUALIFIED` in one SQL `UPDATE`.

### G. Batch Memory Cleanup & Column Projection
- **Ingestion** (`Ingestion.Service.ts`): Clears `leadsBuffer` and `errorsBuffer` after both intermediate and final batch writes and destroys the storage `Readable` stream in `finally`.
- **Qualification** (`CompanyQualificationService.ts`, `TitleQualification.Service.ts`): Uses explicit `select` projections to avoid loading unused text columns, and calls `aiResult.clear()` + `batch.length = 0` after each batch transaction.
- **Post-Checks** (`PostFitCheck.Service.ts`): Replaced full `Lead` fetch (`include`) with a minimal `select` (omitting the large `rawData` JSON column) and clears `batch.length = 0` after each transaction.

### H. Retry / Resume Failed or Stuck Stages
- Added `QualificationOrchestrationService.retryStuckOrFailedStage()` (`POST /api/campaigns/:id/retry`) and the **Retry Failed Stage** / **Resume Stuck Stage** button in `ProcessingStepPage.tsx`, allowing failed or stuck stages to resume cleanly from their last saved `cursorId` without re-processing completed items.
