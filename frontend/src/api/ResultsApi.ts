import { ApiClient, apiClient } from './ApiClient';

export type QualificationStatus = 'PENDING' | 'QUALIFIED' | 'DISQUALIFIED' | 'FAILED';
export type LeadProcessingStatus = 'PENDING' | 'INGESTED' | 'QUALIFIED' | 'DISQUALIFIED' | 'FAILED';
export type PostCheckStatus = 'PENDING' | 'PASSED' | 'FAILED';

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

export type RejectionReasonFilter =
  | 'PERSONAL_EMAIL_PROVIDER'
  | 'DOMAIN_MISMATCH'
  | 'COMPANY_DISQUALIFIED'
  | 'TITLE_DISQUALIFIED'
  | 'POST_CHECK_FAILED';

export interface LeadResult {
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

export interface PaginatedLeadResults {
  items: LeadResult[];
  pagination: {
    page: number;
    pageSize: number;
    totalItems: number;
    totalPages: number;
  };
}

export interface ResultsQueryParams {
  page?: number;
  pageSize?: number;
  companyFit?: QualificationStatus | '';
  titleFit?: QualificationStatus | '';
  status?: LeadProcessingStatus | '';
  rejectionReason?: RejectionReasonFilter | '';
  search?: string;
  sortBy?: ResultSortField;
  sortOrder?: 'asc' | 'desc';
}

export class ResultsApi {
  constructor(private readonly client: ApiClient) {}

  public listLeads(campaignId: string, params: ResultsQueryParams = {}): Promise<PaginatedLeadResults> {
    const qs = new URLSearchParams();
    if (params.page) qs.set('page', String(params.page));
    if (params.pageSize) qs.set('pageSize', String(params.pageSize));
    if (params.companyFit) qs.set('companyFit', params.companyFit);
    if (params.titleFit) qs.set('titleFit', params.titleFit);
    if (params.status) qs.set('status', params.status);
    if (params.rejectionReason) qs.set('rejectionReason', params.rejectionReason);
    if (params.search && params.search.trim()) qs.set('search', params.search.trim());
    if (params.sortBy) qs.set('sortBy', params.sortBy);
    if (params.sortOrder) qs.set('sortOrder', params.sortOrder);

    const queryString = qs.toString();
    return this.client.get<PaginatedLeadResults>(
      `/campaigns/${campaignId}/leads${queryString ? `?${queryString}` : ''}`,
    );
  }
}

export const resultsApi = new ResultsApi(apiClient);
