import type { PrismaClient } from '@prisma/client';
import type { IAIProviderPlugin } from '../../plugins/contracts/IAIProviderPlugin';
import type { IPDFProcessorPlugin } from '../../plugins/contracts/IPDFProcessorPlugin';
import type { IStoragePlugin } from '../../plugins/contracts/IStoragePlugin';
import { ICPExtractionWorker } from '../../workers/ICPExtractionWorker';
import { CampaignRepository } from '../campaign/CampaignRepository';
import { PromptRepository } from '../prompt/PromptRepository';
import { PromptService } from '../prompt/Prompt.Service';
import { ICPRepository } from './ICPRepository';
import { ICPService } from './ICP.Service';

export interface ICPModuleDeps {
  prisma: PrismaClient;
  storagePlugin: IStoragePlugin;
  pdfProcessorPlugin: IPDFProcessorPlugin;
  aiProviderPlugin: IAIProviderPlugin;
  concurrency: number;
  resolveAIProvider?: (campaignId: string) => Promise<IAIProviderPlugin>;
}

export interface ICPModule {
  campaignRepository: CampaignRepository;
  icpRepository: ICPRepository;
  icpService: ICPService;
  icpExtractionWorker: ICPExtractionWorker;
}

export function createICPModule(deps: ICPModuleDeps): ICPModule {
  const campaignRepository = new CampaignRepository(deps.prisma);
  const icpRepository = new ICPRepository(deps.prisma);
  const promptRepository = new PromptRepository(deps.prisma);
  const promptService = new PromptService(campaignRepository, icpRepository, promptRepository);

  const icpService = new ICPService(
    icpRepository,
    deps.storagePlugin,
    deps.pdfProcessorPlugin,
    deps.aiProviderPlugin,
    promptService,
    deps.resolveAIProvider,
  );
  const icpExtractionWorker = new ICPExtractionWorker(icpService, deps.concurrency);

  return {
    campaignRepository,
    icpRepository,
    icpService,
    icpExtractionWorker,
  };
}
