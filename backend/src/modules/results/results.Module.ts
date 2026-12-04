import type { PrismaClient } from '@prisma/client';
import type { CampaignRepository } from '../campaign/CampaignRepository';
import type { CampaignValidator } from '../campaign/CampaignValidator';
import { ResultsController } from './Results.Controller';
import { ResultsRepository } from './ResultsRepository';
import { ResultsService } from './ResultsService';
import { ResultsValidator } from './ResultsValidator';

export interface ResultsModuleDeps {
  prisma: PrismaClient;
  campaignRepository: CampaignRepository;
  campaignValidator: CampaignValidator;
}

export interface ResultsModule {
  resultsRepository: ResultsRepository;
  resultsValidator: ResultsValidator;
  resultsService: ResultsService;
  resultsController: ResultsController;
}

export function createResultsModule(deps: ResultsModuleDeps): ResultsModule {
  const resultsRepository = new ResultsRepository(deps.prisma);
  const resultsValidator = new ResultsValidator();
  const resultsService = new ResultsService(deps.campaignRepository, resultsRepository);
  const resultsController = new ResultsController(
    resultsService,
    resultsValidator,
    deps.campaignValidator
  );

  return {
    resultsRepository,
    resultsValidator,
    resultsService,
    resultsController,
  };
}
