import { LeadProcessingStatus, PostCheckStatus, QualificationStatus } from '@prisma/client';

export type ResultSortField =
  | 'rowNumber'
  | 'email'
  | 'firstName'
  | 'lastName'
  | 'jobTitle'
  | 'processingStatus'
  | 'companyFitStatus'
  | 'titleFitStatus'
  | 'createdAt';

export type SortOrder = 'asc' | 'desc';

export type RejectionReasonFilter =
  | 'PERSONAL_EMAIL_PROVIDER'
  | 'DOMAIN_MISMATCH'
  | 'COMPANY_DISQUALIFIED'
  | 'TITLE_DISQUALIFIED'
  | 'POST_CHECK_FAILED';

export interface ResultsQueryDTO {
  page: number;
  pageSize: number;
  companyFit?: QualificationStatus;
  titleFit?: QualificationStatus;
  status?: LeadProcessingStatus;
  rejectionReason?: RejectionReasonFilter;
  search?: string;
  sortBy: ResultSortField;
  sortOrder: SortOrder;
}

export interface LeadResultDTO {
  id: string;
  rowNumber: number;
  email: string;
  firstName: string | null;
  lastName: string | null;
  cleanedFirstName: string | null;
  cleanedLastName: string | null;
  cleanedCompanyName: string | null;
  companyName: string | null;
  companyDomain: string | null;
  companyIndustry: string | null;
  jobTitle: string | null;
  processingStatus: LeadProcessingStatus;
  companyFitStatus: QualificationStatus;
  titleFitStatus: QualificationStatus;
  postCheckStatus: PostCheckStatus;
  postCheckFailureReasons: string[];
  companyQualificationReason: string | null;
  createdAt: string;
}

export interface PaginatedLeadResultsDTO {
  items: LeadResultDTO[];
  pagination: {
    page: number;
    pageSize: number;
    totalItems: number;
    totalPages: number;
  };
}
