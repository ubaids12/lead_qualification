import {
  BatchStatus,
  CampaignStatus,
  LeadProcessingStatus,
  PostCheckStatus,
  Prisma,
  PrismaClient,
  ProcessingStage,
  ProcessingStatus,
  QualificationStatus,
} from '@prisma/client';
import { QualificationRunSummary } from './CompanyQualificationService';

export const PERSONAL_EMAIL_DOMAINS = new Set([
  'gmail.com',
  'yahoo.com',
  'hotmail.com',
  'outlook.com',
  'icloud.com',
  'aol.com',
  'protonmail.com',
  'proton.me',
  'live.com',
  'msn.com',
  'ymail.com',
  'me.com',
  'mail.com',
  'gmx.com',
]);

const COMPANY_SUFFIX_REGEX =
  /\b(inc|incorporated|llc|l\.l\.c|ltd|limited|corp|corporation|co|company|gmbh|plc|sa|bv|pty)\b\.?/gi;

export interface DeterministicLeadCheckResult {
  passed: boolean;
  reasons: string[];
  cleanedFirstName: string | null;
  cleanedLastName: string | null;
  cleanedCompanyName: string | null;
}

export class PostFitCheckService {
  constructor(
    private readonly prisma: PrismaClient,
    private readonly batchSize: number,
  ) { }

  public evaluateLeadDeterministically(input: {
    normalizedEmail: string;
    firstName: string | null;
    lastName: string | null;
    companyRawName: string | null;
    companyDomain: string | null;
  }): DeterministicLeadCheckResult {
    const reasons: string[] = [];
    const emailDomain = (input.normalizedEmail.split('@')[1] ?? '').toLowerCase().trim();
    const companyDomain = input.companyDomain?.toLowerCase().trim() ?? null;

    // 1. Personal email provider detection with company-domain exception
    const isPersonalProvider = PERSONAL_EMAIL_DOMAINS.has(emailDomain);
    const isCompanyDomainException =
      companyDomain !== null && this.domainsMatchConservatively(emailDomain, companyDomain);

    if (isPersonalProvider && !isCompanyDomainException) {
      reasons.push(`PERSONAL_EMAIL_PROVIDER:${emailDomain}`);
    }

    // 2. Conservative email-domain vs company-domain matching
    if (companyDomain && emailDomain && !isPersonalProvider) {
      if (!this.domainsMatchConservatively(emailDomain, companyDomain)) {
        reasons.push(`DOMAIN_MISMATCH:${emailDomain}!=${companyDomain}`);
      }
    }

    // 3. Contact name cleaning (preserving original values on Lead)
    const cleanedFirstName = this.cleanPersonName(input.firstName);
    const cleanedLastName = this.cleanPersonName(input.lastName);

    // 4. Company name cleaning and suffix removal
    const cleanedCompanyName = this.cleanCompanyName(input.companyRawName);

    return {
      passed: reasons.length === 0,
      reasons,
      cleanedFirstName,
      cleanedLastName,
      cleanedCompanyName,
    };
  }

  public domainsMatchConservatively(emailDomain: string, companyDomain: string): boolean {
    if (emailDomain === companyDomain) {
      return true;
    }
    if (emailDomain.endsWith(`.${companyDomain}`) || companyDomain.endsWith(`.${emailDomain}`)) {
      return true;
    }
    return false;
  }

  public cleanPersonName(raw: string | null): string | null {
    if (!raw) {
      return null;
    }
    const stripped = raw
      .trim()
      .replace(/^[^a-zA-Z]+|[^a-zA-Z]+$/g, '')
      .replace(/\s+/g, ' ');
    if (!stripped) {
      return null;
    }
    return stripped
      .split(' ')
      .map((part) => part.charAt(0).toUpperCase() + part.slice(1).toLowerCase())
      .join(' ')
      .slice(0, 120);
  }

