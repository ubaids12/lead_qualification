-- CreateEnum
CREATE TYPE "CampaignStatus" AS ENUM ('DRAFT', 'ACTIVE', 'PAUSED', 'COMPLETED', 'FAILED');

-- CreateEnum
CREATE TYPE "ProcessingStage" AS ENUM ('CREATED', 'UPLOADED', 'INGESTING', 'EXTRACTING_ICP', 'AWAITING_PROMPT_REVIEW', 'QUALIFYING_COMPANIES', 'QUALIFYING_TITLES', 'RUNNING_POST_CHECKS', 'EXPORTING', 'COMPLETED');

-- CreateEnum
CREATE TYPE "ProcessingStatus" AS ENUM ('IDLE', 'RUNNING', 'PAUSED', 'COMPLETED', 'FAILED');

-- CreateEnum
CREATE TYPE "BatchStatus" AS ENUM ('PENDING', 'RUNNING', 'PAUSED', 'COMPLETED', 'FAILED');

-- CreateEnum
CREATE TYPE "FileType" AS ENUM ('LEADS_CSV', 'ICP_PDF', 'EXPORT_CSV');

-- CreateEnum
CREATE TYPE "StorageProvider" AS ENUM ('MINIO', 'S3');

-- CreateEnum
CREATE TYPE "UploadStatus" AS ENUM ('PENDING', 'UPLOADED', 'FAILED');

-- CreateEnum
CREATE TYPE "ICPProcessingStatus" AS ENUM ('PENDING', 'PROCESSING', 'COMPLETED', 'FAILED');

-- CreateEnum
CREATE TYPE "PromptType" AS ENUM ('COMPANY_FIT', 'TITLE_FIT');

-- CreateEnum
CREATE TYPE "PromptApprovalStatus" AS ENUM ('DRAFT', 'APPROVED');

-- CreateEnum
CREATE TYPE "QualificationStatus" AS ENUM ('PENDING', 'QUALIFIED', 'DISQUALIFIED', 'FAILED');

-- CreateEnum
CREATE TYPE "LeadProcessingStatus" AS ENUM ('PENDING', 'INGESTED', 'QUALIFIED', 'DISQUALIFIED', 'FAILED');

-- CreateEnum
CREATE TYPE "PostCheckStatus" AS ENUM ('PENDING', 'PASSED', 'FAILED');

