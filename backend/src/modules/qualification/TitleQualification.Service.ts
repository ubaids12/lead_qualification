import {
  BatchStatus,
  ICPProcessingStatus,
  PrismaClient,
  ProcessingStage,
  ProcessingStatus,
  PromptApprovalStatus,
  PromptType,
  QualificationStatus,
} from '@prisma/client';
import { IAIProviderPlugin } from '../../plugins/contracts/IAIProviderPlugin';
import { QueueManager } from '../../shared/queue/QueueManager';
import { QUEUE_NAMES } from '../../workers/queues';
import { QualificationRunSummary } from './CompanyQualificationService';
import { titleQualificationResponseSchema } from './QualificationSchemas';

export class TitleQualificationService {
  constructor(
    private readonly prisma: PrismaClient,
    private readonly aiProviderPlugin: IAIProviderPlugin,
    private readonly batchSize: number,
    private readonly queueManager?: QueueManager,
    private readonly resolveAIProvider?: (campaignId: string) => Promise<IAIProviderPlugin>,
  ) {}

  public async qualifyTitles(campaignId: string): Promise<QualificationRunSummary> {
    const existingBatch = await this.prisma.processingBatch.findUnique({
      where: {
        campaignId_stage: { campaignId, stage: ProcessingStage.QUALIFYING_TITLES },
      },
    });

    if (existingBatch?.batchStatus === BatchStatus.COMPLETED) {
      return {
        campaignId,
        skipped: true,
        paused: false,
        processedCount: existingBatch.processedCount,
      };
    }

    const [icp, prompt] = await Promise.all([
      this.prisma.campaignICP.findUnique({ where: { campaignId } }),
      this.prisma.campaignPrompt.findUnique({
        where: { campaignId_promptType: { campaignId, promptType: PromptType.TITLE_FIT } },
      }),
    ]);

    if (!icp || icp.status !== ICPProcessingStatus.COMPLETED || !icp.structuredData) {
      throw new Error('Cannot qualify titles: ICP extraction is not completed');
    }

    if (!prompt || prompt.approvalStatus !== PromptApprovalStatus.APPROVED) {
      throw new Error('Cannot qualify titles: TITLE_FIT prompt is not approved');
    }

    const aiProvider = this.resolveAIProvider
      ? await this.resolveAIProvider(campaignId)
      : this.aiProviderPlugin;

    // Extract distinct normalized titles ONLY from leads belonging to company-fit companies
    await this.extractDistinctTitlesFromQualifiedCompanies(campaignId);

    const totalPending = await this.prisma.jobTitle.count({
      where: { campaignId, qualificationStatus: QualificationStatus.PENDING },
    });

    await this.markRunning(campaignId, existingBatch !== null, totalPending);

    let cursorId = existingBatch?.cursorId ?? null;
    let processedTotal = existingBatch?.processedCount ?? 0;

    try {
      while (true) {
        const state = await this.prisma.processingState.findUnique({
          where: { campaignId },
          select: { isPaused: true },
        });
        if (state?.isPaused) {
          await this.markPaused(campaignId, cursorId);
          return {
            campaignId,
            skipped: false,
            paused: true,
            processedCount: processedTotal,
          };
        }

        const batch = await this.prisma.jobTitle.findMany({
          where: {
            campaignId,
            qualificationStatus: QualificationStatus.PENDING,
            ...(cursorId ? { id: { gt: cursorId } } : {}),
          },
          select: {
            id: true,
            sampleRawTitle: true,
            normalizedTitle: true,
          },
          orderBy: { id: 'asc' },
          take: this.batchSize,
        });

        if (batch.length === 0) {
          break;
        }

        const aiResult = await this.evaluateBatchWithIsolation(
          prompt.content,
          icp.structuredData,
          batch.map((t) => ({
            titleId: t.id,
            title: t.sampleRawTitle,
            normalizedTitle: t.normalizedTitle,
          })),
          aiProvider,
        );

        const lastId = batch[batch.length - 1].id;
        cursorId = lastId;
        processedTotal += batch.length;

        await this.prisma.$transaction(async (tx) => {
          const now = new Date();
          for (const titleRow of batch) {
            const decision = aiResult.get(titleRow.id);
            if (decision) {
              await tx.jobTitle.update({
                where: { id: titleRow.id },
                data: {
                  qualificationStatus:
                    decision.decision === 'QUALIFIED'
                      ? QualificationStatus.QUALIFIED
                      : QualificationStatus.DISQUALIFIED,
                  qualificationReason: decision.reason.slice(0, 2000),
                  confidenceScore: decision.confidence,
                  promptVersion: prompt.version,
                  icpVersion: icp.schemaVersion,
                  qualifiedAt: now,
                },
              });
            } else {
              await tx.jobTitle.update({
                where: { id: titleRow.id },
                data: {
                  qualificationStatus: QualificationStatus.FAILED,
                  qualificationReason: 'AI response omitted or failed validation for this title',
                  promptVersion: prompt.version,
                  icpVersion: icp.schemaVersion,
                  qualifiedAt: now,
                },
              });
            }
          }

          await tx.processingBatch.update({
            where: {
              campaignId_stage: { campaignId, stage: ProcessingStage.QUALIFYING_TITLES },
            },
            data: {
              batchStatus: BatchStatus.RUNNING,
              processedCount: { increment: batch.length },
              cursorId: lastId,
            },
          });
        });

        aiResult.clear();
        batch.length = 0;
      }

      // Map title qualification decisions back to individual leads via SQL UPDATE
      await this.prisma.$transaction(async (tx) => {
        await tx.$executeRaw`
          UPDATE leads l
          SET "titleFitStatus" = jt."qualificationStatus",
              "updatedAt" = NOW()
          FROM job_titles jt
          WHERE l."campaignId" = jt."campaignId"
            AND l."normalizedTitle" = jt."normalizedTitle"
            AND l."campaignId" = ${campaignId}::uuid
            AND l."companyFitStatus" = 'QUALIFIED'
        `;

        // Leads with qualified companies but blank/missing job titles cannot pass title fit
        await tx.$executeRaw`
          UPDATE leads
          SET "titleFitStatus" = 'DISQUALIFIED',
              "updatedAt" = NOW()
          WHERE "campaignId" = ${campaignId}::uuid
            AND "companyFitStatus" = 'QUALIFIED'
            AND "normalizedTitle" IS NULL
        `;

        await tx.processingBatch.update({
          where: {
            campaignId_stage: { campaignId, stage: ProcessingStage.QUALIFYING_TITLES },
          },
          data: {
            batchStatus: BatchStatus.COMPLETED,
            completedAt: new Date(),
          },
        });

        await tx.campaign.update({
          where: { id: campaignId },
          data: { currentStage: ProcessingStage.RUNNING_POST_CHECKS },
        });

        await tx.processingState.updateMany({
          where: { campaignId },
          data: { currentStage: ProcessingStage.RUNNING_POST_CHECKS },
        });
      });

      if (this.queueManager?.isRunning()) {
        await this.queueManager.send(
          QUEUE_NAMES.POST_FIT_CHECKS,
          { campaignId },
          { singletonKey: `${campaignId}:post-checks` },
        );
      }

      return {
        campaignId,
        skipped: false,
        paused: false,
        processedCount: processedTotal,
      };
    } catch (error) {
      await this.markFailed(campaignId, (error as Error).message);
      throw error;
    }
  }

