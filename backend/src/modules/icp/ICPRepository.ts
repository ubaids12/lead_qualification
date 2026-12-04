import {
  BatchStatus,
  CampaignICP,
  ICPProcessingStatus,
  Prisma,
  PrismaClient,
  ProcessingStage,
  ProcessingStatus,
} from '@prisma/client';
import { ICP_SCHEMA_VERSION, StructuredICPData } from './ICPSchema';

export class ICPRepository {
  constructor(private readonly prisma: PrismaClient) {}

  public async findByCampaignId(campaignId: string): Promise<CampaignICP | null> {
    return this.prisma.campaignICP.findUnique({
      where: { campaignId },
    });
  }

  public async markProcessing(campaignId: string): Promise<void> {
    await this.prisma.$transaction(async (tx) => {
      const existing = await tx.campaignICP.findUnique({ where: { campaignId } });
      await tx.campaignICP.upsert({
        where: { campaignId },
        create: {
          campaignId,
          status: ICPProcessingStatus.PROCESSING,
          schemaVersion: ICP_SCHEMA_VERSION,
        },
        update: {
          status: ICPProcessingStatus.PROCESSING,
          errorMessage: null,
        },
      });

      await tx.processingBatch.upsert({
        where: {
          campaignId_stage: {
            campaignId,
            stage: ProcessingStage.EXTRACTING_ICP,
          },
        },
        create: {
          campaignId,
          stage: ProcessingStage.EXTRACTING_ICP,
          batchStatus: BatchStatus.RUNNING,
          startedAt: new Date(),
        },
        update: {
          batchStatus: BatchStatus.RUNNING,
          lastError: null,
          ...(existing ? { retryCount: { increment: 1 } } : {}),
        },
      });
    });
  }

  public async markCompleted(
    campaignId: string,
    extractedText: string,
    structuredData: StructuredICPData,
  ): Promise<CampaignICP> {
    return this.prisma.$transaction(async (tx) => {
      const icp = await tx.campaignICP.upsert({
        where: { campaignId },
        create: {
          campaignId,
          extractedText,
          structuredData: structuredData as Prisma.InputJsonValue,
          schemaVersion: ICP_SCHEMA_VERSION,
          status: ICPProcessingStatus.COMPLETED,
        },
        update: {
          extractedText,
          structuredData: structuredData as Prisma.InputJsonValue,
          schemaVersion: ICP_SCHEMA_VERSION,
          status: ICPProcessingStatus.COMPLETED,
          errorMessage: null,
        },
      });

      await tx.processingBatch.upsert({
        where: {
          campaignId_stage: {
            campaignId,
            stage: ProcessingStage.EXTRACTING_ICP,
          },
        },
        create: {
          campaignId,
          stage: ProcessingStage.EXTRACTING_ICP,
          batchStatus: BatchStatus.COMPLETED,
          processedCount: 1,
          totalCount: 1,
          completedAt: new Date(),
        },
        update: {
          batchStatus: BatchStatus.COMPLETED,
          processedCount: 1,
          totalCount: 1,
          completedAt: new Date(),
        },
      });

      const ingestionBatch = await tx.processingBatch.findUnique({
        where: {
          campaignId_stage: {
            campaignId,
            stage: ProcessingStage.INGESTING,
          },
        },
        select: { batchStatus: true },
      });

      if (ingestionBatch?.batchStatus === BatchStatus.COMPLETED) {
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

      return icp;
    });
  }

  public async markFailed(campaignId: string, errorMessage: string): Promise<void> {
    const truncated = errorMessage.slice(0, 2000);
    await this.prisma.$transaction(async (tx) => {
      await tx.campaignICP.upsert({
        where: { campaignId },
        create: {
          campaignId,
          status: ICPProcessingStatus.FAILED,
          errorMessage: truncated,
        },
        update: {
          status: ICPProcessingStatus.FAILED,
          errorMessage: truncated,
        },
      });

      await tx.processingBatch.updateMany({
        where: { campaignId, stage: ProcessingStage.EXTRACTING_ICP },
        data: {
          batchStatus: BatchStatus.FAILED,
          lastError: truncated,
        },
      });
    });
  }
}
