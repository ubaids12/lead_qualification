import { NextFunction, Request, Response } from 'express';
import { CampaignValidator } from '../campaign/CampaignValidator';
import { ExportService } from './ExportService';
import { ExportValidator } from './ExportValidator';

export class ExportController {
  constructor(
    private readonly exportService: ExportService,
    private readonly exportValidator: ExportValidator,
    private readonly campaignValidator: CampaignValidator,
  ) {}

  public create = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const campaignId = this.campaignValidator.validateId(req.params.id);
      const dto = this.exportValidator.validateCreate(req.body);
      const job = await this.exportService.requestExport(campaignId, dto);
      res.status(202).json(job);
    } catch (error) {
      next(error);
    }
  };

  public list = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const campaignId = this.campaignValidator.validateId(req.params.id);
      const items = await this.exportService.listExports(campaignId);
      res.status(200).json({ items });
    } catch (error) {
      next(error);
    }
  };

  public getById = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const campaignId = this.campaignValidator.validateId(req.params.id);
      const exportId = this.exportValidator.validateExportId(req.params.exportId);
      const job = await this.exportService.getExportById(campaignId, exportId);
      res.status(200).json(job);
    } catch (error) {
      next(error);
    }
  };
}
