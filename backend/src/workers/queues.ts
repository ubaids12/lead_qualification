export const QUEUE_NAMES = {
  LEAD_INGESTION: 'lead-ingestion',
  ICP_EXTRACTION: 'icp-extraction',
  COMPANY_QUALIFICATION: 'company-qualification',
  TITLE_QUALIFICATION: 'title-qualification',
  POST_FIT_CHECKS: 'post-fit-checks',
  CSV_EXPORT: 'csv-export',
  EXPORT_CLEANUP: 'export-cleanup',
} as const;

export interface LeadIngestionJobPayload {
  campaignId: string;
  fileId: string;
  objectKey: string;
}

export interface ICPExtractionJobPayload {
  campaignId: string;
  fileId: string;
  objectKey: string;
}

export interface CampaignStageJobPayload {
  campaignId: string;
}

export interface CsvExportJobPayload {
  campaignId: string;
  exportId: string;
}
