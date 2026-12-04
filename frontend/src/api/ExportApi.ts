import { ApiClient, apiClient } from './ApiClient';

export type ExportJobStatus = 'PENDING' | 'PROCESSING' | 'COMPLETED' | 'FAILED';

export interface ExportJob {
  id: string;
  campaignId: string;
  status: ExportJobStatus;
  qualifiedOnly: boolean;
  filename: string;
  rowCount: number;
  sizeBytes: number;
  errorMessage: string | null;
  downloadUrl: string | null;
  expiresAt: string | null;
  completedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export class ExportApi {
  constructor(private readonly client: ApiClient) {}

  public create(campaignId: string, qualifiedOnly = true): Promise<ExportJob> {
    return this.client.post<ExportJob>(`/campaigns/${campaignId}/exports`, { qualifiedOnly });
  }

  public list(campaignId: string): Promise<{ items: ExportJob[] }> {
    return this.client.get<{ items: ExportJob[] }>(`/campaigns/${campaignId}/exports`);
  }

  public getById(campaignId: string, exportId: string): Promise<ExportJob> {
    return this.client.get<ExportJob>(`/campaigns/${campaignId}/exports/${exportId}`);
  }
}

export const exportApi = new ExportApi(apiClient);
