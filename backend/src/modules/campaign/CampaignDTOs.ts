import { CampaignStatus, ProcessingStage, ProcessingStatus } from '@prisma/client';
import type { AIProviderName } from '../../config/AppConfig';

export interface CampaignAIConfigInput {
  provider: AIProviderName;
  apiKey?: string;
  model?: string | null;
  accountId?: string | null;
  fallbackToSystem?: boolean;
}

export interface StoredCampaignAIConfig {
  provider: AIProviderName;
  encryptedApiKey: string;
  model: string | null;
  accountId: string | null;
  fallbackToSystem: boolean;
}

export interface CampaignAIConfigPublicDTO {
  provider: AIProviderName;
  model: string | null;
  accountId: string | null;
  hasApiKey: boolean;
  fallbackToSystem: boolean;
}

export interface CreateCampaignDTO {
  name: string;
  description?: string | null;
  organizationId?: string | null;
  aiConfig?: CampaignAIConfigInput | null;
}

export interface UpdateCampaignDTO {
  name?: string;
  description?: string | null;
  status?: CampaignStatus;
  aiConfig?: CampaignAIConfigInput | null;
}

export interface ListCampaignsQueryDTO {
  page: number;
  pageSize: number;
  status?: CampaignStatus;
  search?: string;
}

export interface CampaignResponseDTO {
  id: string;
  name: string;
  description: string | null;
  organizationId: string | null;
  status: CampaignStatus;
  currentStage: ProcessingStage;
  aiConfig: CampaignAIConfigPublicDTO | null;
  createdAt: string;
  updatedAt: string;
}

export interface CampaignStatusResponseDTO {
  id: string;
  name: string;
  status: CampaignStatus;
  currentStage: ProcessingStage;
  processing: {
    status: ProcessingStatus;
    currentStage: ProcessingStage;
    isPaused: boolean;
    pausedAtStage: ProcessingStage | null;
    startedAt: string | null;
    completedAt: string | null;
    lastError: string | null;
    updatedAt: string;
  } | null;
  updatedAt: string;
}

export interface PaginationMetaDTO {
  page: number;
  pageSize: number;
  totalItems: number;
  totalPages: number;
}

export interface PaginatedResponseDTO<T> {
  items: T[];
  pagination: PaginationMetaDTO;
}
