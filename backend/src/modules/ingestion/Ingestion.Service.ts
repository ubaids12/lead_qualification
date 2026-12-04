import {
  BatchStatus,
  ICPProcessingStatus,
  IngestionErrorType,
  PrismaClient,
  ProcessingStage,
  ProcessingStatus,
} from '@prisma/client';
import { ICSVParserPlugin } from '../../plugins/contracts/ICSVParserPlugin';
import { IStoragePlugin } from '../../plugins/contracts/IStoragePlugin';
import { ILeadBatchWriter, IngestionErrorInput } from './ILeadBatchWriter';
import { LeadNormalizer, NormalizedLeadInput } from './LeadNormalizer';

export interface IngestionSummary {
  campaignId: string;
  skipped: boolean;
  processedCount: number;
  importedCount: number;
  rejectedCount: number;
  duplicateCount: number;
  malformedCount: number;
}

export class IngestionService {
  constructor(
    private readonly prisma: PrismaClient,
    private readonly storagePlugin: IStoragePlugin,
    private readonly csvParserPlugin: ICSVParserPlugin,
    private readonly leadNormalizer: LeadNormalizer,
    private readonly batchWriter: ILeadBatchWriter,
    private readonly batchSize: number,
  ) {}

  public async ingestCampaignCSV(
    campaignId: string,
    objectKey: string,
  ): Promise<IngestionSummary> {
    const existingBatch = await this.prisma.processingBatch.findUnique({
      where: {
        campaignId_stage: {
          campaignId,
          stage: ProcessingStage.INGESTING,
        },
      },
    });

    if (existingBatch?.batchStatus === BatchStatus.COMPLETED) {
      return {
        campaignId,
        skipped: true,
        processedCount: existingBatch.processedCount,
        importedCount: existingBatch.importedCount,
        rejectedCount: existingBatch.rejectedCount,
        duplicateCount: existingBatch.duplicateCount,
        malformedCount: existingBatch.malformedCount,
      };
    }

    const resumeAfterRow = existingBatch?.cursorId ? Number.parseInt(existingBatch.cursorId, 10) || 0 : 0;

    await this.markRunning(campaignId, existingBatch !== null);

    let leadsBuffer: NormalizedLeadInput[] = [];
    let errorsBuffer: IngestionErrorInput[] = [];
    let malformedInBatch = 0;
    let rejectedInBatch = 0;
    let processedInBatch = 0;
    let lastRowNumber = resumeAfterRow;

    let stream: Awaited<ReturnType<IStoragePlugin['getObjectStream']>> | null = null;

    try {
      stream = await this.storagePlugin.getObjectStream(objectKey);

      for await (const row of this.csvParserPlugin.parseStream(stream)) {
        if (row.rowNumber <= resumeAfterRow) {
          continue;
        }

        lastRowNumber = row.rowNumber;
        processedInBatch += 1;

        if (row.isMalformed) {
          malformedInBatch += 1;
          errorsBuffer.push({
            rowNumber: row.rowNumber,
            errorType: IngestionErrorType.MALFORMED_CSV,
            rawRow: row.data,
            errorMessage: row.errorMessage ?? 'Malformed CSV row',
          });
        } else {
          const normalized = this.leadNormalizer.normalizeRow(row.rowNumber, row.data);
          if (normalized.ok) {
            leadsBuffer.push(normalized.lead);
          } else {
            rejectedInBatch += 1;
            errorsBuffer.push({
              rowNumber: row.rowNumber,
              errorType: normalized.errorType,
              rawRow: row.data,
              errorMessage: normalized.errorMessage,
            });
          }
        }

        if (processedInBatch >= this.batchSize) {
          await this.batchWriter.writeBatch(campaignId, {
            leads: leadsBuffer,
            errors: errorsBuffer,
            malformedCount: malformedInBatch,
            rejectedCount: rejectedInBatch,
            processedInBatch,
            lastRowNumber,
          });
          leadsBuffer = [];
          errorsBuffer = [];
          malformedInBatch = 0;
          rejectedInBatch = 0;
          processedInBatch = 0;
        }
      }

      if (processedInBatch > 0) {
        await this.batchWriter.writeBatch(campaignId, {
          leads: leadsBuffer,
          errors: errorsBuffer,
          malformedCount: malformedInBatch,
          rejectedCount: rejectedInBatch,
          processedInBatch,
          lastRowNumber,
        });
        leadsBuffer = [];
        errorsBuffer = [];
      }

      const finalBatch = await this.markCompleted(campaignId, lastRowNumber);
      return {
        campaignId,
        skipped: false,
        processedCount: finalBatch.processedCount,
        importedCount: finalBatch.importedCount,
        rejectedCount: finalBatch.rejectedCount,
        duplicateCount: finalBatch.duplicateCount,
        malformedCount: finalBatch.malformedCount,
      };
    } catch (error) {
      await this.markFailed(campaignId, (error as Error).message);
      throw error;
    } finally {
      leadsBuffer = [];
      errorsBuffer = [];
      stream?.destroy();
    }
  }

  private async markRunning(campaignId: string, isRetry: boolean): Promise<void> {
    await this.prisma.$transaction(async (tx) => {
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
          startedAt: new Date(),
        },
        update: {
          batchStatus: BatchStatus.RUNNING,
          lastError: null,
          ...(isRetry ? { retryCount: { increment: 1 } } : {}),
        },
      });

      await tx.processingState.updateMany({
        where: { campaignId },
        data: {
          status: ProcessingStatus.RUNNING,
          startedAt: new Date(),
          lastError: null,
        },
      });
    });
  }

  private async markCompleted(campaignId: string, totalCount: number) {
    return this.prisma.$transaction(async (tx) => {
      const batch = await tx.processingBatch.upsert({
        where: {
          campaignId_stage: {
            campaignId,
            stage: ProcessingStage.INGESTING,
          },
        },
        create: {
          campaignId,
          stage: ProcessingStage.INGESTING,
          batchStatus: BatchStatus.COMPLETED,
          totalCount,
          completedAt: new Date(),
        },
        update: {
          batchStatus: BatchStatus.COMPLETED,
          totalCount,
          completedAt: new Date(),
        },
      });

      const icp = await tx.campaignICP.findUnique({
        where: { campaignId },
        select: { status: true },
      });

      if (icp?.status === ICPProcessingStatus.COMPLETED) {
        await tx.campaign.update({
          where: { id: campaignId },
          data: { currentStage: ProcessingStage.AWAITING_PROMPT_REVIEW },
        });
        await tx.processingState.updateMany({
          where: { campaignId },
          data: {
            currentStage: ProcessingStage.AWAITING_PROMPT_REVIEW,
            status: ProcessingStatus.IDLE,
          },
        });
      }

      return batch;
    });
  }

  private async markFailed(campaignId: string, errorMessage: string): Promise<void> {
    await this.prisma.$transaction(async (tx) => {
      await tx.processingBatch.updateMany({
        where: { campaignId, stage: ProcessingStage.INGESTING },
        data: {
          batchStatus: BatchStatus.FAILED,
          lastError: errorMessage.slice(0, 2000),
        },
      });
      await tx.processingState.updateMany({
        where: { campaignId },
        data: {
          status: ProcessingStatus.FAILED,
          lastError: errorMessage.slice(0, 2000),
        },
      });
    });
  }
}
