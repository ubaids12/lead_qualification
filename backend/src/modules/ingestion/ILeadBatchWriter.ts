import { IngestionErrorType } from '@prisma/client';
import { NormalizedLeadInput } from './LeadNormalizer';

export interface IngestionErrorInput {
  rowNumber: number;
  errorType: IngestionErrorType;
  rawRow: Record<string, string>;
  errorMessage: string;
}

export interface IngestionBatchInput {
  leads: NormalizedLeadInput[];
  errors: IngestionErrorInput[];
  malformedCount: number;
  rejectedCount: number;
  processedInBatch: number;
  lastRowNumber: number;
}

export interface BatchWriteResult {
  importedCount: number;
  duplicateCount: number;
}

export interface ILeadBatchWriter {
  writeBatch(campaignId: string, batch: IngestionBatchInput): Promise<BatchWriteResult>;
}
