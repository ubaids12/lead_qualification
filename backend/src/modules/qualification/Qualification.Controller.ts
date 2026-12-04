import { NextFunction, Request, Response } from 'express';
import { CampaignValidator } from '../campaign/CampaignValidator';
import { QualificationOrchestrationService } from './QualificationOrchestrationService';

export class QualificationController {
  constructor(
    private readonly orchestrationService: QualificationOrchestrationService,
    private readonly campaignValidator: CampaignValidator,
  ) {}

  public qualify = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const campaignId = this.campaignValidator.validateId(req.params.id);
      const result = await this.orchestrationService.startQualification(campaignId);
      res.status(202).json(result);
    } catch (error) {
      next(error);
    }
  };

  public pause = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const campaignId = this.campaignValidator.validateId(req.params.id);
      const result = await this.orchestrationService.pauseCampaign(campaignId);
      res.status(200).json(result);
    } catch (error) {
      next(error);
    }
  };

  public resume = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const campaignId = this.campaignValidator.validateId(req.params.id);
      const result = await this.orchestrationService.resumeCampaign(campaignId);
      res.status(200).json(result);
    } catch (error) {
      next(error);
    }
  };

  public stopCompanyFit = async (
    req: Request,
    res: Response,
    next: NextFunction,
  ): Promise<void> => {
    try {
      const campaignId = this.campaignValidator.validateId(req.params.id);
      const result = await this.orchestrationService.stopCompanyFitAndRunTitles(campaignId);
      res.status(202).json(result);
    } catch (error) {
      next(error);
    }
  };

  public retry = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const campaignId = this.campaignValidator.validateId(req.params.id);
      const result = await this.orchestrationService.retryStuckOrFailedStage(campaignId);
      res.status(202).json(result);
    } catch (error) {
      next(error);
    }
  };

  public getProgress = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const campaignId = this.campaignValidator.validateId(req.params.id);
      const progress = await this.orchestrationService.getProgress(campaignId);
      res.status(200).json(progress);
    } catch (error) {
      next(error);
    }
  };
}
