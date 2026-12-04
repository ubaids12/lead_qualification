import { NotFoundError } from '../../shared/errors/AppError';
import { CampaignRepository } from '../campaign/CampaignRepository';
import { LeadResultDTO, PaginatedLeadResultsDTO, ResultsQueryDTO } from './ResultsDTOs';
import { LeadWithCompanyRow, ResultsRepository } from './ResultsRepository';

export class ResultsService {
  constructor(
    private readonly campaignRepository: CampaignRepository,
    private readonly resultsRepository: ResultsRepository,
  ) {}

  public async getLeadResults(
    campaignId: string,
    query: ResultsQueryDTO,
  ): Promise<PaginatedLeadResultsDTO> {
    const campaign = await this.campaignRepository.findById(campaignId);
    if (!campaign) {
      throw new NotFoundError(`Campaign with ID "${campaignId}" not found`);
    }

    const { items, totalItems } = await this.resultsRepository.findPaginated(campaignId, query);
    const totalPages = totalItems === 0 ? 0 : Math.ceil(totalItems / query.pageSize);

    return {
      items: items.map((row) => this.toDTO(row)),
      pagination: {
        page: query.page,
        pageSize: query.pageSize,
        totalItems,
        totalPages,
      },
    };
  }

  private toDTO(row: LeadWithCompanyRow): LeadResultDTO {
    const reasons = Array.isArray(row.postCheckFailureReasons)
      ? row.postCheckFailureReasons.filter((r): r is string => typeof r === 'string')
      : [];

    return {
      id: row.id,
      rowNumber: row.rowNumber,
      email: row.email,
      firstName: row.firstName,
      lastName: row.lastName,
      cleanedFirstName: row.cleanedFirstName,
      cleanedLastName: row.cleanedLastName,
      cleanedCompanyName: row.cleanedCompanyName,
      companyName: row.company?.rawName ?? row.cleanedCompanyName ?? null,
      companyDomain: row.company?.domain ?? null,
      companyIndustry: row.company?.industry ?? null,
      jobTitle: row.jobTitle,
      processingStatus: row.processingStatus,
      companyFitStatus: row.companyFitStatus,
      titleFitStatus: row.titleFitStatus,
      postCheckStatus: row.postCheckStatus,
      postCheckFailureReasons: reasons,
      companyQualificationReason: row.company?.qualificationReason ?? null,
      createdAt: row.createdAt.toISOString(),
    };
  }
}
