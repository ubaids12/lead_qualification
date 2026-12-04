-- AlterEnum
ALTER TYPE "UploadStatus" ADD VALUE 'ABORTED';

-- AlterTable
ALTER TABLE "uploaded_files" ADD COLUMN     "etag" VARCHAR(255),
ADD COLUMN     "isMultipart" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "uploadId" VARCHAR(255);