-- CreateTable
CREATE TABLE "campaigns" (
    "id" UUID NOT NULL,
    "name" VARCHAR(200) NOT NULL,
    "description" TEXT,
    "organizationId" VARCHAR(100),
    "status" "CampaignStatus" NOT NULL DEFAULT 'DRAFT',
    "currentStage" "ProcessingStage" NOT NULL DEFAULT 'CREATED',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "campaigns_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "uploaded_files" (
    "id" UUID NOT NULL,
    "campaignId" UUID NOT NULL,
    "fileType" "FileType" NOT NULL,
    "storageProvider" "StorageProvider" NOT NULL,
    "bucket" VARCHAR(120) NOT NULL,
    "objectKey" VARCHAR(500) NOT NULL,
    "filename" VARCHAR(255) NOT NULL,
    "contentType" VARCHAR(120) NOT NULL,
    "sizeBytes" BIGINT NOT NULL DEFAULT 0,
    "uploadStatus" "UploadStatus" NOT NULL DEFAULT 'PENDING',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "uploaded_files_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "campaign_icps" (
    "id" UUID NOT NULL,
    "campaignId" UUID NOT NULL,
    "extractedText" TEXT,
    "structuredData" JSONB,
    "schemaVersion" INTEGER NOT NULL DEFAULT 1,
    "status" "ICPProcessingStatus" NOT NULL DEFAULT 'PENDING',
    "errorMessage" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "campaign_icps_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "campaign_prompts" (
    "id" UUID NOT NULL,
    "campaignId" UUID NOT NULL,
    "promptType" "PromptType" NOT NULL,
    "content" TEXT NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 1,
    "approvalStatus" "PromptApprovalStatus" NOT NULL DEFAULT 'DRAFT',
    "approvedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "campaign_prompts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "companies" (
    "id" UUID NOT NULL,
    "campaignId" UUID NOT NULL,
    "normalizedKey" VARCHAR(255) NOT NULL,
    "normalizedName" VARCHAR(255) NOT NULL,
    "rawName" VARCHAR(255) NOT NULL,
    "domain" VARCHAR(255),
    "industry" VARCHAR(150),
    "employeeCountRaw" VARCHAR(60),
    "attributes" JSONB,
    "qualificationStatus" "QualificationStatus" NOT NULL DEFAULT 'PENDING',
    "qualificationReason" TEXT,
    "confidenceScore" DOUBLE PRECISION,
    "qualifiedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "companies_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "leads" (
    "id" UUID NOT NULL,
    "campaignId" UUID NOT NULL,
    "companyId" UUID,
    "email" VARCHAR(320) NOT NULL,
    "normalizedEmail" VARCHAR(320) NOT NULL,
    "firstName" VARCHAR(120),
    "lastName" VARCHAR(120),
    "jobTitle" VARCHAR(255),
    "normalizedTitle" VARCHAR(255),
    "rawData" JSONB,
    "rowNumber" INTEGER NOT NULL,
    "processingStatus" "LeadProcessingStatus" NOT NULL DEFAULT 'PENDING',
    "companyFitStatus" "QualificationStatus" NOT NULL DEFAULT 'PENDING',
    "titleFitStatus" "QualificationStatus" NOT NULL DEFAULT 'PENDING',
    "postCheckStatus" "PostCheckStatus" NOT NULL DEFAULT 'PENDING',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "leads_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "processing_states" (
    "id" UUID NOT NULL,
    "campaignId" UUID NOT NULL,
    "currentStage" "ProcessingStage" NOT NULL DEFAULT 'CREATED',
    "status" "ProcessingStatus" NOT NULL DEFAULT 'IDLE',
    "isPaused" BOOLEAN NOT NULL DEFAULT false,
    "pausedAtStage" "ProcessingStage",
    "startedAt" TIMESTAMP(3),
    "completedAt" TIMESTAMP(3),
    "lastError" TEXT,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "processing_states_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "processing_batches" (
    "id" UUID NOT NULL,
    "campaignId" UUID NOT NULL,
    "stage" "ProcessingStage" NOT NULL,
    "batchStatus" "BatchStatus" NOT NULL DEFAULT 'PENDING',
    "processedCount" INTEGER NOT NULL DEFAULT 0,
    "totalCount" INTEGER NOT NULL DEFAULT 0,
    "retryCount" INTEGER NOT NULL DEFAULT 0,
    "cursorId" VARCHAR(255),
    "lastError" TEXT,
    "startedAt" TIMESTAMP(3),
    "completedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "processing_batches_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "campaigns_status_createdAt_idx" ON "campaigns"("status", "createdAt");

-- CreateIndex
CREATE INDEX "campaigns_organizationId_createdAt_idx" ON "campaigns"("organizationId", "createdAt");

-- CreateIndex
CREATE INDEX "campaigns_createdAt_idx" ON "campaigns"("createdAt");

-- CreateIndex
CREATE INDEX "uploaded_files_campaignId_fileType_idx" ON "uploaded_files"("campaignId", "fileType");

-- CreateIndex
CREATE UNIQUE INDEX "campaign_icps_campaignId_key" ON "campaign_icps"("campaignId");

-- CreateIndex
CREATE UNIQUE INDEX "campaign_prompts_campaignId_promptType_key" ON "campaign_prompts"("campaignId", "promptType");

-- CreateIndex
CREATE INDEX "companies_campaignId_qualificationStatus_id_idx" ON "companies"("campaignId", "qualificationStatus", "id");

-- CreateIndex
CREATE UNIQUE INDEX "companies_campaignId_normalizedKey_key" ON "companies"("campaignId", "normalizedKey");

-- CreateIndex
CREATE INDEX "leads_campaignId_companyId_idx" ON "leads"("campaignId", "companyId");

-- CreateIndex
CREATE INDEX "leads_campaignId_normalizedTitle_idx" ON "leads"("campaignId", "normalizedTitle");

-- CreateIndex
CREATE INDEX "leads_campaignId_processingStatus_id_idx" ON "leads"("campaignId", "processingStatus", "id");

-- CreateIndex
CREATE UNIQUE INDEX "leads_campaignId_normalizedEmail_key" ON "leads"("campaignId", "normalizedEmail");

-- CreateIndex
CREATE UNIQUE INDEX "processing_states_campaignId_key" ON "processing_states"("campaignId");

-- CreateIndex
CREATE INDEX "processing_batches_campaignId_stage_batchStatus_idx" ON "processing_batches"("campaignId", "stage", "batchStatus");

-- AddForeignKey
ALTER TABLE "uploaded_files" ADD CONSTRAINT "uploaded_files_campaignId_fkey" FOREIGN KEY ("campaignId") REFERENCES "campaigns"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "campaign_icps" ADD CONSTRAINT "campaign_icps_campaignId_fkey" FOREIGN KEY ("campaignId") REFERENCES "campaigns"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "campaign_prompts" ADD CONSTRAINT "campaign_prompts_campaignId_fkey" FOREIGN KEY ("campaignId") REFERENCES "campaigns"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "companies" ADD CONSTRAINT "companies_campaignId_fkey" FOREIGN KEY ("campaignId") REFERENCES "campaigns"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "leads" ADD CONSTRAINT "leads_campaignId_fkey" FOREIGN KEY ("campaignId") REFERENCES "campaigns"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "leads" ADD CONSTRAINT "leads_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "companies"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "processing_states" ADD CONSTRAINT "processing_states_campaignId_fkey" FOREIGN KEY ("campaignId") REFERENCES "campaigns"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "processing_batches" ADD CONSTRAINT "processing_batches_campaignId_fkey" FOREIGN KEY ("campaignId") REFERENCES "campaigns"("id") ON DELETE CASCADE ON UPDATE CASCADE;
