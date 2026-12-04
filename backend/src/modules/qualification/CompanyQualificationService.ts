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
import { createSalvageableCompanyBatchSchema } from './QualificationSchemas';

export interface QualificationRunSummary {
  campaignId: string;
  skipped: boolean;
  paused: boolean;
  processedCount: number;
}

export class CompanyQualificationService {
  constructor(
    private readonly prisma: PrismaClient,
    private readonly aiProviderPlugin: IAIProviderPlugin,
    private readonly batchSize: number,
    private readonly queueManager?: QueueManager,
    private readonly resolveAIProvider?: (campaignId: string) => Promise<IAIProviderPlugin>,
  ) {}

  public async qualifyCompanies(campaignId: string): Promise<QualificationRunSummary> {
    const existingBatch = await this.prisma.processingBatch.findUnique({
      where: {
        campaignId_stage: { campaignId, stage: ProcessingStage.QUALIFYING_COMPANIES },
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
        where: { campaignId_promptType: { campaignId, promptType: PromptType.COMPANY_FIT } },
      }),
    ]);

    if (!icp || icp.status !== ICPProcessingStatus.COMPLETED || !icp.structuredData) {
      throw new Error('Cannot qualify companies: ICP extraction is not completed');
    }

    if (!prompt || prompt.approvalStatus !== PromptApprovalStatus.APPROVED) {
      throw new Error('Cannot qualify companies: COMPANY_FIT prompt is not approved');
    }

    const aiProvider = this.resolveAIProvider
      ? await this.resolveAIProvider(campaignId)
      : this.aiProviderPlugin;

    // Reset any previously FAILED companies to PENDING so retries re-evaluate them cleanly
    const resetResult = await this.prisma.company.updateMany({
      where: { campaignId, qualificationStatus: QualificationStatus.FAILED },
      data: {
        qualificationStatus: QualificationStatus.PENDING,
        qualificationReason: null,
        confidenceScore: null,
        qualifiedAt: null,
      },
    });
    if (resetResult.count > 0) {
      console.log(
        `[CompanyQualification] Reset ${resetResult.count} previously FAILED companies to PENDING for retry (campaignId=${campaignId})`,
      );
    }

    const totalPending = await this.prisma.company.count({
      where: { campaignId, qualificationStatus: QualificationStatus.PENDING },
    });

    await this.markRunning(campaignId, existingBatch !== null, totalPending);

    let cursorId = existingBatch?.cursorId ?? null;
    let processedTotal = 0;

