import { PromptApprovalStatus, PromptType } from '@prisma/client';
import { StructuredICPData } from '../icp/ICPSchema';

export interface CampaignPromptDTO {
  id: string;
  campaignId: string;
  promptType: PromptType;
  content: string;
  version: number;
  approvalStatus: PromptApprovalStatus;
  approvedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface CampaignPromptsBundleDTO {
  campaignId: string;
  icpStatus: string | null;
  icpStructuredData: StructuredICPData | null;
  prompts: CampaignPromptDTO[];
  allApproved: boolean;
}

export interface UpdatePromptDTO {
  content: string;
}
