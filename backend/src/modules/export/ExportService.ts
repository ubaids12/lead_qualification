import { once } from 'node:events';
import { PassThrough } from 'node:stream';
import { format as csvFormat } from 'fast-csv';
import { ExportJob, ExportJobStatus } from '@prisma/client';
import { UploadConfig } from '../../config/AppConfig';
import { IStoragePlugin } from '../../plugins/contracts/IStoragePlugin';
import { NotFoundError } from '../../shared/errors/AppError';
import { QueueManager } from '../../shared/queue/QueueManager';
import { QUEUE_NAMES } from '../../workers/queues';
import { CampaignRepository } from '../campaign/CampaignRepository';
import { CreateExportDTO, ExportJobResponseDTO } from './ExportDTOs';
import { ExportLeadRow, ExportRepository } from './ExportRepository';

const EXPORT_TTL_MS = 24 * 60 * 60 * 1000; // 24 hours
const KEYSET_BATCH_SIZE = 500;

export class ExportService {
  constructor(
    private readonly campaignRepository: CampaignRepository,
    private readonly exportRepository: ExportRepository,
    private readonly storagePlugin: IStoragePlugin,
    private readonly queueManager: QueueManager,
    private readonly uploadConfig: UploadConfig,
  ) {}

  public async requestExport(
    campaignId: string,
    dto: CreateExportDTO,
  ): Promise<ExportJobResponseDTO> {
    const campaign = await this.campaignRepository.findById(campaignId);
    if (!campaign) {
      throw new NotFoundError(`Campaign with ID "${campaignId}" not found`);
    }

    const existingActive = await this.exportRepository.findActiveByCampaign(
      campaignId,
      dto.qualifiedOnly,
    );
    if (existingActive) {
      return this.toDTO(existingActive, null);
    }

    const safeSlug = campaign.name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '')
      .slice(0, 48) || 'campaign';
    const suffix = dto.qualifiedOnly ? 'qualified-leads' : 'all-leads';
    const timestamp = new Date().toISOString().replace(/[:.]/g, '-');
    const filename = `${safeSlug}-${suffix}-${timestamp}.csv`;

    const exportJob = await this.exportRepository.create(campaignId, dto.qualifiedOnly, filename);

    if (this.queueManager.isRunning()) {
      await this.queueManager.send(
        QUEUE_NAMES.CSV_EXPORT,
        { campaignId, exportId: exportJob.id },
        { singletonKey: `export:${exportJob.id}` },
      );
    }

