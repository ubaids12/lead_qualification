import { FileType, StorageProvider, UploadStatus } from '@prisma/client';
import { CompletedPartInput, PresignedPartUrl } from '../../plugins/contracts/IStoragePlugin';

export interface InitUploadDTO {
  fileType: Extract<FileType, 'LEADS_CSV' | 'ICP_PDF'>;
  filename: string;
  contentType: string;
  sizeBytes: number;
}

export interface CompleteUploadDTO {
  parts?: CompletedPartInput[];
}

export interface UploadedFileResponseDTO {
  id: string;
  campaignId: string;
  fileType: FileType;
  storageProvider: StorageProvider;
  bucket: string;
  objectKey: string;
  filename: string;
  contentType: string;
  sizeBytes: number;
  uploadStatus: UploadStatus;
  isMultipart: boolean;
  etag: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface InitUploadResponseDTO {
  file: UploadedFileResponseDTO;
  isMultipart: boolean;
  uploadUrl?: string;
  uploadId?: string;
  chunkSizeBytes?: number;
  concurrency: number;
  parts?: PresignedPartUrl[];
  expiresInSeconds: number;
}
