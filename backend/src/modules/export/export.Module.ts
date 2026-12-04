import type { PrismaClient } from '@prisma/client';
import type { UploadConfig } from '../../config/AppConfig';
import type { QueueManager } from '../../shared/queue/QueueManager';
import type { IStoragePlugin } from '../../plugins/contracts/IStoragePlugin';
import { ExportWorker } from '../../workers/ExportWorker';
import { CampaignRepository } from '../campaign/CampaignRepository';
import { CampaignValidator } from '../campaign/CampaignValidator';
import { ExportController } from './Export.Controller';
import { ExportRepository } from './ExportRepository';
import { ExportService } from './ExportService';
import { ExportValidator } from './ExportValidator';

export interface ExportModuleDeps {
  prisma: PrismaClient;
  storagePlugin: IStoragePlugin;
  queueManager: QueueManager;
  uploadConfig: UploadConfig;
  campaignRepository?: CampaignRepository;
  campaignValidator?: CampaignValidator;
}

export interface ExportApiModule {
  exportRepository: ExportRepository;
  exportValidator: ExportValidator;
  exportService: ExportService;
  exportController: ExportController;
}

export interface ExportWorkerModule {
  exportRepository: ExportRepository;
  exportService: ExportService;
  exportWorker: ExportWorker;
}

export function createExportApiModule(deps: ExportModuleDeps): ExportApiModule {
  const campaignRepository =
    deps.campaignRepository ?? new CampaignRepository(deps.prisma);
  const campaignValidator = deps.campaignValidator ?? new CampaignValidator();
  const exportRepository = new ExportRepository(deps.prisma);
  const exportValidator = new ExportValidator();
  const exportService = new ExportService(
    campaignRepository,
    exportRepository,
    deps.storagePlugin,
    deps.queueManager,
    deps.uploadConfig
  );
  const exportController = new ExportController(
    exportService,
    exportValidator,
    campaignValidator
  );

  return {
    exportRepository,
    exportValidator,
    exportService,
    exportController,
  };
}

export function createExportWorkerModule(deps: ExportModuleDeps): ExportWorkerModule {
  const campaignRepository =
    deps.campaignRepository ?? new CampaignRepository(deps.prisma);
  const exportRepository = new ExportRepository(deps.prisma);
  const exportService = new ExportService(
    campaignRepository,
    exportRepository,
    deps.storagePlugin,
    deps.queueManager,
    deps.uploadConfig
  );
  const exportWorker = new ExportWorker(exportService);

  return {
    exportRepository,
    exportService,
    exportWorker,
  };
}