  private async extractDistinctTitlesFromQualifiedCompanies(campaignId: string): Promise<void> {
    await this.prisma.$executeRaw`
      INSERT INTO job_titles (id, "campaignId", "normalizedTitle", "sampleRawTitle", "updatedAt")
      SELECT
        gen_random_uuid(),
        ${campaignId}::uuid,
        l."normalizedTitle",
        MIN(COALESCE(l."jobTitle", l."normalizedTitle")),
        NOW()
      FROM leads l
      WHERE l."campaignId" = ${campaignId}::uuid
        AND l."companyFitStatus" = 'QUALIFIED'
        AND l."normalizedTitle" IS NOT NULL
      GROUP BY l."normalizedTitle"
      ON CONFLICT ("campaignId", "normalizedTitle") DO NOTHING
    `;
  }

  private async evaluateBatchWithIsolation(
    promptContent: string,
    icpData: unknown,
    titles: Array<{ titleId: string; title: string; normalizedTitle: string }>,
    aiProviderOverride?: IAIProviderPlugin,
  ): Promise<
    Map<
      string,
      { decision: 'QUALIFIED' | 'DISQUALIFIED'; reason: string; confidence: number }
    >
  > {
    const activeProvider = aiProviderOverride ?? this.aiProviderPlugin;
    const systemPrompt = `${promptContent}\n\nReturn ONLY valid JSON: { "results": [{ "titleId": "<id>", "decision": "QUALIFIED" | "DISQUALIFIED", "reason": "<concise explanation>", "confidence": 0.0-1.0 }] }`;
    const userPrompt = `Structured ICP:\n${JSON.stringify(icpData)}\n\nEvaluate these job titles:\n${JSON.stringify(titles)}`;

    try {
      const parsed = await activeProvider.generateStructuredJSON(
        systemPrompt,
        userPrompt,
        titleQualificationResponseSchema,
      );

      const validIds = new Set(titles.map((t) => t.titleId));
      const resultMap = new Map<
        string,
        { decision: 'QUALIFIED' | 'DISQUALIFIED'; reason: string; confidence: number }
      >();

      for (const item of parsed.results) {
        if (validIds.has(item.titleId) && !resultMap.has(item.titleId)) {
          resultMap.set(item.titleId, {
            decision: item.decision,
            reason: item.reason,
            confidence: item.confidence,
          });
        }
      }

      return resultMap;
    } catch (error) {
      if (titles.length > 1) {
        const mid = Math.floor(titles.length / 2);
        console.warn(
          `[TitleQualification] Batch of ${titles.length} failed (${(error as Error).message}); splitting into ${mid} + ${titles.length - mid}...`,
        );
        const [left, right] = await Promise.all([
          this.evaluateBatchWithIsolation(promptContent, icpData, titles.slice(0, mid), activeProvider),
          this.evaluateBatchWithIsolation(promptContent, icpData, titles.slice(mid), activeProvider),
        ]);
        for (const [k, v] of right.entries()) {
          left.set(k, v);
        }
        return left;
      }

      console.warn(
        `[TitleQualification] Isolating failed titleId=${titles[0]?.titleId}: ${(error as Error).message}`,
      );
      return new Map();
    }
  }

