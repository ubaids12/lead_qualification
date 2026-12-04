import { Campaign, CampaignStatus } from '@prisma/client';
import { ConflictError, NotFoundError, ValidationError } from '../../shared/errors/AppError';
import { encryptSecret } from '../../shared/security/SecretCrypto';
import {
  CampaignAIConfigInput,
  CampaignAIConfigPublicDTO,
  CampaignResponseDTO,
  CampaignStatusResponseDTO,
  CreateCampaignDTO,
  ListCampaignsQueryDTO,
  PaginatedResponseDTO,
  StoredCampaignAIConfig,
  UpdateCampaignDTO,
} from './CampaignDTOs';
import { CampaignRepository, CampaignWithStatus } from './CampaignRepository';

const ALLOWED_STATUS_TRANSITIONS: Record<CampaignStatus, CampaignStatus[]> = {
  DRAFT: [CampaignStatus.ACTIVE, CampaignStatus.PAUSED, CampaignStatus.FAILED],
  ACTIVE: [CampaignStatus.PAUSED, CampaignStatus.COMPLETED, CampaignStatus.FAILED],
  PAUSED: [CampaignStatus.ACTIVE, CampaignStatus.FAILED],
  COMPLETED: [],
  FAILED: [CampaignStatus.DRAFT, CampaignStatus.ACTIVE],
};

export class CampaignService {
  constructor(private readonly campaignRepository: CampaignRepository) {}

  public async createCampaign(dto: CreateCampaignDTO): Promise<CampaignResponseDTO> {
    console.log(`[CampaignService] Creating campaign "${dto.name}"`);
    const storedAiConfig = dto.aiConfig
      ? this.buildStoredAiConfig(dto.aiConfig, null)
      : undefined;
    const campaign = await this.campaignRepository.create({
      name: dto.name,
      description: dto.description,
      organizationId: dto.organizationId,
      aiConfig: storedAiConfig,
    });
    console.log(
      `[CampaignService] Created campaign id=${campaign.id} status=${campaign.status} stage=${campaign.currentStage}`,
    );
    return this.toCampaignDTO(campaign);
  }

  public async listCampaigns(
    query: ListCampaignsQueryDTO,
  ): Promise<PaginatedResponseDTO<CampaignResponseDTO>> {
    console.log(
      `[CampaignService] Listing campaigns page=${query.page} pageSize=${query.pageSize} status=${query.status ?? 'ALL'}`,
    );
    const { items, totalItems } = await this.campaignRepository.findManyPaginated(query);
    const totalPages = totalItems === 0 ? 0 : Math.ceil(totalItems / query.pageSize);
    console.log(
      `[CampaignService] Listed ${items.length}/${totalItems} campaigns (totalPages=${totalPages})`,
    );

    return {
      items: items.map((item) => this.toCampaignDTO(item)),
      pagination: {
        page: query.page,
        pageSize: query.pageSize,
        totalItems,
        totalPages,
      },
    };
  }

  public async getCampaignById(id: string): Promise<CampaignResponseDTO> {
    console.log(`[CampaignService] Fetching campaign id=${id}`);
    const campaign = await this.campaignRepository.findById(id);
    if (!campaign) {
      console.warn(`[CampaignService] Campaign not found id=${id}`);
      throw new NotFoundError(`Campaign with ID "${id}" not found`);
    }
    return this.toCampaignDTO(campaign);
  }

  public async getCampaignStatus(id: string): Promise<CampaignStatusResponseDTO> {
    console.log(`[CampaignService] Fetching campaign status id=${id}`);
    const campaign = await this.campaignRepository.findStatusById(id);
    if (!campaign) {
      console.warn(`[CampaignService] Campaign status not found id=${id}`);
      throw new NotFoundError(`Campaign with ID "${id}" not found`);
    }
    return this.toStatusDTO(campaign);
  }

