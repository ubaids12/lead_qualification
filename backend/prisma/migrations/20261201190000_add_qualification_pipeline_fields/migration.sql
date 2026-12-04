-- AlterTable
ALTER TABLE "companies" ADD COLUMN     "icpVersion" INTEGER,
ADD COLUMN     "promptVersion" INTEGER;

-- AlterTable
ALTER TABLE "leads" ADD COLUMN     "cleanedCompanyName" VARCHAR(255),
ADD COLUMN     "cleanedFirstName" VARCHAR(120),
ADD COLUMN     "cleanedLastName" VARCHAR(120),
ADD COLUMN     "postCheckFailureReasons" JSONB;

-- CreateTable
CREATE TABLE "job_titles" (
    "id" UUID NOT NULL,
    "campaignId" UUID NOT NULL,
    "normalizedTitle" VARCHAR(255) NOT NULL,
    "sampleRawTitle" VARCHAR(255) NOT NULL,
    "qualificationStatus" "QualificationStatus" NOT NULL DEFAULT 'PENDING',
    "qualificationReason" TEXT,
    "confidenceScore" DOUBLE PRECISION,
    "promptVersion" INTEGER,
    "icpVersion" INTEGER,
    "qualifiedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "job_titles_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "job_titles_campaignId_qualificationStatus_id_idx" ON "job_titles"("campaignId", "qualificationStatus", "id");

-- CreateIndex
CREATE UNIQUE INDEX "job_titles_campaignId_normalizedTitle_key" ON "job_titles"("campaignId", "normalizedTitle");

-- AddForeignKey
ALTER TABLE "job_titles" ADD CONSTRAINT "job_titles_campaignId_fkey" FOREIGN KEY ("campaignId") REFERENCES "campaigns"("id") ON DELETE CASCADE ON UPDATE CASCADE;

