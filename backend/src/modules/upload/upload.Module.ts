import type { PrismaClient } from '@prisma/client';
import type { UploadConfig } from '../../config/AppConfig';
import type { QueueManager } from '../../shared/queue/QueueManager';
import type { IStoragePlugin } from '../../plugins/contracts/IStoragePlugin';
import type { CampaignRepository } from '../campaign/CampaignRepository';
import type { CampaignValidator } from '../campaign/CampaignValidator';
import { UploadController } from './Upload.Controller';
import { UploadRepository } from './UploadRepository';
import { UploadService } from './Upload.Service';
import { UploadValidator } from './UploadValidator';

export interface UploadModuleDeps {
  prisma: PrismaClient;
  campaignRepository: CampaignRepository;
  campaignValidator: CampaignValidator;
  storagePlugin: IStoragePlugin;
  uploadConfig: UploadConfig;
  queueManager: QueueManager;
}

export interface UploadModule {
  uploadRepository: UploadRepository;
  uploadValidator: UploadValidator;
  uploadService: UploadService;
  uploadController: UploadController;
}

export function createUploadModule(deps: UploadModuleDeps): UploadModule {
  const uploadRepository = new UploadRepository(deps.prisma);
  const uploadValidator = new UploadValidator(deps.uploadConfig);
  const uploadService = new UploadService(
    deps.campaignRepository,
    uploadRepository,
    deps.storagePlugin,
    deps.uploadConfig,
    deps.queueManager
  );
  const uploadController = new UploadController(
    uploadService,
    uploadValidator,
    deps.campaignValidator
  );

  return {
    uploadRepository,
    uploadValidator,
    uploadService,
    uploadController,
  };
}
