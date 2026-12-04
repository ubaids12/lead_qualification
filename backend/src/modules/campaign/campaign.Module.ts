import type { PrismaClient } from '@prisma/client';
import { CampaignController } from './Campaign.Controller';
import { CampaignRepository } from './CampaignRepository';
import { CampaignService } from './Campaign.Service';
import { CampaignValidator } from './CampaignValidator';

export interface CampaignModuleDeps {
  prisma: PrismaClient;
}

export interface CampaignModule {
  campaignRepository: CampaignRepository;
  campaignService: CampaignService;
  campaignValidator: CampaignValidator;
  campaignController: CampaignController;
}

export function createCampaignModule(deps: CampaignModuleDeps): CampaignModule {
  const campaignRepository = new CampaignRepository(deps.prisma);
  const campaignService = new CampaignService(campaignRepository);
  const campaignValidator = new CampaignValidator();
  const campaignController = new CampaignController(campaignService, campaignValidator);

  return {
    campaignRepository,
    campaignService,
    campaignValidator,
    campaignController,
  };
}
