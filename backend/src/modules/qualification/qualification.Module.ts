import type { PrismaClient } from '@prisma/client';
import type { QueueManager } from '../../shared/queue/QueueManager';
import type { IAIProviderPlugin } from '../../plugins/contracts/IAIProviderPlugin';
import { CompanyQualificationWorker } from '../../workers/CompanyQualificationWorker';
import { PostFitCheckWorker } from '../../workers/PostFitCheckWorker';
import { TitleQualificationWorker } from '../../workers/TitleQualificationWorker';
import type { CampaignValidator } from '../campaign/CampaignValidator';
import { CompanyQualificationService } from './CompanyQualificationService';
import { PostFitCheckService } from './PostFitCheck.Service';
import { QualificationController } from './Qualification.Controller';
import { QualificationOrchestrationService } from './QualificationOrchestrationService';
import { TitleQualificationService } from './TitleQualification.Service';

export interface QualificationApiModuleDeps {
  prisma: PrismaClient;
  queueManager: QueueManager;
  campaignValidator: CampaignValidator;
}

export interface QualificationApiModule {
  qualificationOrchestrationService: QualificationOrchestrationService;
  qualificationController: QualificationController;
}

export function createQualificationApiModule(
  deps: QualificationApiModuleDeps
): QualificationApiModule {
  const qualificationOrchestrationService = new QualificationOrchestrationService(
    deps.prisma,
    deps.queueManager
  );
  const qualificationController = new QualificationController(
    qualificationOrchestrationService,
    deps.campaignValidator
  );

  return {
    qualificationOrchestrationService,
    qualificationController,
  };
}

export interface QualificationWorkerModuleDeps {
  prisma: PrismaClient;
  queueManager: QueueManager;
  aiProviderPlugin: IAIProviderPlugin;
  companyQualBatchSize: number;
  companyQualConcurrency: number;
  titleQualBatchSize: number;
  titleQualConcurrency: number;
  postCheckBatchSize: number;
  resolveAIProvider?: (campaignId: string) => Promise<IAIProviderPlugin>;
}

export interface QualificationWorkerModule {
  companyQualificationService: CompanyQualificationService;
  titleQualificationService: TitleQualificationService;
  postFitCheckService: PostFitCheckService;
  companyQualificationWorker: CompanyQualificationWorker;
  titleQualificationWorker: TitleQualificationWorker;
  postFitCheckWorker: PostFitCheckWorker;
}

export function createQualificationWorkerModule(
  deps: QualificationWorkerModuleDeps
): QualificationWorkerModule {
  const companyQualificationService = new CompanyQualificationService(
    deps.prisma,
    deps.aiProviderPlugin,
    deps.companyQualBatchSize,
    deps.queueManager,
    deps.resolveAIProvider,
  );
  const titleQualificationService = new TitleQualificationService(
    deps.prisma,
    deps.aiProviderPlugin,
    deps.titleQualBatchSize,
    deps.queueManager,
    deps.resolveAIProvider,
  );
  const postFitCheckService = new PostFitCheckService(
    deps.prisma,
    deps.postCheckBatchSize
  );

  const companyQualificationWorker = new CompanyQualificationWorker(
    companyQualificationService,
    deps.companyQualConcurrency
  );
  const titleQualificationWorker = new TitleQualificationWorker(
    titleQualificationService,
    deps.titleQualConcurrency
  );
  const postFitCheckWorker = new PostFitCheckWorker(postFitCheckService, 2);

  return {
    companyQualificationService,
    titleQualificationService,
    postFitCheckService,
    companyQualificationWorker,
    titleQualificationWorker,
    postFitCheckWorker,
  };
}
