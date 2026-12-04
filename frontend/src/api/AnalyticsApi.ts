import { ApiClient, apiClient } from './ApiClient';

export interface CampaignAnalytics {
  campaignId: string;
  totalInputRows: number;
  totalImportedLeads: number;
  blankEmailDrops: number;
  malformedEmailDrops: number;
  duplicateEmailDrops: number;
  remainingLeadsAfterPreprocessing: number;
  uniqueCompaniesIdentified: number;
  companyFitCount: number;
  companyNoFitCount: number;
  leadsPassingCompanyFit: number;
  uniqueTitlesEvaluated: number;
  titleFitCount: number;
  titleNoFitCount: number;
  leadsPassingTitleFit: number;
  personalEmailDrops: number;
  domainMismatchDrops: number;
  finalQualifiedLeads: number;
}

export class AnalyticsApi {
  constructor(private readonly client: ApiClient) {}

  public getAnalytics(campaignId: string): Promise<CampaignAnalytics> {
    return this.client.get<CampaignAnalytics>(`/campaigns/${campaignId}/analytics`);
  }
}

export const analyticsApi = new AnalyticsApi(apiClient);
