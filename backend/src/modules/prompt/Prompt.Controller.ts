import { NextFunction, Request, Response } from 'express';
import { CampaignValidator } from '../campaign/CampaignValidator';
import { PromptService } from './Prompt.Service';
import { PromptValidator } from './PromptValidator';

export class PromptController {
  constructor(
    private readonly promptService: PromptService,
    private readonly promptValidator: PromptValidator,
    private readonly campaignValidator: CampaignValidator,
  ) {}

  public getPrompts = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const campaignId = this.campaignValidator.validateId(req.params.id);
      const bundle = await this.promptService.getPrompts(campaignId);
      res.status(200).json(bundle);
    } catch (error) {
      next(error);
    }
  };

  public generate = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const campaignId = this.campaignValidator.validateId(req.params.id);
      const bundle = await this.promptService.generateFromICP(campaignId);
      res.status(201).json(bundle);
    } catch (error) {
      next(error);
    }
  };

  public update = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const campaignId = this.campaignValidator.validateId(req.params.id);
      const promptType = this.promptValidator.validateType(req.params.type);
      const dto = this.promptValidator.validateUpdate(req.body);
      const updated = await this.promptService.updatePrompt(campaignId, promptType, dto);
      res.status(200).json(updated);
    } catch (error) {
      next(error);
    }
  };

  public approve = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const campaignId = this.campaignValidator.validateId(req.params.id);
      const bundle = await this.promptService.approvePrompts(campaignId);
      res.status(200).json(bundle);
    } catch (error) {
      next(error);
    }
  };
}
