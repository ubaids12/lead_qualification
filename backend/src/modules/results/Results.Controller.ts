import { NextFunction, Request, Response } from 'express';
import { CampaignValidator } from '../campaign/CampaignValidator';
import { ResultsService } from './ResultsService';
import { ResultsValidator } from './ResultsValidator';

export class ResultsController {
  constructor(
    private readonly resultsService: ResultsService,
    private readonly resultsValidator: ResultsValidator,
    private readonly campaignValidator: CampaignValidator,
  ) {}

  public listLeads = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const campaignId = this.campaignValidator.validateId(req.params.id);
      const query = this.resultsValidator.validateQuery(req.query);
      const result = await this.resultsService.getLeadResults(campaignId, query);
      res.status(200).json(result);
    } catch (error) {
      next(error);
    }
  };
}
