import { ExportJobStatus } from '@prisma/client';

export interface CreateExportDTO {
  qualifiedOnly: boolean;
}

export interface ExportJobResponseDTO {
  id: string;
  campaignId: string;
  status: ExportJobStatus;
  qualifiedOnly: boolean;
  filename: string;
  rowCount: number;
  sizeBytes: number;
  errorMessage: string | null;
  downloadUrl: string | null;
  expiresAt: string | null;
  completedAt: string | null;
  createdAt: string;
  updatedAt: string;
}
