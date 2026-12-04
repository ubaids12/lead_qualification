-- CreateEnum
CREATE TYPE "ExportJobStatus" AS ENUM ('PENDING', 'PROCESSING', 'COMPLETED', 'FAILED');

-- CreateTable
CREATE TABLE "export_jobs" (
    "id" UUID NOT NULL,
    "campaignId" UUID NOT NULL,
    "status" "ExportJobStatus" NOT NULL DEFAULT 'PENDING',
    "qualifiedOnly" BOOLEAN NOT NULL DEFAULT true,
    "objectKey" VARCHAR(500),
    "filename" VARCHAR(255) NOT NULL,
    "rowCount" INTEGER NOT NULL DEFAULT 0,
    "sizeBytes" BIGINT NOT NULL DEFAULT 0,
    "errorMessage" TEXT,
    "expiresAt" TIMESTAMP(3),
    "completedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "export_jobs_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "leads_campaignId_companyFitStatus_titleFitStatus_idx" ON "leads"("campaignId", "companyFitStatus", "titleFitStatus");

-- CreateIndex
CREATE INDEX "leads_campaignId_postCheckStatus_idx" ON "leads"("campaignId", "postCheckStatus");

-- CreateIndex
CREATE INDEX "export_jobs_campaignId_createdAt_idx" ON "export_jobs"("campaignId", "createdAt");

-- CreateIndex
CREATE INDEX "export_jobs_expiresAt_idx" ON "export_jobs"("expiresAt");

-- AddForeignKey
ALTER TABLE "export_jobs" ADD CONSTRAINT "export_jobs_campaignId_fkey" FOREIGN KEY ("campaignId") REFERENCES "campaigns"("id") ON DELETE CASCADE ON UPDATE CASCADE;
