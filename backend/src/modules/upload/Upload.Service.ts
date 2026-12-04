import crypto from 'node:crypto';
import { FileType, UploadedFile, UploadStatus } from '@prisma/client';
import { UploadConfig } from '../../config/AppConfig';
import { IStoragePlugin } from '../../plugins/contracts/IStoragePlugin';
import { ConflictError, NotFoundError, ValidationError } from '../../shared/errors/AppError';
import { QueueManager } from '../../shared/queue/QueueManager';
import { QUEUE_NAMES } from '../../workers/queues';
import { CampaignRepository } from '../campaign/CampaignRepository';
import {
  CompleteUploadDTO,
  InitUploadDTO,
  InitUploadResponseDTO,
  UploadedFileResponseDTO,
} from './UploadDTOs';
import { UploadRepository } from './UploadRepository';

export class UploadService {
  constructor(
    private readonly campaignRepository: CampaignRepository,
    private readonly uploadRepository: UploadRepository,
    private readonly storagePlugin: IStoragePlugin,
    private readonly uploadConfig: UploadConfig,
    private readonly queueManager?: QueueManager,
  ) {}

  public async listUploads(campaignId: string): Promise<UploadedFileResponseDTO[]> {
    console.log(`[UploadService] Listing uploads for campaignId=${campaignId}`);
    await this.ensureCampaignExists(campaignId);
    const files = await this.uploadRepository.findManyByCampaign(campaignId);
    console.log(`[UploadService] Found ${files.length} upload(s) for campaignId=${campaignId}`);
    return files.map((file) => this.toDTO(file));
  }

  public async initUpload(
    campaignId: string,
    dto: InitUploadDTO,
  ): Promise<InitUploadResponseDTO> {
    await this.ensureCampaignExists(campaignId);

    const sanitizedName = this.sanitizeFilename(dto.filename);
    const objectKey = `campaigns/${campaignId}/${dto.fileType.toLowerCase()}/${crypto.randomUUID()}-${sanitizedName}`;
    const chunkSize = this.uploadConfig.multipartChunkSizeBytes;
    const expiresInSeconds = this.uploadConfig.presignedUrlTtlSeconds;
    const isMultipart = dto.fileType === FileType.LEADS_CSV && dto.sizeBytes > chunkSize;

    console.log(
      `[UploadService] Init upload campaignId=${campaignId} fileType=${dto.fileType} filename="${sanitizedName}" sizeBytes=${dto.sizeBytes} mode=${isMultipart ? 'MULTIPART' : 'SINGLE_PUT'}`,
    );

    if (isMultipart) {
      const uploadId = await this.storagePlugin.createMultipartUpload(objectKey, dto.contentType);
      const partCount = Math.ceil(dto.sizeBytes / chunkSize);
      const parts = await this.storagePlugin.getPresignedPartUrls(
        objectKey,
        uploadId,
        partCount,
        expiresInSeconds,
      );

      const file = await this.uploadRepository.create({
        campaignId,
        fileType: dto.fileType,
        storageProvider: this.storagePlugin.getProviderName(),
        bucket: this.storagePlugin.getBucketName(),
        objectKey,
        filename: sanitizedName,
        contentType: dto.contentType,
        sizeBytes: dto.sizeBytes,
        isMultipart: true,
        uploadId,
      });

      console.log(
        `[UploadService] Created multipart upload fileId=${file.id} uploadId=${uploadId} partCount=${partCount}`,
      );

      return {
        file: this.toDTO(file),
        isMultipart: true,
        uploadId,
        chunkSizeBytes: chunkSize,
        concurrency: this.uploadConfig.uploadConcurrency,
        parts,
        expiresInSeconds,
      };
    }

    const uploadUrl = await this.storagePlugin.getPresignedPutUrl(
      objectKey,
      dto.contentType,
      expiresInSeconds,
    );

    const file = await this.uploadRepository.create({
      campaignId,
      fileType: dto.fileType,
      storageProvider: this.storagePlugin.getProviderName(),
      bucket: this.storagePlugin.getBucketName(),
      objectKey,
      filename: sanitizedName,
      contentType: dto.contentType,
      sizeBytes: dto.sizeBytes,
      isMultipart: false,
      uploadId: null,
    });

    console.log(`[UploadService] Created single-PUT upload fileId=${file.id} key=${objectKey}`);

    return {
      file: this.toDTO(file),
      isMultipart: false,
      uploadUrl,
      concurrency: this.uploadConfig.uploadConcurrency,
      expiresInSeconds,
    };
  }

