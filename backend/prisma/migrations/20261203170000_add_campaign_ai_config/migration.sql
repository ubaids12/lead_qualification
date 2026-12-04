-- AlterTable
ALTER TABLE "campaigns" ADD COLUMN IF NOT EXISTS "aiConfig" JSONB;
