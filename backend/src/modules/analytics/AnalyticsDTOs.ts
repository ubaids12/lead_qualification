export interface CampaignAnalyticsDTO {
  campaignId: string;
  totalInputRows: number;
  totalImportedLeads: number;
  blankEmailDrops: number;
  malformedEmailDrops: number;
  duplicateEmailDrops: number;
  remainingLeadsAfterPreprocessing: number;
  uniqueCompaniesIdentified: number;
  companyFitCount: number;
  companyNoFitCount: number;
  leadsPassingCompanyFit: number;
  uniqueTitlesEvaluated: number;
  titleFitCount: number;
  titleNoFitCount: number;
  leadsPassingTitleFit: number;
  personalEmailDrops: number;
  domainMismatchDrops: number;
  finalQualifiedLeads: number;
}