  public async completeUpload(
    campaignId: string,
    fileId: string,
    dto: CompleteUploadDTO,
  ): Promise<UploadedFileResponseDTO> {
    console.log(`[UploadService] Completing upload campaignId=${campaignId} fileId=${fileId}`);
    await this.ensureCampaignExists(campaignId);
    const file = await this.findFileOrThrow(fileId, campaignId);

    if (file.uploadStatus === UploadStatus.UPLOADED) {
      console.log(`[UploadService] Upload already completed fileId=${fileId}`);
      return this.toDTO(file);
    }

    if (file.uploadStatus === UploadStatus.ABORTED) {
      console.warn(`[UploadService] Cannot complete aborted upload fileId=${fileId}`);
      throw new ConflictError('Cannot complete an aborted upload');
    }

    if (file.isMultipart) {
      if (!file.uploadId) {
        throw new ConflictError('Multipart upload is missing uploadId');
      }
      if (!dto.parts || dto.parts.length === 0) {
        throw new ValidationError('Multipart completion requires uploaded part ETags');
      }
      console.log(
        `[UploadService] Finalizing multipart upload fileId=${fileId} parts=${dto.parts.length}`,
      );
      await this.storagePlugin.completeMultipartUpload(file.objectKey, file.uploadId, dto.parts);
    }

    const metadata = await this.storagePlugin.headObject(file.objectKey);
    if (!metadata || metadata.contentLength <= 0) {
      console.error(
        `[UploadService] Storage verification failed for fileId=${fileId} key=${file.objectKey}`,
      );
      await this.uploadRepository.markStatus(file.id, UploadStatus.FAILED);
      throw new ValidationError('Uploaded object could not be verified in storage');
    }

    const maxAllowedBytes =
      file.fileType === FileType.LEADS_CSV
        ? this.uploadConfig.maxCsvSizeBytes
        : this.uploadConfig.maxPdfSizeBytes;

    if (metadata.contentLength > maxAllowedBytes) {
      console.warn(
        `[UploadService] Uploaded object exceeds size limit fileId=${fileId} bytes=${metadata.contentLength} max=${maxAllowedBytes}`,
      );
      await this.storagePlugin.deleteObject(file.objectKey).catch(() => undefined);
      await this.uploadRepository.markStatus(file.id, UploadStatus.FAILED);
      throw new ValidationError(
        `Uploaded file size (${metadata.contentLength} bytes) exceeds limit of ${maxAllowedBytes} bytes`,
      );
    }

    const updated = await this.uploadRepository.markUploaded(
      file.id,
      campaignId,
      metadata.contentLength,
      metadata.etag,
    );
    console.log(
      `[UploadService] Upload verified & marked UPLOADED fileId=${file.id} bytes=${metadata.contentLength} etag=${metadata.etag ?? 'none'}`,
    );

    if (this.queueManager?.isRunning()) {
      const singletonKey = `${campaignId}:${file.id}`;
      if (file.fileType === FileType.LEADS_CSV) {
        await this.queueManager.send(
          QUEUE_NAMES.LEAD_INGESTION,
          { campaignId, fileId: file.id, objectKey: file.objectKey },
          { singletonKey },
        );
      } else if (file.fileType === FileType.ICP_PDF) {
        await this.queueManager.send(
          QUEUE_NAMES.ICP_EXTRACTION,
          { campaignId, fileId: file.id, objectKey: file.objectKey },
          { singletonKey },
        );
      }
    }

    return this.toDTO(updated);
  }

  public async abortUpload(
    campaignId: string,
    fileId: string,
  ): Promise<UploadedFileResponseDTO> {
    console.log(`[UploadService] Aborting upload campaignId=${campaignId} fileId=${fileId}`);
    await this.ensureCampaignExists(campaignId);
    const file = await this.findFileOrThrow(fileId, campaignId);

    if (file.uploadStatus === UploadStatus.ABORTED) {
      console.log(`[UploadService] Upload already aborted fileId=${fileId}`);
      return this.toDTO(file);
    }

    if (file.uploadStatus === UploadStatus.UPLOADED) {
      console.warn(`[UploadService] Cannot abort already uploaded fileId=${fileId}`);
      throw new ConflictError('Cannot abort an already completed upload');
    }

    if (file.isMultipart && file.uploadId) {
      await this.storagePlugin.abortMultipartUpload(file.objectKey, file.uploadId);
    }

    const updated = await this.uploadRepository.markStatus(file.id, UploadStatus.ABORTED);
    console.log(`[UploadService] Upload marked ABORTED fileId=${file.id}`);
    return this.toDTO(updated);
  }

  private async ensureCampaignExists(campaignId: string): Promise<void> {
    const campaign = await this.campaignRepository.findById(campaignId);
    if (!campaign) {
      throw new NotFoundError(`Campaign with ID "${campaignId}" not found`);
    }
  }

  private async findFileOrThrow(fileId: string, campaignId: string): Promise<UploadedFile> {
    const file = await this.uploadRepository.findByIdAndCampaign(fileId, campaignId);
    if (!file) {
      throw new NotFoundError(`Uploaded file "${fileId}" not found for campaign "${campaignId}"`);
    }
    return file;
  }

  private sanitizeFilename(filename: string): string {
    const base = filename.split(/[/\\]/).pop() ?? 'file';
    return base.replace(/[^a-zA-Z0-9._-]/g, '_');
  }

  private toDTO(file: UploadedFile): UploadedFileResponseDTO {
    return {
      id: file.id,
      campaignId: file.campaignId,
      fileType: file.fileType,
      storageProvider: file.storageProvider,
      bucket: file.bucket,
      objectKey: file.objectKey,
      filename: file.filename,
      contentType: file.contentType,
      sizeBytes: Number(file.sizeBytes),
      uploadStatus: file.uploadStatus,
      isMultipart: file.isMultipart,
      etag: file.etag,
      createdAt: file.createdAt.toISOString(),
      updatedAt: file.updatedAt.toISOString(),
    };
  }
}
