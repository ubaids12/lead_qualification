import { FileType } from '@prisma/client';
import { z } from 'zod';
import { UploadConfig } from '../../config/AppConfig';
import { ValidationError } from '../../shared/errors/AppError';
import { CompleteUploadDTO, InitUploadDTO } from './UploadDTOs';

const uuidSchema = z.string().uuid('Invalid file ID format');

const CSV_CONTENT_TYPES = new Set([
  'text/csv',
  'application/csv',
  'application/vnd.ms-excel',
  'text/plain',
]);

const PDF_CONTENT_TYPES = new Set(['application/pdf']);

const initUploadSchema = z.object({
  fileType: z.enum([FileType.LEADS_CSV, FileType.ICP_PDF]),
  filename: z
    .string({ required_error: 'Filename is required' })
    .trim()
    .min(1, 'Filename cannot be empty')
    .max(255, 'Filename must be at most 255 characters'),
  contentType: z
    .string({ required_error: 'Content type is required' })
    .trim()
    .min(1, 'Content type cannot be empty')
    .max(120),
  sizeBytes: z.coerce
    .number({ required_error: 'sizeBytes is required' })
    .int('sizeBytes must be an integer')
    .positive('File cannot be empty'),
});

const completeUploadSchema = z.object({
  parts: z
    .array(
      z.object({
        partNumber: z.number().int().min(1),
        etag: z.string().trim().min(1),
      }),
    )
    .optional(),
});

export class UploadValidator {
  constructor(private readonly uploadConfig: UploadConfig) {}

  public validateFileId(id: unknown): string {
    const result = uuidSchema.safeParse(id);
    if (!result.success) {
      throw new ValidationError('Invalid file ID', this.formatIssues(result.error));
    }
    return result.data;
  }

  public validateInit(body: unknown): InitUploadDTO {
    const parsed = initUploadSchema.safeParse(body);
    if (!parsed.success) {
      throw new ValidationError('Invalid upload initialization payload', this.formatIssues(parsed.error));
    }

    const dto = parsed.data;
    const lowerName = dto.filename.toLowerCase();
    const lowerType = dto.contentType.toLowerCase().split(';')[0].trim();

    if (dto.fileType === FileType.LEADS_CSV) {
      if (!lowerName.endsWith('.csv')) {
        throw new ValidationError('LEADS_CSV file must have a .csv extension');
      }
      if (!CSV_CONTENT_TYPES.has(lowerType)) {
        throw new ValidationError(`Unsupported CSV content type: ${dto.contentType}`);
      }
      if (dto.sizeBytes > this.uploadConfig.maxCsvSizeBytes) {
        throw new ValidationError(
          `CSV file exceeds maximum allowed size of ${this.uploadConfig.maxCsvSizeBytes} bytes`,
        );
      }
    } else if (dto.fileType === FileType.ICP_PDF) {
      if (!lowerName.endsWith('.pdf')) {
        throw new ValidationError('ICP_PDF file must have a .pdf extension');
      }
      if (!PDF_CONTENT_TYPES.has(lowerType)) {
        throw new ValidationError(`Unsupported PDF content type: ${dto.contentType}`);
      }
      if (dto.sizeBytes > this.uploadConfig.maxPdfSizeBytes) {
        throw new ValidationError(
          `PDF file exceeds maximum allowed size of ${this.uploadConfig.maxPdfSizeBytes} bytes`,
        );
      }
    }

    return dto;
  }

  public validateComplete(body: unknown): CompleteUploadDTO {
    const parsed = completeUploadSchema.safeParse(body ?? {});
    if (!parsed.success) {
      throw new ValidationError('Invalid upload completion payload', this.formatIssues(parsed.error));
    }
    return parsed.data;
  }

  private formatIssues(error: z.ZodError): Array<{ field: string; message: string }> {
    return error.issues.map((issue) => ({
      field: issue.path.join('.') || 'body',
      message: issue.message,
    }));
  }
}
