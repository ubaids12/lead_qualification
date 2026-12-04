import {
  BatchStatus,
  IngestionErrorType,
  LeadProcessingStatus,
  Prisma,
  PrismaClient,
  ProcessingStage,
} from '@prisma/client';
import { BatchWriteResult, ILeadBatchWriter, IngestionBatchInput } from './ILeadBatchWriter';
import { NormalizedCompanyInput, NormalizedLeadInput } from './LeadNormalizer';

export class ParameterizedBatchWriter implements ILeadBatchWriter {
  constructor(private readonly prisma: PrismaClient) {}

  public async writeBatch(
    campaignId: string,
    batch: IngestionBatchInput,
  ): Promise<BatchWriteResult> {
    return this.prisma.$transaction(async (tx) => {
      const companyIdByKey = await this.upsertCompanies(tx, campaignId, batch.leads);

      const seenBatchEmails = new Set<string>();
      const uniqueBatchLeads: NormalizedLeadInput[] = [];
      const batchErrors = [...batch.errors];
      let intraBatchDuplicates = 0;

      for (const lead of batch.leads) {
        if (seenBatchEmails.has(lead.normalizedEmail)) {
          intraBatchDuplicates += 1;
          batchErrors.push({
            rowNumber: lead.rowNumber,
            errorType: IngestionErrorType.DUPLICATE_EMAIL,
            rawRow: lead.rawData,
            errorMessage: `Duplicate email in batch: ${lead.normalizedEmail}`,
          });
          continue;
        }
        seenBatchEmails.add(lead.normalizedEmail);
        uniqueBatchLeads.push(lead);
      }

      let importedCount = 0;
      if (uniqueBatchLeads.length > 0) {
        const result = await tx.lead.createMany({
          data: uniqueBatchLeads.map((lead) => ({
            campaignId,
            companyId: lead.company ? (companyIdByKey.get(lead.company.normalizedKey) ?? null) : null,
            email: lead.email,
            normalizedEmail: lead.normalizedEmail,
            firstName: lead.firstName,
            lastName: lead.lastName,
            jobTitle: lead.jobTitle,
            normalizedTitle: lead.normalizedTitle,
            rawData: lead.rawData as Prisma.InputJsonValue,
            rowNumber: lead.rowNumber,
            processingStatus: LeadProcessingStatus.INGESTED,
          })),
          skipDuplicates: true,
        });
        importedCount = result.count;
      }

      const dbDuplicates = uniqueBatchLeads.length - importedCount;
      const duplicateCount = intraBatchDuplicates + dbDuplicates;

      if (batchErrors.length > 0) {
        await tx.ingestionError.createMany({
          data: batchErrors.map((err) => ({
            campaignId,
            rowNumber: err.rowNumber,
            errorType: err.errorType,
            rawRow: err.rawRow as Prisma.InputJsonValue,
            errorMessage: err.errorMessage,
          })),
        });
      }

      await tx.processingBatch.upsert({
        where: {
          campaignId_stage: {
            campaignId,
            stage: ProcessingStage.INGESTING,
          },
        },
        create: {
          campaignId,
          stage: ProcessingStage.INGESTING,
          batchStatus: BatchStatus.RUNNING,
          processedCount: batch.processedInBatch,
          importedCount,
          rejectedCount: batch.rejectedCount,
          duplicateCount,
          malformedCount: batch.malformedCount,
          cursorId: String(batch.lastRowNumber),
          startedAt: new Date(),
        },
        update: {
          batchStatus: BatchStatus.RUNNING,
          processedCount: { increment: batch.processedInBatch },
          importedCount: { increment: importedCount },
          rejectedCount: { increment: batch.rejectedCount },
          duplicateCount: { increment: duplicateCount },
          malformedCount: { increment: batch.malformedCount },
          cursorId: String(batch.lastRowNumber),
        },
      });

      return { importedCount, duplicateCount };
    });
  }

  private async upsertCompanies(
    tx: Prisma.TransactionClient,
    campaignId: string,
    leads: NormalizedLeadInput[],
  ): Promise<Map<string, string>> {
    const companyMap = new Map<string, NormalizedCompanyInput>();
    for (const lead of leads) {
      if (lead.company && !companyMap.has(lead.company.normalizedKey)) {
        companyMap.set(lead.company.normalizedKey, lead.company);
      }
    }

    const uniqueCompanies = Array.from(companyMap.values());
    if (uniqueCompanies.length === 0) {
      return new Map();
    }

    await tx.company.createMany({
      data: uniqueCompanies.map((c) => ({
        campaignId,
        normalizedKey: c.normalizedKey,
        normalizedName: c.normalizedName,
        rawName: c.rawName,
        domain: c.domain,
        industry: c.industry,
        employeeCountRaw: c.employeeCountRaw,
      })),
      skipDuplicates: true,
    });

    const persisted = await tx.company.findMany({
      where: {
        campaignId,
        normalizedKey: { in: uniqueCompanies.map((c) => c.normalizedKey) },
      },
      select: { id: true, normalizedKey: true },
    });

    return new Map(persisted.map((c) => [c.normalizedKey, c.id]));
  }
}