    try {
      while (true) {
        const [state, currentBatch] = await Promise.all([
          this.prisma.processingState.findUnique({
            where: { campaignId },
            select: { isPaused: true },
          }),
          this.prisma.processingBatch.findUnique({
            where: {
              campaignId_stage: { campaignId, stage: ProcessingStage.QUALIFYING_COMPANIES },
            },
            select: { batchStatus: true },
          }),
        ]);
        if (currentBatch?.batchStatus === BatchStatus.COMPLETED) {
          return {
            campaignId,
            skipped: false,
            paused: false,
            processedCount: processedTotal,
          };
        }
        if (state?.isPaused) {
          await this.markPaused(campaignId, cursorId);
          return {
            campaignId,
            skipped: false,
            paused: true,
            processedCount: processedTotal,
          };
        }

        const batch = await this.prisma.company.findMany({
          where: {
            campaignId,
            qualificationStatus: QualificationStatus.PENDING,
          },
          select: {
            id: true,
            rawName: true,
            domain: true,
            industry: true,
            employeeCountRaw: true,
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
          batch.map((c) => ({
            companyId: c.id,
            name: c.rawName,
            domain: c.domain,
            industry: c.industry,
            employeeCount: c.employeeCountRaw,
          })),
          aiProvider,
        );

        const lastId = batch[batch.length - 1].id;
        cursorId = lastId;
        processedTotal += batch.length;

        await this.prisma.$transaction(async (tx) => {
          const now = new Date();
          for (const company of batch) {
            const decision = aiResult.get(company.id);
            if (decision) {
              await tx.company.update({
                where: { id: company.id },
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
              await tx.company.update({
                where: { id: company.id },
                data: {
                  qualificationStatus: QualificationStatus.FAILED,
                  qualificationReason: 'AI response omitted or failed validation for this company',
                  promptVersion: prompt.version,
                  icpVersion: icp.schemaVersion,
                  qualifiedAt: now,
                },
              });
            }
          }

          const batchIds = batch.map((c) => c.id);
          await tx.$executeRaw`
            UPDATE leads l
            SET "companyFitStatus" = c."qualificationStatus",
                "updatedAt" = NOW()
            FROM companies c
            WHERE l."companyId" = c.id
              AND l."campaignId" = ${campaignId}::uuid
              AND c.id = ANY(${batchIds}::uuid[])
          `;

          const evaluatedCount = await tx.company.count({
            where: {
              campaignId,
              qualificationStatus: { not: QualificationStatus.PENDING },
            },
          });

          await tx.processingBatch.update({
            where: {
              campaignId_stage: { campaignId, stage: ProcessingStage.QUALIFYING_COMPANIES },
            },
            data: {
              batchStatus: BatchStatus.RUNNING,
              processedCount: evaluatedCount,
              cursorId: lastId,
            },
          });
        });

        aiResult.clear();
        batch.length = 0;
      }

      // Map company qualification results back to leads via a single SQL UPDATE
      await this.prisma.$transaction(async (tx) => {
        await tx.$executeRaw`
          UPDATE leads l
          SET "companyFitStatus" = c."qualificationStatus",
              "updatedAt" = NOW()
          FROM companies c
          WHERE l."companyId" = c.id
            AND l."campaignId" = ${campaignId}::uuid
        `;

        await tx.processingBatch.update({
          where: {
            campaignId_stage: { campaignId, stage: ProcessingStage.QUALIFYING_COMPANIES },
          },
          data: {
            batchStatus: BatchStatus.COMPLETED,
            completedAt: new Date(),
          },
        });

        await tx.campaign.update({
          where: { id: campaignId },
          data: { currentStage: ProcessingStage.QUALIFYING_TITLES },
        });

        await tx.processingState.updateMany({
          where: { campaignId },
          data: { currentStage: ProcessingStage.QUALIFYING_TITLES },
        });
      });

      if (this.queueManager?.isRunning()) {
        await this.queueManager.send(
          QUEUE_NAMES.TITLE_QUALIFICATION,
          { campaignId },
          { singletonKey: `${campaignId}:titles` },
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

  public async evaluateBatchWithIsolation(
    promptContent: string,
    icpData: unknown,
    companies: Array<{
      companyId: string;
      name: string;
      domain: string | null;
      industry: string | null;
      employeeCount: string | null;
    }>,
    aiProviderOverride?: IAIProviderPlugin,
  ): Promise<
    Map<
      string,
      { decision: 'QUALIFIED' | 'DISQUALIFIED'; reason: string; confidence: number }
    >
  > {
    const activeProvider = aiProviderOverride ?? this.aiProviderPlugin;
    const providerName = activeProvider.getProviderName();
    const expectedIds = companies.map((c) => c.companyId);
    const batchSchema = createSalvageableCompanyBatchSchema(expectedIds);
    const systemPrompt = `${promptContent}\n\nReturn ONLY valid JSON: { "results": [{ "companyId": "<id>", "decision": "QUALIFIED" | "DISQUALIFIED", "reason": "<1 short sentence>", "confidence": 0.0-1.0 }] }. Every object in "results" MUST include all 4 fields: companyId, decision, reason, confidence.`;
    const userPrompt = `Structured ICP:\n${JSON.stringify(icpData)}\n\nEvaluate these companies:\n${JSON.stringify(companies)}`;

    try {
      const parsed = await activeProvider.generateStructuredJSON(
        systemPrompt,
        userPrompt,
        batchSchema,
      );

      const resultMap = new Map<
        string,
        { decision: 'QUALIFIED' | 'DISQUALIFIED'; reason: string; confidence: number }
      >();

      for (const item of parsed.results) {
        resultMap.set(item.companyId, {
          decision: item.decision,
          reason: item.reason,
          confidence: item.confidence,
        });
      }

      const missingCompanies = companies.filter((c) => !resultMap.has(c.companyId));
      if (missingCompanies.length === 0) {
        console.log(
          `[CompanyQualification] Batch succeeded provider=${providerName} batchSize=${companies.length} expected=${expectedIds.length} returned=${parsed.results.length}`,
        );
        return resultMap;
      }

      console.warn(
        `[CompanyQualification] Salvaged ${resultMap.size}/${companies.length} companies from provider=${providerName}; re-evaluating ${missingCompanies.length} missing/invalid company(ies)...`,
      );
      const retryMap = await this.evaluateBatchWithIsolation(
        promptContent,
        icpData,
        missingCompanies,
        activeProvider,
      );
      for (const [k, v] of retryMap.entries()) {
        resultMap.set(k, v);
      }

      return resultMap;
    } catch (error) {
      const isValidationError =
        error instanceof Error && error.name === 'AIResponseValidationError';
      const errMsg = error instanceof Error ? error.message : String(error);

      console.warn(
        `[CompanyQualification] Batch failed provider=${providerName} batchSize=${companies.length} expected=${expectedIds.length} isValidationError=${isValidationError} error=${errMsg}`,
      );

      if (!isValidationError) {
        throw error;
      }

      if (companies.length > 1) {
        const mid = Math.floor(companies.length / 2);
        console.warn(
          `[CompanyQualification] Splitting invalid batch of ${companies.length} into ${mid} + ${companies.length - mid}...`,
        );
        const [left, right] = await Promise.all([
          this.evaluateBatchWithIsolation(
            promptContent,
            icpData,
            companies.slice(0, mid),
            activeProvider,
          ),
          this.evaluateBatchWithIsolation(
            promptContent,
            icpData,
            companies.slice(mid),
            activeProvider,
          ),
        ]);
        for (const [k, v] of right.entries()) {
          left.set(k, v);
        }
        return left;
      }

      console.warn(
        `[CompanyQualification] Isolating failed companyId=${companies[0]?.companyId}: ${errMsg}`,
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
          campaignId_stage: { campaignId, stage: ProcessingStage.QUALIFYING_COMPANIES },
        },
        create: {
          campaignId,
          stage: ProcessingStage.QUALIFYING_COMPANIES,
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
          currentStage: ProcessingStage.QUALIFYING_COMPANIES,
          status: ProcessingStatus.RUNNING,
          lastError: null,
        },
      });
    });
  }

  private async markPaused(campaignId: string, cursorId: string | null): Promise<void> {
    await this.prisma.$transaction(async (tx) => {
      await tx.processingBatch.updateMany({
        where: { campaignId, stage: ProcessingStage.QUALIFYING_COMPANIES },
        data: {
          batchStatus: BatchStatus.PAUSED,
          ...(cursorId ? { cursorId } : {}),
        },
      });
      await tx.processingState.updateMany({
        where: { campaignId },
        data: {
          status: ProcessingStatus.PAUSED,
          pausedAtStage: ProcessingStage.QUALIFYING_COMPANIES,
        },
      });
    });
  }

  private async markFailed(campaignId: string, errorMessage: string): Promise<void> {
    const truncated = errorMessage.slice(0, 2000);
    await this.prisma.$transaction(async (tx) => {
      await tx.processingBatch.updateMany({
        where: { campaignId, stage: ProcessingStage.QUALIFYING_COMPANIES },
        data: { batchStatus: BatchStatus.FAILED, lastError: truncated },
      });
      await tx.processingState.updateMany({
        where: { campaignId },
        data: { status: ProcessingStatus.FAILED, lastError: truncated },
      });
    });
  }
}
