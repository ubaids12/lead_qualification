import { NextFunction, Request, Response } from 'express';
import { CampaignValidator } from '../campaign/CampaignValidator';
import { AnalyticsService } from './AnalyticsService';

export class AnalyticsController {
  constructor(
    private readonly analyticsService: AnalyticsService,
    private readonly campaignValidator: CampaignValidator,
  ) {}

  public getAnalytics = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const campaignId = this.campaignValidator.validateId(req.params.id);
      const analytics = await this.analyticsService.getCampaignAnalytics(campaignId);
      res.status(200).json(analytics);
    } catch (error) {
      next(error);
    }
  };
}