  public cleanCompanyName(raw: string | null): string | null {
    if (!raw) {
      return null;
    }
    const withoutSuffix = raw
      .replace(COMPANY_SUFFIX_REGEX, ' ')
      .replace(/[.,/#!$%^&*;:{}=\-_`~()]+/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();

    const target = withoutSuffix || raw.trim();
    if (!target) {
      return null;
    }

    return target
      .split(' ')
      .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
      .join(' ')
      .slice(0, 255);
  }

  public async runPostChecks(campaignId: string): Promise<QualificationRunSummary> {
    const existingBatch = await this.prisma.processingBatch.findUnique({
      where: {
        campaignId_stage: { campaignId, stage: ProcessingStage.RUNNING_POST_CHECKS },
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

    const totalPending = await this.prisma.lead.count({
      where: {
        campaignId,
        companyFitStatus: QualificationStatus.QUALIFIED,
        titleFitStatus: QualificationStatus.QUALIFIED,
        postCheckStatus: PostCheckStatus.PENDING,
      },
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

        const batch = await this.prisma.lead.findMany({
          where: {
            campaignId,
            companyFitStatus: QualificationStatus.QUALIFIED,
            titleFitStatus: QualificationStatus.QUALIFIED,
            postCheckStatus: PostCheckStatus.PENDING,
            ...(cursorId ? { id: { gt: cursorId } } : {}),
          },
          select: {
            id: true,
            normalizedEmail: true,
            firstName: true,
            lastName: true,
            companyFitStatus: true,
            titleFitStatus: true,
            company: {
              select: { rawName: true, domain: true },
            },
          },
          orderBy: { id: 'asc' },
          take: this.batchSize,
        });

        if (batch.length === 0) {
          break;
        }

        const lastId = batch[batch.length - 1].id;
        cursorId = lastId;
        processedTotal += batch.length;

        await this.prisma.$transaction(async (tx) => {
          for (const lead of batch) {
            const check = this.evaluateLeadDeterministically({
              normalizedEmail: lead.normalizedEmail,
              firstName: lead.firstName,
              lastName: lead.lastName,
              companyRawName: lead.company?.rawName ?? null,
              companyDomain: lead.company?.domain ?? null,
            });

            const finalQualified =
              lead.companyFitStatus === QualificationStatus.QUALIFIED &&
              lead.titleFitStatus === QualificationStatus.QUALIFIED &&
              check.passed;

            await tx.lead.update({
              where: { id: lead.id },
              data: {
                cleanedFirstName: check.cleanedFirstName,
                cleanedLastName: check.cleanedLastName,
                cleanedCompanyName: check.cleanedCompanyName,
                postCheckStatus: check.passed ? PostCheckStatus.PASSED : PostCheckStatus.FAILED,
                postCheckFailureReasons: check.reasons as Prisma.InputJsonValue,
                processingStatus: finalQualified
                  ? LeadProcessingStatus.QUALIFIED
                  : LeadProcessingStatus.DISQUALIFIED,
              },
            });
          }

          await tx.processingBatch.update({
            where: {
              campaignId_stage: { campaignId, stage: ProcessingStage.RUNNING_POST_CHECKS },
            },
            data: {
              batchStatus: BatchStatus.RUNNING,
              processedCount: { increment: batch.length },
              cursorId: lastId,
            },
          });
        });

        batch.length = 0;
      }

      await this.prisma.$transaction(async (tx) => {
        await tx.$executeRaw`
          UPDATE leads
          SET "processingStatus" = 'DISQUALIFIED',
              "updatedAt" = NOW()
          WHERE "campaignId" = ${campaignId}::uuid
            AND "processingStatus" <> 'DISQUALIFIED'
            AND ("companyFitStatus" <> 'QUALIFIED' OR "titleFitStatus" <> 'QUALIFIED')
        `;

        await tx.processingBatch.update({
          where: {
            campaignId_stage: { campaignId, stage: ProcessingStage.RUNNING_POST_CHECKS },
          },
          data: {
            batchStatus: BatchStatus.COMPLETED,
            completedAt: new Date(),
          },
        });

        await tx.campaign.update({
          where: { id: campaignId },
          data: {
            status: CampaignStatus.COMPLETED,
            currentStage: ProcessingStage.COMPLETED,
          },
        });

        await tx.processingState.updateMany({
          where: { campaignId },
          data: {
            currentStage: ProcessingStage.COMPLETED,
            status: ProcessingStatus.COMPLETED,
            completedAt: new Date(),
          },
        });
      });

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

  private async markRunning(
    campaignId: string,
    isRetry: boolean,
    totalPending: number,
  ): Promise<void> {
    await this.prisma.$transaction(async (tx) => {
      await tx.processingBatch.upsert({
        where: {
          campaignId_stage: { campaignId, stage: ProcessingStage.RUNNING_POST_CHECKS },
        },
        create: {
          campaignId,
          stage: ProcessingStage.RUNNING_POST_CHECKS,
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
          currentStage: ProcessingStage.RUNNING_POST_CHECKS,
          status: ProcessingStatus.RUNNING,
          lastError: null,
        },
      });
    });
  }

  private async markPaused(campaignId: string, cursorId: string | null): Promise<void> {
    await this.prisma.$transaction(async (tx) => {
      await tx.processingBatch.updateMany({
        where: { campaignId, stage: ProcessingStage.RUNNING_POST_CHECKS },
        data: {
          batchStatus: BatchStatus.PAUSED,
          ...(cursorId ? { cursorId } : {}),
        },
      });
      await tx.processingState.updateMany({
        where: { campaignId },
        data: {
          status: ProcessingStatus.PAUSED,
          pausedAtStage: ProcessingStage.RUNNING_POST_CHECKS,
        },
      });
    });
  }

  private async markFailed(campaignId: string, errorMessage: string): Promise<void> {
    const truncated = errorMessage.slice(0, 2000);
    await this.prisma.$transaction(async (tx) => {
      await tx.processingBatch.updateMany({
        where: { campaignId, stage: ProcessingStage.RUNNING_POST_CHECKS },
        data: { batchStatus: BatchStatus.FAILED, lastError: truncated },
      });
      await tx.processingState.updateMany({
        where: { campaignId },
        data: { status: ProcessingStatus.FAILED, lastError: truncated },
      });
    });
  }
}
