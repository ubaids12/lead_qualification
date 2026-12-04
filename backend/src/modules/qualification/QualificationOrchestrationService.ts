import {
  BatchStatus,
  CampaignStatus,
  FileType,
  ICPProcessingStatus,
  PrismaClient,
  ProcessingStage,
  ProcessingStatus,
  PromptApprovalStatus,
  PromptType,
  UploadStatus,
} from '@prisma/client';
import { ConflictError, NotFoundError } from '../../shared/errors/AppError';
import { QueueManager } from '../../shared/queue/QueueManager';
import { QUEUE_NAMES } from '../../workers/queues';

export interface BatchProgressDTO {
  stage: ProcessingStage;
  status: BatchStatus;
  processedCount: number;
  importedCount: number;
  rejectedCount: number;
  duplicateCount: number;
  malformedCount: number;
  totalCount: number;
  retryCount: number;
  cursorId: string | null;
  lastError: string | null;
  startedAt: string | null;
  completedAt: string | null;
  updatedAt: string;
}

export interface CampaignProgressResponseDTO {
  campaignId: string;
  campaignStatus: CampaignStatus;
  currentStage: ProcessingStage;
  isPaused: boolean;
  pausedAtStage: ProcessingStage | null;
  batches: BatchProgressDTO[];
}

export class QualificationOrchestrationService {
  constructor(
    private readonly prisma: PrismaClient,
    private readonly queueManager: QueueManager,
  ) {}

  public async startQualification(campaignId: string): Promise<{ status: string; stage: ProcessingStage }> {
    const campaign = await this.prisma.campaign.findUnique({ where: { id: campaignId } });
    if (!campaign) {
      throw new NotFoundError(`Campaign with ID "${campaignId}" not found`);
    }

    const [icp, prompts, ingestionBatch] = await Promise.all([
      this.prisma.campaignICP.findUnique({ where: { campaignId } }),
      this.prisma.campaignPrompt.findMany({ where: { campaignId } }),
      this.prisma.processingBatch.findUnique({
        where: { campaignId_stage: { campaignId, stage: ProcessingStage.INGESTING } },
      }),
    ]);

    if (!ingestionBatch || ingestionBatch.batchStatus !== BatchStatus.COMPLETED) {
      throw new ConflictError('Lead CSV ingestion must be completed before starting qualification');
    }

    if (!icp || icp.status !== ICPProcessingStatus.COMPLETED) {
      throw new ConflictError('ICP extraction must be completed before starting qualification');
    }

    const companyApproved = prompts.some(
      (p) =>
        p.promptType === PromptType.COMPANY_FIT &&
        p.approvalStatus === PromptApprovalStatus.APPROVED,
    );
    const titleApproved = prompts.some(
      (p) =>
        p.promptType === PromptType.TITLE_FIT &&
        p.approvalStatus === PromptApprovalStatus.APPROVED,
    );

    if (!companyApproved || !titleApproved) {
      throw new ConflictError('Both COMPANY_FIT and TITLE_FIT prompts must be approved first');
    }

    await this.prisma.$transaction(async (tx) => {
      await tx.campaign.update({
        where: { id: campaignId },
        data: {
          status: CampaignStatus.ACTIVE,
          currentStage: ProcessingStage.QUALIFYING_COMPANIES,
        },
      });
      await tx.processingState.updateMany({
        where: { campaignId },
        data: {
          currentStage: ProcessingStage.QUALIFYING_COMPANIES,
          status: ProcessingStatus.RUNNING,
          isPaused: false,
          pausedAtStage: null,
          lastError: null,
        },
      });
    });

    if (this.queueManager.isRunning()) {
      await this.queueManager.send(
        QUEUE_NAMES.COMPANY_QUALIFICATION,
        { campaignId },
        { singletonKey: `${campaignId}:companies` },
      );
    }

    return {
      status: 'STARTED',
      stage: ProcessingStage.QUALIFYING_COMPANIES,
    };
  }

  public async pauseCampaign(campaignId: string): Promise<{ status: CampaignStatus; pausedAtStage: ProcessingStage }> {
    const campaign = await this.prisma.campaign.findUnique({ where: { id: campaignId } });
    if (!campaign) {
      throw new NotFoundError(`Campaign with ID "${campaignId}" not found`);
    }

    if (campaign.status === CampaignStatus.COMPLETED) {
      throw new ConflictError('Cannot pause a completed campaign');
    }

    await this.prisma.$transaction(async (tx) => {
      await tx.campaign.update({
        where: { id: campaignId },
        data: { status: CampaignStatus.PAUSED },
      });
      await tx.processingState.updateMany({
        where: { campaignId },
        data: {
          isPaused: true,
          status: ProcessingStatus.PAUSED,
          pausedAtStage: campaign.currentStage,
        },
      });
    });

    return {
      status: CampaignStatus.PAUSED,
      pausedAtStage: campaign.currentStage,
    };
  }

