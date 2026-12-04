import { ApiClient, apiClient } from './ApiClient';

export type PromptType = 'COMPANY_FIT' | 'TITLE_FIT';
export type PromptApprovalStatus = 'DRAFT' | 'APPROVED';

export interface CampaignPrompt {
  id: string;
  campaignId: string;
  promptType: PromptType;
  content: string;
  version: number;
  approvalStatus: PromptApprovalStatus;
  approvedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface StructuredICPData {
  summary: string;
  targetIndustries: string[];
  companySizes: string[];
  geographies: string[];
  targetTitles: string[];
  excludedCriteria: string[];
  keySignals: string[];
}

export interface CampaignPromptsBundle {
  campaignId: string;
  icpStatus: string | null;
  icpStructuredData: StructuredICPData | null;
  prompts: CampaignPrompt[];
  allApproved: boolean;
}

export class PromptApi {
  constructor(private readonly client: ApiClient) {}

  public getPrompts(campaignId: string): Promise<CampaignPromptsBundle> {
    return this.client.get<CampaignPromptsBundle>(`/campaigns/${campaignId}/prompts`);
  }

  public generate(campaignId: string): Promise<CampaignPromptsBundle> {
    return this.client.post<CampaignPromptsBundle>(`/campaigns/${campaignId}/prompts/generate`, {});
  }

  public update(campaignId: string, type: PromptType, content: string): Promise<CampaignPrompt> {
    return this.client.patch<CampaignPrompt>(`/campaigns/${campaignId}/prompts/${type}`, { content });
  }

  public approveAll(campaignId: string): Promise<CampaignPromptsBundle> {
    return this.client.post<CampaignPromptsBundle>(`/campaigns/${campaignId}/prompts/approve`, {});
  }

  public startQualification(campaignId: string): Promise<{ status: string; stage: string }> {
    return this.client.post<{ status: string; stage: string }>(
      `/campaigns/${campaignId}/qualify`,
      {},
    );
  }
}

export const promptApi = new PromptApi(apiClient);
