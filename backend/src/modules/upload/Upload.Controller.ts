import { NextFunction, Request, Response } from 'express';
import { CampaignValidator } from '../campaign/CampaignValidator';
import { UploadService } from './Upload.Service';
import { UploadValidator } from './UploadValidator';

export class UploadController {
  constructor(
    private readonly uploadService: UploadService,
    private readonly uploadValidator: UploadValidator,
    private readonly campaignValidator: CampaignValidator,
  ) { }

  public list = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const campaignId = this.campaignValidator.validateId(req.params.id);
      const files = await this.uploadService.listUploads(campaignId);
      res.status(200).json({ items: files });
    } catch (error) {
      next(error);
    }
  };

  public init = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const campaignId = this.campaignValidator.validateId(req.params.id);
      const dto = this.uploadValidator.validateInit(req.body);
      const result = await this.uploadService.initUpload(campaignId, dto);
      res.status(201).json(result);
    } catch (error) {
      next(error);
    }
  };

  public complete = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const campaignId = this.campaignValidator.validateId(req.params.id);
      const fileId = this.uploadValidator.validateFileId(req.params.fileId);
      const dto = this.uploadValidator.validateComplete(req.body);
      const file = await this.uploadService.completeUpload(campaignId, fileId, dto);
      res.status(200).json(file);
    } catch (error) {
      next(error);
    }
  };

  public abort = async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    try {
      const campaignId = this.campaignValidator.validateId(req.params.id);
      const fileId = this.uploadValidator.validateFileId(req.params.fileId);
      const file = await this.uploadService.abortUpload(campaignId, fileId);
      res.status(200).json(file);
    } catch (error) {
      next(error);
    }
  };
}
