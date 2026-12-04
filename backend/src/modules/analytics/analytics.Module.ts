import type { PrismaClient } from '@prisma/client';
import type { CampaignRepository } from '../campaign/CampaignRepository';
import type { CampaignValidator } from '../campaign/CampaignValidator';
import { AnalyticsController } from './Analytics.Controller';
import { AnalyticsRepository } from './AnalyticsRepository';
import { AnalyticsService } from './AnalyticsService';

export interface AnalyticsModuleDeps {
  prisma: PrismaClient;
  campaignRepository: CampaignRepository;
  campaignValidator: CampaignValidator;
}

export interface AnalyticsModule {
  analyticsRepository: AnalyticsRepository;
  analyticsService: AnalyticsService;
  analyticsController: AnalyticsController;
}

export function createAnalyticsModule(deps: AnalyticsModuleDeps): AnalyticsModule {
  const analyticsRepository = new AnalyticsRepository(deps.prisma);
  const analyticsService = new AnalyticsService(
    deps.campaignRepository,
    analyticsRepository
  );
  const analyticsController = new AnalyticsController(
    analyticsService,
    deps.campaignValidator
  );

  return {
    analyticsRepository,
    analyticsService,
    analyticsController,
  };
}
