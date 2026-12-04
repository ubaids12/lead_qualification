import {
  ExportJob,
  ExportJobStatus,
  LeadProcessingStatus,
  Prisma,
  PrismaClient,
} from '@prisma/client';

export interface ExportLeadRow {
  id: string;
  rowNumber: number;
  email: string;
  firstName: string | null;
  lastName: string | null;
  cleanedFirstName: string | null;
  cleanedLastName: string | null;
  cleanedCompanyName: string | null;
  jobTitle: string | null;
  processingStatus: LeadProcessingStatus;
  companyFitStatus: string;
  titleFitStatus: string;
  postCheckStatus: string;
  postCheckFailureReasons: Prisma.JsonValue | null;
  company: {
    rawName: string;
    domain: string | null;
    industry: string | null;
    qualificationReason: string | null;
  } | null;
}

export class ExportRepository {
  constructor(private readonly prisma: PrismaClient) {}

  public async create(
    campaignId: string,
    qualifiedOnly: boolean,
    filename: string,
  ): Promise<ExportJob> {
    return this.prisma.exportJob.create({
      data: {
        campaignId,
        qualifiedOnly,
        filename,
        status: ExportJobStatus.PENDING,
      },
    });
  }

  public async findByIdAndCampaign(
    exportId: string,
    campaignId: string,
  ): Promise<ExportJob | null> {
    return this.prisma.exportJob.findFirst({
      where: { id: exportId, campaignId },
    });
  }

  public async findActiveByCampaign(
    campaignId: string,
    qualifiedOnly: boolean,
  ): Promise<ExportJob | null> {
    return this.prisma.exportJob.findFirst({
      where: {
        campaignId,
        qualifiedOnly,
        status: { in: [ExportJobStatus.PENDING, ExportJobStatus.PROCESSING] },
      },
      orderBy: { createdAt: 'desc' },
    });
  }

  public async findManyByCampaign(campaignId: string): Promise<ExportJob[]> {
    return this.prisma.exportJob.findMany({
      where: { campaignId },
      orderBy: { createdAt: 'desc' },
      take: 25,
    });
  }

  public async markProcessing(exportId: string): Promise<ExportJob> {
    return this.prisma.exportJob.update({
      where: { id: exportId },
      data: {
        status: ExportJobStatus.PROCESSING,
        errorMessage: null,
      },
    });
  }

  public async markCompleted(
    exportId: string,
    objectKey: string,
    rowCount: number,
    sizeBytes: number,
    expiresAt: Date,
  ): Promise<ExportJob> {
    return this.prisma.exportJob.update({
      where: { id: exportId },
      data: {
        status: ExportJobStatus.COMPLETED,
        objectKey,
        rowCount,
        sizeBytes: BigInt(sizeBytes),
        expiresAt,
        completedAt: new Date(),
        errorMessage: null,
      },
    });
  }

  public async markFailed(exportId: string, errorMessage: string): Promise<ExportJob> {
    return this.prisma.exportJob.update({
      where: { id: exportId },
      data: {
        status: ExportJobStatus.FAILED,
        errorMessage,
      },
    });
  }

  public async findExpired(now: Date): Promise<ExportJob[]> {
    return this.prisma.exportJob.findMany({
      where: {
        expiresAt: { lt: now },
        objectKey: { not: null },
      },
      take: 100,
    });
  }

  public async clearObjectKeys(ids: string[]): Promise<void> {
    if (ids.length === 0) return;
    await this.prisma.exportJob.updateMany({
      where: { id: { in: ids } },
      data: { objectKey: null },
    });
  }

  public async findLeadsBatchKeyset(
    campaignId: string,
    qualifiedOnly: boolean,
    afterId: string | null,
    batchSize: number,
  ): Promise<ExportLeadRow[]> {
    return this.prisma.lead.findMany({
      where: {
        campaignId,
        ...(qualifiedOnly ? { processingStatus: LeadProcessingStatus.QUALIFIED } : {}),
        ...(afterId ? { id: { gt: afterId } } : {}),
      },
      orderBy: { id: 'asc' },
      take: batchSize,
      select: {
        id: true,
        rowNumber: true,
        email: true,
        firstName: true,
        lastName: true,
        cleanedFirstName: true,
        cleanedLastName: true,
        cleanedCompanyName: true,
        jobTitle: true,
        processingStatus: true,
        companyFitStatus: true,
        titleFitStatus: true,
        postCheckStatus: true,
        postCheckFailureReasons: true,
        company: {
          select: {
            rawName: true,
            domain: true,
            industry: true,
            qualificationReason: true,
          },
        },
      },
    });
  }
}
