import {
  FileType,
  PrismaClient,
  ProcessingStage,
  StorageProvider,
  UploadedFile,
  UploadStatus,
} from '@prisma/client';

export interface CreateUploadedFileRecord {
  campaignId: string;
  fileType: FileType;
  storageProvider: StorageProvider;
  bucket: string;
  objectKey: string;
  filename: string;
  contentType: string;
  sizeBytes: number;
  isMultipart: boolean;
  uploadId: string | null;
}

export class UploadRepository {
  constructor(private readonly prisma: PrismaClient) {}

  public async create(data: CreateUploadedFileRecord): Promise<UploadedFile> {
    return this.prisma.uploadedFile.create({
      data: {
        campaignId: data.campaignId,
        fileType: data.fileType,
        storageProvider: data.storageProvider,
        bucket: data.bucket,
        objectKey: data.objectKey,
        filename: data.filename,
        contentType: data.contentType,
        sizeBytes: BigInt(data.sizeBytes),
        uploadStatus: UploadStatus.PENDING,
        isMultipart: data.isMultipart,
        uploadId: data.uploadId,
      },
    });
  }

  public async findByIdAndCampaign(
    fileId: string,
    campaignId: string,
  ): Promise<UploadedFile | null> {
    return this.prisma.uploadedFile.findFirst({
      where: {
        id: fileId,
        campaignId,
      },
    });
  }

  public async findManyByCampaign(campaignId: string): Promise<UploadedFile[]> {
    return this.prisma.uploadedFile.findMany({
      where: { campaignId },
      orderBy: { createdAt: 'desc' },
    });
  }

  public async markUploaded(
    fileId: string,
    campaignId: string,
    verifiedSizeBytes: number,
    etag: string | null,
  ): Promise<UploadedFile> {
    return this.prisma.$transaction(async (tx) => {
      const updatedFile = await tx.uploadedFile.update({
        where: { id: fileId },
        data: {
          uploadStatus: UploadStatus.UPLOADED,
          sizeBytes: BigInt(verifiedSizeBytes),
          etag,
        },
      });

      const uploadedTypes = await tx.uploadedFile.findMany({
        where: {
          campaignId,
          uploadStatus: UploadStatus.UPLOADED,
        },
        select: { fileType: true },
        distinct: ['fileType'],
      });

      const hasCsv = uploadedTypes.some((f) => f.fileType === FileType.LEADS_CSV);
      const hasPdf = uploadedTypes.some((f) => f.fileType === FileType.ICP_PDF);

      if (hasCsv && hasPdf) {
        await tx.campaign.updateMany({
          where: {
            id: campaignId,
            currentStage: ProcessingStage.CREATED,
          },
          data: {
            currentStage: ProcessingStage.UPLOADED,
          },
        });
        await tx.processingState.updateMany({
          where: {
            campaignId,
            currentStage: ProcessingStage.CREATED,
          },
          data: {
            currentStage: ProcessingStage.UPLOADED,
          },
        });
      }

      return updatedFile;
    });
  }

  public async markStatus(fileId: string, status: UploadStatus): Promise<UploadedFile> {
    return this.prisma.uploadedFile.update({
      where: { id: fileId },
      data: { uploadStatus: status },
    });
  }
}
