import type { AppConfig } from '../config/AppConfig';
import type { CampaignRepository } from '../modules/campaign/CampaignRepository';
import type { ExportService } from '../modules/export/ExportService';
import { createExportWorkerModule } from '../modules/export/export.Module';
import type { ICPService } from '../modules/icp/ICP.Service';
import { createICPModule } from '../modules/icp/icp.Module';
import type { IngestionService } from '../modules/ingestion/Ingestion.Service';
import { createIngestionModule } from '../modules/ingestion/ingestion.Module';
import type { CompanyQualificationService } from '../modules/qualification/CompanyQualificationService';
import type { PostFitCheckService } from '../modules/qualification/PostFitCheck.Service';
import type { TitleQualificationService } from '../modules/qualification/TitleQualification.Service';
import { createQualificationWorkerModule } from '../modules/qualification/qualification.Module';
import { FastCSVParserPlugin } from '../plugins/csv/FastCSVParserPlugin';
import { PDFParseProcessorPlugin } from '../plugins/pdf/PDFParseProcessorPlugin';
import type { PrismaClientManager } from '../shared/database/PrismaClientManager';
import type { QueueManager } from '../shared/queue/QueueManager';
import { WorkerManager } from '../workers/WorkerManager';
import {
  createAIProviderPlugin,
  createCampaignAIResolver,
  createStoragePlugin,
  InfraContainer,
  PLUGIN_KEYS,
} from './InfraContainer';

export interface WorkerContainer {
  readonly config: AppConfig;
  readonly prismaManager: PrismaClientManager;
  readonly queueManager: QueueManager;
  readonly workerManager: WorkerManager;
  readonly campaignRepository: CampaignRepository;
  readonly icpService: ICPService;
  readonly ingestionService: IngestionService;
  readonly companyQualificationService: CompanyQualificationService;
  readonly titleQualificationService: TitleQualificationService;
  readonly postFitCheckService: PostFitCheckService;
  readonly exportService: ExportService;
  initialize(): Promise<void>;
  shutdown(): Promise<void>;
}

export function createWorkerContainer(): WorkerContainer {
  const infra = new InfraContainer('worker');

  const storagePlugin = createStoragePlugin(infra.config);
  const csvParserPlugin = new FastCSVParserPlugin();
  const pdfProcessorPlugin = new PDFParseProcessorPlugin();
  const aiProviderPlugin = createAIProviderPlugin(infra.config);

  infra.pluginRegistry.register(PLUGIN_KEYS.STORAGE, storagePlugin);
  infra.pluginRegistry.register(PLUGIN_KEYS.CSV_PARSER, csvParserPlugin);
  infra.pluginRegistry.register(PLUGIN_KEYS.PDF_PROCESSOR, pdfProcessorPlugin);
  infra.pluginRegistry.register(PLUGIN_KEYS.AI_PROVIDER, aiProviderPlugin);

  const prisma = infra.prismaManager.getClient();
  const resolveAIProvider = createCampaignAIResolver(prisma, infra.config, aiProviderPlugin);

  const ingestionModule = createIngestionModule({
    prisma,
    storagePlugin,
    csvParserPlugin,
    batchSize: infra.config.worker.ingestionBatchSize,
    concurrency: infra.config.worker.ingestionConcurrency,
  });

  const icpModule = createICPModule({
    prisma,
    storagePlugin,
    pdfProcessorPlugin,
    aiProviderPlugin,
    concurrency: infra.config.worker.icpExtractionConcurrency,
    resolveAIProvider,
  });

  const qualificationModule = createQualificationWorkerModule({
    prisma,
    queueManager: infra.queueManager,
    aiProviderPlugin,
    companyQualBatchSize: infra.config.worker.companyQualBatchSize,
    companyQualConcurrency: infra.config.worker.companyQualConcurrency,
    titleQualBatchSize: infra.config.worker.titleQualBatchSize,
    titleQualConcurrency: infra.config.worker.titleQualConcurrency,
    postCheckBatchSize: infra.config.worker.postCheckBatchSize,
    resolveAIProvider,
  });

  const exportModule = createExportWorkerModule({
    prisma,
    storagePlugin,
    queueManager: infra.queueManager,
    uploadConfig: infra.config.upload,
  });

  const workerManager = new WorkerManager(
    infra.queueManager,
    ingestionModule.leadIngestionWorker,
    icpModule.icpExtractionWorker,
    qualificationModule.companyQualificationWorker,
    qualificationModule.titleQualificationWorker,
    qualificationModule.postFitCheckWorker,
    exportModule.exportWorker
  );

  return {
    config: infra.config,
    prismaManager: infra.prismaManager,
    queueManager: infra.queueManager,
    workerManager,
    campaignRepository: icpModule.campaignRepository,
    icpService: icpModule.icpService,
    ingestionService: ingestionModule.ingestionService,
    companyQualificationService: qualificationModule.companyQualificationService,
    titleQualificationService: qualificationModule.titleQualificationService,
    postFitCheckService: qualificationModule.postFitCheckService,
    exportService: exportModule.exportService,
    initialize: () => infra.initialize(),
    shutdown: () => infra.shutdown(),
  };
}