  public async resumeCampaign(campaignId: string): Promise<{ status: CampaignStatus; resumedStage: ProcessingStage }> {
    const [campaign, state] = await Promise.all([
      this.prisma.campaign.findUnique({ where: { id: campaignId } }),
      this.prisma.processingState.findUnique({ where: { campaignId } }),
    ]);

    if (!campaign) {
      throw new NotFoundError(`Campaign with ID "${campaignId}" not found`);
    }

    if (campaign.status !== CampaignStatus.PAUSED) {
      throw new ConflictError('Only a paused campaign can be resumed');
    }

    const stageToResume = state?.pausedAtStage ?? campaign.currentStage;

    await this.prisma.$transaction(async (tx) => {
      await tx.campaign.update({
        where: { id: campaignId },
        data: {
          status: CampaignStatus.ACTIVE,
          currentStage: stageToResume,
        },
      });
      await tx.processingState.updateMany({
        where: { campaignId },
        data: {
          isPaused: false,
          status: ProcessingStatus.RUNNING,
          pausedAtStage: null,
          currentStage: stageToResume,
          lastError: null,
        },
      });
    });

    if (this.queueManager.isRunning()) {
      const queueName = this.queueForStage(stageToResume);
      if (queueName) {
        await this.queueManager.send(queueName, { campaignId });
      }
    }

    return {
      status: CampaignStatus.ACTIVE,
      resumedStage: stageToResume,
    };
  }

  public async stopCompanyFitAndRunTitles(
    campaignId: string,
  ): Promise<{ status: CampaignStatus; stage: ProcessingStage }> {
    const campaign = await this.prisma.campaign.findUnique({ where: { id: campaignId } });
    if (!campaign) {
      throw new NotFoundError(`Campaign with ID "${campaignId}" not found`);
    }

    if (campaign.currentStage !== ProcessingStage.QUALIFYING_COMPANIES) {
      throw new ConflictError(
        'Company qualification can only be stopped mid-way during the QUALIFYING_COMPANIES stage',
      );
    }

    await this.prisma.$transaction(async (tx) => {
      await tx.$executeRaw`
        UPDATE leads l
        SET "companyFitStatus" = c."qualificationStatus",
            "updatedAt" = NOW()
        FROM companies c
        WHERE l."companyId" = c.id
          AND l."campaignId" = ${campaignId}::uuid
          AND c."qualificationStatus" <> 'PENDING'
      `;

      await tx.processingBatch.updateMany({
        where: { campaignId, stage: ProcessingStage.QUALIFYING_COMPANIES },
        data: {
          batchStatus: BatchStatus.COMPLETED,
          completedAt: new Date(),
        },
      });

      await tx.campaign.update({
        where: { id: campaignId },
        data: {
          status: CampaignStatus.ACTIVE,
          currentStage: ProcessingStage.QUALIFYING_TITLES,
        },
      });

      await tx.processingState.updateMany({
        where: { campaignId },
        data: {
          isPaused: false,
          status: ProcessingStatus.RUNNING,
          pausedAtStage: null,
          currentStage: ProcessingStage.QUALIFYING_TITLES,
          lastError: null,
        },
      });
    });

    if (this.queueManager.isRunning()) {
      await this.queueManager.send(
        QUEUE_NAMES.TITLE_QUALIFICATION,
        { campaignId },
        { singletonKey: `${campaignId}:titles` },
      );
    }

    return {
      status: CampaignStatus.ACTIVE,
      stage: ProcessingStage.QUALIFYING_TITLES,
    };
  }

