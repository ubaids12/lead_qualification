-- CreateEnum
CREATE TYPE "IngestionErrorType" AS ENUM ('MALFORMED_CSV', 'BLANK_EMAIL', 'INVALID_EMAIL', 'DUPLICATE_EMAIL');

-- AlterTable
ALTER TABLE "processing_batches" ADD COLUMN     "duplicateCount" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "importedCount" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "malformedCount" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "rejectedCount" INTEGER NOT NULL DEFAULT 0;

-- CreateTable
CREATE TABLE "ingestion_errors" (
    "id" UUID NOT NULL,
    "campaignId" UUID NOT NULL,
    "rowNumber" INTEGER NOT NULL,
    "errorType" "IngestionErrorType" NOT NULL,
    "rawRow" JSONB,
    "errorMessage" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ingestion_errors_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "ingestion_errors_campaignId_rowNumber_idx" ON "ingestion_errors"("campaignId", "rowNumber");

-- CreateIndex
CREATE UNIQUE INDEX "processing_batches_campaignId_stage_key" ON "processing_batches"("campaignId", "stage");

-- AddForeignKey
ALTER TABLE "ingestion_errors" ADD CONSTRAINT "ingestion_errors_campaignId_fkey" FOREIGN KEY ("campaignId") REFERENCES "campaigns"("id") ON DELETE CASCADE ON UPDATE CASCADE;

