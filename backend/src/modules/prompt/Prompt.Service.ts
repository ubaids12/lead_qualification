import {
  CampaignPrompt,
  ICPProcessingStatus,
  PromptApprovalStatus,
  PromptType,
} from '@prisma/client';
import { ConflictError, NotFoundError } from '../../shared/errors/AppError';
import { CampaignRepository } from '../campaign/CampaignRepository';
import { ICPRepository } from '../icp/ICPRepository';
import { StructuredICPData } from '../icp/ICPSchema';
import {
  CampaignPromptDTO,
  CampaignPromptsBundleDTO,
  UpdatePromptDTO,
} from './PromptDTOs';
import { PromptRepository } from './PromptRepository';

export class PromptService {
  constructor(
    private readonly campaignRepository: CampaignRepository,
    private readonly icpRepository: ICPRepository,
    private readonly promptRepository: PromptRepository,
  ) {}

  public async getPrompts(campaignId: string): Promise<CampaignPromptsBundleDTO> {
    await this.ensureCampaignExists(campaignId);
    const [icp, prompts] = await Promise.all([
      this.icpRepository.findByCampaignId(campaignId),
      this.promptRepository.findManyByCampaign(campaignId),
    ]);

    return this.toBundle(campaignId, icp?.status ?? null, icp?.structuredData as StructuredICPData | null, prompts);
  }

  public async generateFromICP(campaignId: string): Promise<CampaignPromptsBundleDTO> {
    await this.ensureCampaignExists(campaignId);
    const icp = await this.icpRepository.findByCampaignId(campaignId);
    if (!icp || icp.status !== ICPProcessingStatus.COMPLETED || !icp.structuredData) {
      throw new ConflictError('ICP extraction must be completed before generating prompts');
    }

    const structured = icp.structuredData as StructuredICPData;
    const prompts = await this.generateFromStructuredICP(campaignId, structured);
    return this.toBundle(campaignId, icp.status, structured, prompts);
  }

  public async generateFromStructuredICP(
    campaignId: string,
    structured: StructuredICPData,
  ): Promise<CampaignPrompt[]> {
    const companyFitPrompt = this.buildCompanyFitPrompt(structured);
    const titleFitPrompt = this.buildTitleFitPrompt(structured);
    return this.promptRepository.upsertGeneratedPrompts(
      campaignId,
      companyFitPrompt,
      titleFitPrompt,
    );
  }

  public async updatePrompt(
    campaignId: string,
    promptType: PromptType,
    dto: UpdatePromptDTO,
  ): Promise<CampaignPromptDTO> {
    await this.ensureCampaignExists(campaignId);
    const updated = await this.promptRepository.updateContent(campaignId, promptType, dto.content);
    return this.toDTO(updated);
  }

  public async approvePrompts(campaignId: string): Promise<CampaignPromptsBundleDTO> {
    await this.ensureCampaignExists(campaignId);
    const existing = await this.promptRepository.findManyByCampaign(campaignId);
    const hasCompany = existing.some((p) => p.promptType === PromptType.COMPANY_FIT);
    const hasTitle = existing.some((p) => p.promptType === PromptType.TITLE_FIT);

    if (!hasCompany || !hasTitle) {
      throw new ConflictError('Both COMPANY_FIT and TITLE_FIT prompts must exist before approval');
    }

    const [icp, approved] = await Promise.all([
      this.icpRepository.findByCampaignId(campaignId),
      this.promptRepository.approveAll(campaignId),
    ]);

    return this.toBundle(
      campaignId,
      icp?.status ?? null,
      (icp?.structuredData as StructuredICPData | null) ?? null,
      approved,
    );
  }

  private buildCompanyFitPrompt(icp: StructuredICPData): string {
    const lines = [
      'Evaluate whether each B2B company matches our Ideal Customer Profile (ICP).',
      '',
      `ICP Summary: ${icp.summary}`,
      `Target Industries: ${icp.targetIndustries.length > 0 ? icp.targetIndustries.join(', ') : 'Any relevant B2B'}`,
      `Target Company Sizes: ${icp.companySizes.length > 0 ? icp.companySizes.join(', ') : 'Not restricted'}`,
      `Target Geographies: ${icp.geographies.length > 0 ? icp.geographies.join(', ') : 'Global'}`,
      `Key Qualifying Signals: ${icp.keySignals.length > 0 ? icp.keySignals.join(', ') : 'None specified'}`,
      `Exclusion Criteria: ${icp.excludedCriteria.length > 0 ? icp.excludedCriteria.join(', ') : 'None specified'}`,
      '',
      'Mark a company as QUALIFIED if it aligns with the target industries, size, and geography and does not violate exclusion criteria. Otherwise mark DISQUALIFIED with a clear reason.',
    ];
    return lines.join('\n');
  }

  private buildTitleFitPrompt(icp: StructuredICPData): string {
    const lines = [
      'Evaluate whether each normalized job title represents a relevant buyer, decision-maker, or champion for our ICP.',
      '',
      `ICP Summary: ${icp.summary}`,
      `Target Titles / Personas: ${icp.targetTitles.length > 0 ? icp.targetTitles.join(', ') : 'Relevant department leaders and decision makers'}`,
      `Exclusion Criteria: ${icp.excludedCriteria.length > 0 ? icp.excludedCriteria.join(', ') : 'None specified'}`,
      '',
      'Mark a title as QUALIFIED if it matches or is functionally equivalent to the target buyer personas. Mark DISQUALIFIED for unrelated roles, students, or clearly non-buying functions.',
    ];
    return lines.join('\n');
  }

  private async ensureCampaignExists(campaignId: string): Promise<void> {
    const campaign = await this.campaignRepository.findById(campaignId);
    if (!campaign) {
      throw new NotFoundError(`Campaign with ID "${campaignId}" not found`);
    }
  }

  private toBundle(
    campaignId: string,
    icpStatus: string | null,
    icpStructuredData: StructuredICPData | null,
    prompts: CampaignPrompt[],
  ): CampaignPromptsBundleDTO {
    const hasCompany = prompts.some(
      (p) =>
        p.promptType === PromptType.COMPANY_FIT &&
        p.approvalStatus === PromptApprovalStatus.APPROVED,
    );
    const hasTitle = prompts.some(
      (p) =>
        p.promptType === PromptType.TITLE_FIT &&
        p.approvalStatus === PromptApprovalStatus.APPROVED,
    );

    return {
      campaignId,
      icpStatus,
      icpStructuredData,
      prompts: prompts.map((p) => this.toDTO(p)),
      allApproved: hasCompany && hasTitle,
    };
  }

  private toDTO(prompt: CampaignPrompt): CampaignPromptDTO {
    return {
      id: prompt.id,
      campaignId: prompt.campaignId,
      promptType: prompt.promptType,
      content: prompt.content,
      version: prompt.version,
      approvalStatus: prompt.approvalStatus,
      approvedAt: prompt.approvedAt?.toISOString() ?? null,
      createdAt: prompt.createdAt.toISOString(),
      updatedAt: prompt.updatedAt.toISOString(),
    };
  }
}
