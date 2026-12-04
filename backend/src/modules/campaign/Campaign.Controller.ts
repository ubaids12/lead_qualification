import { NextFunction, Request, Response } from 'express';
import { CampaignService } from './Campaign.Service';
import { CampaignValidator } from './CampaignValidator';

export class CampaignController {
  constructor(
    private readonly campaignService: CampaignService,
    private readonly campaignValidator: CampaignValidator,
  ) { }

  public create = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const dto = this.campaignValidator.validateCreate(req.body);
      const campaign = await this.campaignService.createCampaign(dto);
      res.status(201).json(campaign);
    } catch (error) {
      next(error);
    }
  };

  public list = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const query = this.campaignValidator.validateListQuery(req.query);
      const result = await this.campaignService.listCampaigns(query);
      res.status(200).json(result);
    } catch (error) {
      next(error);
    }
  };

  public getById = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const id = this.campaignValidator.validateId(req.params.id);
      const campaign = await this.campaignService.getCampaignById(id);
      res.status(200).json(campaign);
    } catch (error) {
      next(error);
    }
  };

  public getStatus = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const id = this.campaignValidator.validateId(req.params.id);
      const status = await this.campaignService.getCampaignStatus(id);
      res.status(200).json(status);
    } catch (error) {
      next(error);
    }
  };

  public update = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const id = this.campaignValidator.validateId(req.params.id);
      const dto = this.campaignValidator.validateUpdate(req.body);
      const updated = await this.campaignService.updateCampaign(id, dto);
      res.status(200).json(updated);
    } catch (error) {
      next(error);
    }
  };

  public remove = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const id = this.campaignValidator.validateId(req.params.id);
      await this.campaignService.deleteCampaign(id);
      res.status(200).json({ deleted: true, id });
    } catch (error) {
      next(error);
    }
  };
}
