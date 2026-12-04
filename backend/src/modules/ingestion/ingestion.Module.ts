import type { PrismaClient } from '@prisma/client';
import type { ICSVParserPlugin } from '../../plugins/contracts/ICSVParserPlugin';
import type { IStoragePlugin } from '../../plugins/contracts/IStoragePlugin';
import { LeadIngestionWorker } from '../../workers/LeadIngestionWorker';
import { IngestionService } from './Ingestion.Service';
import { LeadNormalizer } from './LeadNormalizer';
import { ParameterizedBatchWriter } from './ParameterizedBatchWriter';

export interface IngestionModuleDeps {
  prisma: PrismaClient;
  storagePlugin: IStoragePlugin;
  csvParserPlugin: ICSVParserPlugin;
  batchSize: number;
  concurrency: number;
}

export interface IngestionModule {
  leadNormalizer: LeadNormalizer;
  batchWriter: ParameterizedBatchWriter;
  ingestionService: IngestionService;
  leadIngestionWorker: LeadIngestionWorker;
}

export function createIngestionModule(deps: IngestionModuleDeps): IngestionModule {
  const leadNormalizer = new LeadNormalizer();
  const batchWriter = new ParameterizedBatchWriter(deps.prisma);
  const ingestionService = new IngestionService(
    deps.prisma,
    deps.storagePlugin,
    deps.csvParserPlugin,
    leadNormalizer,
    batchWriter,
    deps.batchSize
  );
  const leadIngestionWorker = new LeadIngestionWorker(ingestionService, deps.concurrency);

  return {
    leadNormalizer,
    batchWriter,
    ingestionService,
    leadIngestionWorker,
  };
}
