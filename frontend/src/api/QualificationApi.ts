import { ApiClient, apiClient } from './ApiClient';
import { CampaignStatus } from './CampaignApi';

export interface BatchProgress {
  stage: string;
  status: string;
  processedCount: number;
  importedCount: number;
  rejectedCount: number;
  duplicateCount: number;
  malformedCount: number;
  totalCount: number;
  retryCount: number;
  cursorId: string | null;
  lastError: string | null;
  startedAt: string | null;
  completedAt: string | null;
  updatedAt: string;
}

export interface CampaignProgressResponse {
  campaignId: string;
  campaignStatus: CampaignStatus;
  currentStage: string;
  isPaused: boolean;
  pausedAtStage: string | null;
  batches: BatchProgress[];
}

export class QualificationApi {
  constructor(private readonly client: ApiClient) {}

  public getProgress(campaignId: string): Promise<CampaignProgressResponse> {
    return this.client.get<CampaignProgressResponse>(`/campaigns/${campaignId}/progress`);
  }

  public start(campaignId: string): Promise<{ status: string; stage: string }> {
    return this.client.post<{ status: string; stage: string }>(
      `/campaigns/${campaignId}/qualify`,
      {},
    );
  }

  public pause(campaignId: string): Promise<{ status: CampaignStatus; pausedAtStage: string }> {
    return this.client.post<{ status: CampaignStatus; pausedAtStage: string }>(
      `/campaigns/${campaignId}/pause`,
      {},
    );
  }

  public resume(campaignId: string): Promise<{ status: string; stage: string }> {
    return this.client.post<{ status: string; stage: string }>(
      `/campaigns/${campaignId}/resume`,
      {},
    );
  }

  public stopCompanyFit(campaignId: string): Promise<{ status: CampaignStatus; stage: string }> {
    return this.client.post<{ status: CampaignStatus; stage: string }>(
      `/campaigns/${campaignId}/stop-company-fit`,
      {},
    );
  }

  public retry(campaignId: string): Promise<{ status: CampaignStatus; stage: string }> {
    return this.client.post<{ status: CampaignStatus; stage: string }>(
      `/campaigns/${campaignId}/retry`,
      {},
    );
  }
}

export const qualificationApi = new QualificationApi(apiClient);
