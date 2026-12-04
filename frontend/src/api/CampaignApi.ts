import { ApiClient, apiClient } from './ApiClient';

export type CampaignStatus = 'DRAFT' | 'ACTIVE' | 'PAUSED' | 'COMPLETED' | 'FAILED';
export type AIProviderName = 'openai' | 'gemini' | 'groq' | 'cloudflare' | 'nvidia';

export interface CampaignAIConfigPublic {
  provider: AIProviderName;
  model: string | null;
  accountId: string | null;
  hasApiKey: boolean;
  fallbackToSystem: boolean;
}

export interface CampaignAIConfigInput {
  provider: AIProviderName;
  apiKey?: string;
  model?: string | null;
  accountId?: string | null;
  fallbackToSystem?: boolean;
}

export interface Campaign {
  id: string;
  name: string;
  description: string | null;
  organizationId: string | null;
  status: CampaignStatus;
  currentStage: string;
  aiConfig: CampaignAIConfigPublic | null;
  createdAt: string;
  updatedAt: string;
}

export interface CampaignStatusResponse {
  id: string;
  name: string;
  status: CampaignStatus;
  currentStage: string;
  processing: {
    status: string;
    currentStage: string;
    isPaused: boolean;
    pausedAtStage: string | null;
    startedAt: string | null;
    completedAt: string | null;
    lastError: string | null;
    updatedAt: string;
  } | null;
  updatedAt: string;
}

export interface PaginatedCampaignsResponse {
  items: Campaign[];
  pagination: {
    page: number;
    pageSize: number;
    totalItems: number;
    totalPages: number;
  };
}

export interface CreateCampaignInput {
  name: string;
  description?: string;
  aiConfig?: CampaignAIConfigInput | null;
}

export interface UpdateCampaignInput {
  name?: string;
  description?: string | null;
  status?: CampaignStatus;
  aiConfig?: CampaignAIConfigInput | null;
}

export class CampaignApi {
  constructor(private readonly client: ApiClient) {}

  public list(page = 1, pageSize = 10): Promise<PaginatedCampaignsResponse> {
    const params = new URLSearchParams({
      page: String(page),
      pageSize: String(pageSize),
    });
    return this.client.get<PaginatedCampaignsResponse>(`/campaigns?${params.toString()}`);
  }

  public create(input: CreateCampaignInput): Promise<Campaign> {
    return this.client.post<Campaign>('/campaigns', input);
  }

  public getById(id: string): Promise<Campaign> {
    return this.client.get<Campaign>(`/campaigns/${id}`);
  }

  public getStatus(id: string): Promise<CampaignStatusResponse> {
    return this.client.get<CampaignStatusResponse>(`/campaigns/${id}/status`);
  }

  public update(id: string, input: UpdateCampaignInput): Promise<Campaign> {
    return this.client.patch<Campaign>(`/campaigns/${id}`, input);
  }

  public remove(id: string): Promise<{ deleted: boolean; id: string }> {
    return this.client.delete<{ deleted: boolean; id: string }>(`/campaigns/${id}`);
  }
}

export const campaignApi = new CampaignApi(apiClient);
