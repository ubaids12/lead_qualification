import type { PrismaClient } from '@prisma/client';
import type { CampaignRepository } from '../campaign/CampaignRepository';
import type { CampaignValidator } from '../campaign/CampaignValidator';
import { ICPRepository } from '../icp/ICPRepository';
import { PromptController } from './Prompt.Controller';
import { PromptRepository } from './PromptRepository';
import { PromptService } from './Prompt.Service';
import { PromptValidator } from './PromptValidator';

export interface PromptModuleDeps {
  prisma: PrismaClient;
  campaignRepository: CampaignRepository;
  campaignValidator: CampaignValidator;
}

export interface PromptModule {
  icpRepository: ICPRepository;
  promptRepository: PromptRepository;
  promptValidator: PromptValidator;
  promptService: PromptService;
  promptController: PromptController;
}

export function createPromptModule(deps: PromptModuleDeps): PromptModule {
  const icpRepository = new ICPRepository(deps.prisma);
  const promptRepository = new PromptRepository(deps.prisma);
  const promptValidator = new PromptValidator();
  const promptService = new PromptService(
    deps.campaignRepository,
    icpRepository,
    promptRepository
  );
  const promptController = new PromptController(
    promptService,
    promptValidator,
    deps.campaignValidator
  );

  return {
    icpRepository,
    promptRepository,
    promptValidator,
    promptService,
    promptController,
  };
}