  private async markRunning(
    campaignId: string,
    isRetry: boolean,
    totalPending: number,
  ): Promise<void> {
    await this.prisma.$transaction(async (tx) => {
      await tx.processingBatch.upsert({
        where: {
          campaignId_stage: { campaignId, stage: ProcessingStage.QUALIFYING_TITLES },
        },
        create: {
          campaignId,
          stage: ProcessingStage.QUALIFYING_TITLES,
          batchStatus: BatchStatus.RUNNING,
          totalCount: totalPending,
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
          currentStage: ProcessingStage.QUALIFYING_TITLES,
          status: ProcessingStatus.RUNNING,
          lastError: null,
        },
      });
    });
  }

  private async markPaused(campaignId: string, cursorId: string | null): Promise<void> {
    await this.prisma.$transaction(async (tx) => {
      await tx.processingBatch.updateMany({
        where: { campaignId, stage: ProcessingStage.QUALIFYING_TITLES },
        data: {
          batchStatus: BatchStatus.PAUSED,
          ...(cursorId ? { cursorId } : {}),
        },
      });
      await tx.processingState.updateMany({
        where: { campaignId },
        data: {
          status: ProcessingStatus.PAUSED,
          pausedAtStage: ProcessingStage.QUALIFYING_TITLES,
        },
      });
    });
  }

  private async markFailed(campaignId: string, errorMessage: string): Promise<void> {
    const truncated = errorMessage.slice(0, 2000);
    await this.prisma.$transaction(async (tx) => {
      await tx.processingBatch.updateMany({
        where: { campaignId, stage: ProcessingStage.QUALIFYING_TITLES },
        data: { batchStatus: BatchStatus.FAILED, lastError: truncated },
      });
      await tx.processingState.updateMany({
        where: { campaignId },
        data: { status: ProcessingStatus.FAILED, lastError: truncated },
      });
    });
  }
}
