import { ApiClient, apiClient } from './ApiClient';

export type UploadFileType = 'LEADS_CSV' | 'ICP_PDF';
export type UploadStatus = 'PENDING' | 'UPLOADED' | 'FAILED' | 'ABORTED';

export interface UploadedFileRecord {
  id: string;
  campaignId: string;
  fileType: UploadFileType | 'EXPORT_CSV';
  storageProvider: 'MINIO' | 'S3';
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

export interface PresignedPart {
  partNumber: number;
  url: string;
}

export interface InitUploadResponse {
  file: UploadedFileRecord;
  isMultipart: boolean;
  uploadUrl?: string;
  uploadId?: string;
  chunkSizeBytes?: number;
  concurrency: number;
  parts?: PresignedPart[];
  expiresInSeconds: number;
}

export interface InitUploadInput {
  fileType: UploadFileType;
  filename: string;
  contentType: string;
  sizeBytes: number;
}

export interface CompletedPart {
  partNumber: number;
  etag: string;
}

export class UploadApi {
  constructor(private readonly client: ApiClient) {}

  public list(campaignId: string): Promise<{ items: UploadedFileRecord[] }> {
    return this.client.get<{ items: UploadedFileRecord[] }>(`/campaigns/${campaignId}/uploads`);
  }

  public init(campaignId: string, input: InitUploadInput): Promise<InitUploadResponse> {
    return this.client.post<InitUploadResponse>(`/campaigns/${campaignId}/uploads/init`, input);
  }

  public complete(
    campaignId: string,
    fileId: string,
    parts?: CompletedPart[],
  ): Promise<UploadedFileRecord> {
    return this.client.post<UploadedFileRecord>(
      `/campaigns/${campaignId}/uploads/${fileId}/complete`,
      parts ? { parts } : {},
    );
  }

  public abort(campaignId: string, fileId: string): Promise<UploadedFileRecord> {
    return this.client.post<UploadedFileRecord>(
      `/campaigns/${campaignId}/uploads/${fileId}/abort`,
      {},
    );
  }
}

export const uploadApi = new UploadApi(apiClient);