    return this.toDTO(exportJob, null);
  }

  public async listExports(campaignId: string): Promise<ExportJobResponseDTO[]> {
    const campaign = await this.campaignRepository.findById(campaignId);
    if (!campaign) {
      throw new NotFoundError(`Campaign with ID "${campaignId}" not found`);
    }

    const jobs = await this.exportRepository.findManyByCampaign(campaignId);
    return Promise.all(jobs.map((job) => this.toDTOWithUrl(job)));
  }

  public async getExportById(
    campaignId: string,
    exportId: string,
  ): Promise<ExportJobResponseDTO> {
    const campaign = await this.campaignRepository.findById(campaignId);
    if (!campaign) {
      throw new NotFoundError(`Campaign with ID "${campaignId}" not found`);
    }

    const job = await this.exportRepository.findByIdAndCampaign(exportId, campaignId);
    if (!job) {
      throw new NotFoundError(`Export job "${exportId}" not found for campaign "${campaignId}"`);
    }

    return this.toDTOWithUrl(job);
  }

  public async processExport(
    campaignId: string,
    exportId: string,
  ): Promise<{ skipped: boolean; rowCount: number; sizeBytes: number }> {
    const job = await this.exportRepository.findByIdAndCampaign(exportId, campaignId);
    if (!job) {
      throw new NotFoundError(`Export job "${exportId}" not found for campaign "${campaignId}"`);
    }

    if (job.status === ExportJobStatus.COMPLETED && job.objectKey) {
      return {
        skipped: true,
        rowCount: job.rowCount,
        sizeBytes: Number(job.sizeBytes),
      };
    }

    await this.exportRepository.markProcessing(job.id);
    const objectKey = `campaigns/${campaignId}/exports/${job.id}-${job.filename}`;

    try {
      const passThrough = new PassThrough();
      const csvFormatter = csvFormat({ headers: true });
      csvFormatter.pipe(passThrough);

      const uploadPromise = this.storagePlugin.uploadStream(
        objectKey,
        passThrough,
        'text/csv; charset=utf-8',
      );

      let rowCount = 0;
      let afterId: string | null = null;

      try {
        while (true) {
          const batch = await this.exportRepository.findLeadsBatchKeyset(
            campaignId,
            job.qualifiedOnly,
            afterId,
            KEYSET_BATCH_SIZE,
          );

          if (batch.length === 0) {
            break;
          }

          for (const lead of batch) {
            const csvRow = this.mapLeadToCsvRow(lead);
            if (!csvFormatter.write(csvRow)) {
              await once(csvFormatter, 'drain');
            }
            rowCount += 1;
          }

          afterId = batch[batch.length - 1].id;
          if (batch.length < KEYSET_BATCH_SIZE) {
            break;
          }
        }

        csvFormatter.end();
      } catch (writeError) {
        csvFormatter.destroy(writeError as Error);
        passThrough.destroy(writeError as Error);
        throw writeError;
      }

      const uploaded = await uploadPromise;
      const expiresAt = new Date(Date.now() + EXPORT_TTL_MS);

      await this.exportRepository.markCompleted(
        job.id,
        objectKey,
        rowCount,
        uploaded.sizeBytes,
        expiresAt,
      );

      return {
        skipped: false,
        rowCount,
        sizeBytes: uploaded.sizeBytes,
      };
    } catch (error) {
      await this.exportRepository.markFailed(job.id, (error as Error).message);
      throw error;
    }
  }

  public async cleanupExpiredExports(): Promise<number> {
    const expired = await this.exportRepository.findExpired(new Date());
    if (expired.length === 0) {
      return 0;
    }

    const clearedIds: string[] = [];
    for (const job of expired) {
      if (job.objectKey) {
        await this.storagePlugin.deleteObject(job.objectKey);
      }
      clearedIds.push(job.id);
    }

    await this.exportRepository.clearObjectKeys(clearedIds);
    return clearedIds.length;
  }

  private mapLeadToCsvRow(lead: ExportLeadRow): Record<string, string | number> {
    const reasons = Array.isArray(lead.postCheckFailureReasons)
      ? lead.postCheckFailureReasons.filter((r): r is string => typeof r === 'string').join('; ')
      : '';

    return {
      rowNumber: lead.rowNumber,
      email: lead.email,
      firstName: lead.cleanedFirstName ?? lead.firstName ?? '',
      lastName: lead.cleanedLastName ?? lead.lastName ?? '',
      jobTitle: lead.jobTitle ?? '',
      companyName: lead.cleanedCompanyName ?? lead.company?.rawName ?? '',
      companyDomain: lead.company?.domain ?? '',
      companyIndustry: lead.company?.industry ?? '',
      processingStatus: lead.processingStatus,
      companyFitStatus: lead.companyFitStatus,
      titleFitStatus: lead.titleFitStatus,
      postCheckStatus: lead.postCheckStatus,
      companyQualificationReason: lead.company?.qualificationReason ?? '',
      postCheckFailureReasons: reasons,
    };
  }

  private async toDTOWithUrl(job: ExportJob): Promise<ExportJobResponseDTO> {
    let downloadUrl: string | null = null;
    const isExpired = job.expiresAt !== null && job.expiresAt.getTime() <= Date.now();

    if (job.status === ExportJobStatus.COMPLETED && job.objectKey && !isExpired) {
      downloadUrl = await this.storagePlugin.getPresignedGetUrl(
        job.objectKey,
        job.filename,
        this.uploadConfig.presignedUrlTtlSeconds,
      );
    }

    return this.toDTO(job, downloadUrl);
  }

  private toDTO(job: ExportJob, downloadUrl: string | null): ExportJobResponseDTO {
    return {
      id: job.id,
      campaignId: job.campaignId,
      status: job.status,
      qualifiedOnly: job.qualifiedOnly,
      filename: job.filename,
      rowCount: job.rowCount,
      sizeBytes: Number(job.sizeBytes),
      errorMessage: job.errorMessage,
      downloadUrl,
      expiresAt: job.expiresAt?.toISOString() ?? null,
      completedAt: job.completedAt?.toISOString() ?? null,
      createdAt: job.createdAt.toISOString(),
      updatedAt: job.updatedAt.toISOString(),
    };
  }
}
