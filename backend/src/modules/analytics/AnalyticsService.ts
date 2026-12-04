import { NotFoundError } from '../../shared/errors/AppError';
import { CampaignRepository } from '../campaign/CampaignRepository';
import { CampaignAnalyticsDTO } from './AnalyticsDTOs';
import { AnalyticsRepository } from './AnalyticsRepository';

export class AnalyticsService {
  constructor(
    private readonly campaignRepository: CampaignRepository,
    private readonly analyticsRepository: AnalyticsRepository,
  ) {}

  public async getCampaignAnalytics(campaignId: string): Promise<CampaignAnalyticsDTO> {
    const campaign = await this.campaignRepository.findById(campaignId);
    if (!campaign) {
      throw new NotFoundError(`Campaign with ID "${campaignId}" not found`);
    }

    return this.analyticsRepository.getCampaignAnalytics(campaignId);
  }
}