  public async retryStuckOrFailedStage(
    campaignId: string,
  ): Promise<{ status: CampaignStatus; stage: ProcessingStage }> {
    const [campaign, batches] = await Promise.all([
      this.prisma.campaign.findUnique({ where: { id: campaignId } }),
      this.prisma.processingBatch.findMany({ where: { campaignId } }),
    ]);

    if (!campaign) {
      throw new NotFoundError(`Campaign with ID "${campaignId}" not found`);
    }

    if (campaign.status === CampaignStatus.COMPLETED || campaign.currentStage === ProcessingStage.COMPLETED) {
      throw new ConflictError('Campaign is already completed');
    }

    const failedBatch = batches.find((b) => b.batchStatus === BatchStatus.FAILED);
    const targetStage = failedBatch?.stage ?? campaign.currentStage;

    if (
      targetStage === ProcessingStage.EXTRACTING_ICP ||
      targetStage === ProcessingStage.INGESTING
    ) {
      const fileType =
        targetStage === ProcessingStage.EXTRACTING_ICP ? FileType.ICP_PDF : FileType.LEADS_CSV;
      const uploadedFile = await this.prisma.uploadedFile.findFirst({
        where: { campaignId, fileType, uploadStatus: UploadStatus.UPLOADED },
        orderBy: { createdAt: 'desc' },
      });

      if (!uploadedFile) {
        throw new ConflictError(
          `No uploaded ${fileType === FileType.ICP_PDF ? 'ICP PDF' : 'leads CSV'} found to retry stage "${targetStage}"`,
        );
      }

      await this.prisma.$transaction(async (tx) => {
        await tx.processingBatch.updateMany({
          where: { campaignId, stage: targetStage },
          data: {
            batchStatus: BatchStatus.RUNNING,
            lastError: null,
          },
        });

        if (targetStage === ProcessingStage.EXTRACTING_ICP) {
          await tx.campaignICP.updateMany({
            where: { campaignId },
            data: {
              status: ICPProcessingStatus.PROCESSING,
              errorMessage: null,
            },
          });
        }

        await tx.campaign.update({
          where: { id: campaignId },
          data: { currentStage: targetStage },
        });

        await tx.processingState.updateMany({
          where: { campaignId },
          data: {
            isPaused: false,
            status: ProcessingStatus.RUNNING,
            pausedAtStage: null,
            currentStage: targetStage,
            lastError: null,
          },
        });
      });

      if (this.queueManager.isRunning()) {
        const preQualQueue =
          targetStage === ProcessingStage.EXTRACTING_ICP
            ? QUEUE_NAMES.ICP_EXTRACTION
            : QUEUE_NAMES.LEAD_INGESTION;
        await this.queueManager.send(preQualQueue, {
          campaignId,
          fileId: uploadedFile.id,
          objectKey: uploadedFile.objectKey,
        });
      }

      return {
        status: campaign.status,
        stage: targetStage,
      };
    }

    const queueName = this.queueForStage(targetStage);

    if (!queueName) {
      throw new ConflictError(`Stage "${targetStage}" cannot be retried via qualification queue`);
    }

    await this.prisma.$transaction(async (tx) => {
      await tx.processingBatch.updateMany({
        where: { campaignId, stage: targetStage },
        data: {
          batchStatus: BatchStatus.RUNNING,
          lastError: null,
        },
      });

      await tx.campaign.update({
        where: { id: campaignId },
        data: {
          status: CampaignStatus.ACTIVE,
          currentStage: targetStage,
        },
      });

      await tx.processingState.updateMany({
        where: { campaignId },
        data: {
          isPaused: false,
          status: ProcessingStatus.RUNNING,
          pausedAtStage: null,
          currentStage: targetStage,
          lastError: null,
        },
      });
    });

    if (this.queueManager.isRunning()) {
      await this.queueManager.send(queueName, { campaignId });
    }

    return {
      status: CampaignStatus.ACTIVE,
      stage: targetStage,
    };
  }

  public async getProgress(campaignId: string): Promise<CampaignProgressResponseDTO> {
    const [campaign, state, batches] = await Promise.all([
      this.prisma.campaign.findUnique({ where: { id: campaignId } }),
      this.prisma.processingState.findUnique({ where: { campaignId } }),
      this.prisma.processingBatch.findMany({
        where: { campaignId },
        orderBy: { createdAt: 'asc' },
      }),
    ]);

    if (!campaign) {
      throw new NotFoundError(`Campaign with ID "${campaignId}" not found`);
    }

    return {
      campaignId: campaign.id,
      campaignStatus: campaign.status,
      currentStage: campaign.currentStage,
      isPaused: state?.isPaused ?? false,
      pausedAtStage: state?.pausedAtStage ?? null,
      batches: batches.map((b) => ({
        stage: b.stage,
        status: b.batchStatus,
        processedCount: b.processedCount,
        importedCount: b.importedCount,
        rejectedCount: b.rejectedCount,
        duplicateCount: b.duplicateCount,
        malformedCount: b.malformedCount,
        totalCount: b.totalCount,
        retryCount: b.retryCount,
        cursorId: b.cursorId,
        lastError: b.lastError,
        startedAt: b.startedAt?.toISOString() ?? null,
        completedAt: b.completedAt?.toISOString() ?? null,
        updatedAt: b.updatedAt.toISOString(),
      })),
    };
  }

  private queueForStage(stage: ProcessingStage): string | null {
    switch (stage) {
      case ProcessingStage.QUALIFYING_COMPANIES:
        return QUEUE_NAMES.COMPANY_QUALIFICATION;
      case ProcessingStage.QUALIFYING_TITLES:
        return QUEUE_NAMES.TITLE_QUALIFICATION;
      case ProcessingStage.RUNNING_POST_CHECKS:
        return QUEUE_NAMES.POST_FIT_CHECKS;
      default:
        return null;
    }
  }
}
