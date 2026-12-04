import type { AppConfig } from '../config/AppConfig';
import type { AnalyticsController } from '../modules/analytics/Analytics.Controller';
import { createAnalyticsModule } from '../modules/analytics/analytics.Module';
import type { CampaignController } from '../modules/campaign/Campaign.Controller';
import type { CampaignRepository } from '../modules/campaign/CampaignRepository';
import { createCampaignModule } from '../modules/campaign/campaign.Module';
import type { ExportController } from '../modules/export/Export.Controller';
import { createExportApiModule } from '../modules/export/export.Module';
import type { PromptController } from '../modules/prompt/Prompt.Controller';
import type { PromptService } from '../modules/prompt/Prompt.Service';
import { createPromptModule } from '../modules/prompt/prompt.Module';
import type { QualificationController } from '../modules/qualification/Qualification.Controller';
import { createQualificationApiModule } from '../modules/qualification/qualification.Module';
import type { ResultsController } from '../modules/results/Results.Controller';
import { createResultsModule } from '../modules/results/results.Module';
import type { UploadController } from '../modules/upload/Upload.Controller';
import { createUploadModule } from '../modules/upload/upload.Module';
import type { IStoragePlugin } from '../plugins/contracts/IStoragePlugin';
import type { PrismaClientManager } from '../shared/database/PrismaClientManager';
import { ErrorHandlerMiddleware } from '../shared/middleware/ErrorHandlerMiddleware';
import type { QueueManager } from '../shared/queue/QueueManager';
import { createStoragePlugin, InfraContainer, PLUGIN_KEYS } from './InfraContainer';

export interface ApiContainer {
  readonly config: AppConfig;
  readonly prismaManager: PrismaClientManager;
  readonly queueManager: QueueManager;
  readonly errorHandler: ErrorHandlerMiddleware;
  readonly storagePlugin: IStoragePlugin;
  readonly campaignRepository: CampaignRepository;
  readonly campaignController: CampaignController;
  readonly uploadController: UploadController;
  readonly promptService: PromptService;
  readonly promptController: PromptController;
  readonly qualificationController: QualificationController;
  readonly resultsController: ResultsController;
  readonly analyticsController: AnalyticsController;
  readonly exportController: ExportController;
  checkStorageHealth(): Promise<boolean>;
  initialize(): Promise<void>;
  shutdown(): Promise<void>;
}

export function createApiContainer(): ApiContainer {
  const infra = new InfraContainer('api');

  const storagePlugin = createStoragePlugin(infra.config);
  infra.pluginRegistry.register(PLUGIN_KEYS.STORAGE, storagePlugin);

  const prisma = infra.prismaManager.getClient();
  const errorHandler = new ErrorHandlerMiddleware();

  const campaignModule = createCampaignModule({ prisma });

  const uploadModule = createUploadModule({
    prisma,
    campaignRepository: campaignModule.campaignRepository,
    campaignValidator: campaignModule.campaignValidator,
    storagePlugin,
    uploadConfig: infra.config.upload,
    queueManager: infra.queueManager,
  });

  const promptModule = createPromptModule({
    prisma,
    campaignRepository: campaignModule.campaignRepository,
    campaignValidator: campaignModule.campaignValidator,
  });

  const qualificationModule = createQualificationApiModule({
    prisma,
    queueManager: infra.queueManager,
    campaignValidator: campaignModule.campaignValidator,
  });

  const resultsModule = createResultsModule({
    prisma,
    campaignRepository: campaignModule.campaignRepository,
    campaignValidator: campaignModule.campaignValidator,
  });

  const analyticsModule = createAnalyticsModule({
    prisma,
    campaignRepository: campaignModule.campaignRepository,
    campaignValidator: campaignModule.campaignValidator,
  });

  const exportModule = createExportApiModule({
    prisma,
    storagePlugin,
    queueManager: infra.queueManager,
    uploadConfig: infra.config.upload,
    campaignRepository: campaignModule.campaignRepository,
    campaignValidator: campaignModule.campaignValidator,
  });

  return {
    config: infra.config,
    prismaManager: infra.prismaManager,
    queueManager: infra.queueManager,
    errorHandler,
    storagePlugin,
    campaignRepository: campaignModule.campaignRepository,
    campaignController: campaignModule.campaignController,
    uploadController: uploadModule.uploadController,
    promptService: promptModule.promptService,
    promptController: promptModule.promptController,
    qualificationController: qualificationModule.qualificationController,
    resultsController: resultsModule.resultsController,
    analyticsController: analyticsModule.analyticsController,
    exportController: exportModule.exportController,
    checkStorageHealth: () => storagePlugin.checkHealth(),
    initialize: () => infra.initialize(),
    shutdown: () => infra.shutdown(),
  };
}