  public async updateCampaign(
    id: string,
    dto: UpdateCampaignDTO,
  ): Promise<CampaignResponseDTO> {
    console.log(`[CampaignService] Updating campaign id=${id}`, dto);
    const existing = await this.campaignRepository.findById(id);
    if (!existing) {
      console.warn(`[CampaignService] Update failed — campaign not found id=${id}`);
      throw new NotFoundError(`Campaign with ID "${id}" not found`);
    }

    if (dto.status !== undefined && dto.status !== existing.status) {
      const allowed = ALLOWED_STATUS_TRANSITIONS[existing.status] ?? [];
      if (!allowed.includes(dto.status)) {
        console.warn(
          `[CampaignService] Invalid status transition id=${id}: ${existing.status} -> ${dto.status}`,
        );
        throw new ConflictError(
          `Cannot transition campaign status from ${existing.status} to ${dto.status}`,
        );
      }
      console.log(
        `[CampaignService] Transitioning status id=${id}: ${existing.status} -> ${dto.status}`,
      );
    }

    let storedAiConfig: StoredCampaignAIConfig | null | undefined;
    if (dto.aiConfig === null) {
      storedAiConfig = null;
    } else if (dto.aiConfig !== undefined) {
      const existingStored = existing.aiConfig as StoredCampaignAIConfig | null;
      storedAiConfig = this.buildStoredAiConfig(dto.aiConfig, existingStored);
    }

    const updated = await this.campaignRepository.update(id, {
      name: dto.name,
      description: dto.description,
      status: dto.status,
      aiConfig: storedAiConfig,
    });
    console.log(`[CampaignService] Updated campaign id=${updated.id} status=${updated.status}`);
    return this.toCampaignDTO(updated);
  }

  private buildStoredAiConfig(
    input: CampaignAIConfigInput,
    existing: StoredCampaignAIConfig | null,
  ): StoredCampaignAIConfig {
    const rawKey = input.apiKey?.trim();
    const encryptedApiKey = rawKey
      ? encryptSecret(rawKey)
      : existing?.encryptedApiKey;

    if (!encryptedApiKey) {
      throw new ValidationError('API key is required when configuring a custom AI provider');
    }

    if (input.provider === 'cloudflare' && !input.accountId?.trim() && !existing?.accountId) {
      throw new ValidationError('Cloudflare Account ID is required when using Cloudflare AI');
    }

    return {
      provider: input.provider,
      encryptedApiKey,
      model: input.model?.trim() ? input.model.trim() : null,
      accountId: input.accountId?.trim() ? input.accountId.trim() : null,
      fallbackToSystem: input.fallbackToSystem ?? false,
    };
  }

  private toPublicAiConfig(raw: unknown): CampaignAIConfigPublicDTO | null {
    if (!raw || typeof raw !== 'object') {
      return null;
    }
    const stored = raw as Partial<StoredCampaignAIConfig>;
    if (!stored.provider) {
      return null;
    }
    return {
      provider: stored.provider,
      model: stored.model ?? null,
      accountId: stored.accountId ?? null,
      hasApiKey: Boolean(stored.encryptedApiKey),
      fallbackToSystem: Boolean(stored.fallbackToSystem),
    };
  }

  public async deleteCampaign(id: string): Promise<void> {
    const existing = await this.campaignRepository.findById(id);
    if (!existing) {
      throw new NotFoundError(`Campaign with ID "${id}" not found`);
    }
    await this.campaignRepository.deleteById(id);
    console.log(`[CampaignService] Deleted campaign id=${id}`);
  }

  private toCampaignDTO(campaign: Campaign): CampaignResponseDTO {
    return {
      id: campaign.id,
      name: campaign.name,
      description: campaign.description,
      organizationId: campaign.organizationId,
      status: campaign.status,
      currentStage: campaign.currentStage,
      aiConfig: this.toPublicAiConfig(campaign.aiConfig),
      createdAt: campaign.createdAt.toISOString(),
      updatedAt: campaign.updatedAt.toISOString(),
    };
  }

  private toStatusDTO(campaign: CampaignWithStatus): CampaignStatusResponseDTO {
    return {
      id: campaign.id,
      name: campaign.name,
      status: campaign.status,
      currentStage: campaign.currentStage,
      processing: campaign.processingState
        ? {
            status: campaign.processingState.status,
            currentStage: campaign.processingState.currentStage,
            isPaused: campaign.processingState.isPaused,
            pausedAtStage: campaign.processingState.pausedAtStage,
            startedAt: campaign.processingState.startedAt?.toISOString() ?? null,
            completedAt: campaign.processingState.completedAt?.toISOString() ?? null,
            lastError: campaign.processingState.lastError,
            updatedAt: campaign.processingState.updatedAt.toISOString(),
          }
        : null,
      updatedAt: campaign.updatedAt.toISOString(),
    };
  }
}
