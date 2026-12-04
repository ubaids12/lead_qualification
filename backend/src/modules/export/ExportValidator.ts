import { z } from 'zod';
import { ValidationError } from '../../shared/errors/AppError';
import { CreateExportDTO } from './ExportDTOs';

const uuidSchema = z.string().uuid('Invalid export ID format');

const createExportSchema = z
  .object({
    qualifiedOnly: z.boolean().default(true),
  })
  .default({ qualifiedOnly: true });

export class ExportValidator {
  public validateCreate(body: unknown): CreateExportDTO {
    const parsed = createExportSchema.safeParse(body ?? {});
    if (!parsed.success) {
      const details = parsed.error.issues.map((issue) => ({
        path: issue.path.join('.'),
        message: issue.message,
      }));
      throw new ValidationError('Invalid export request payload', details);
    }
    return parsed.data;
  }

  public validateExportId(exportId: unknown): string {
    const parsed = uuidSchema.safeParse(exportId);
    if (!parsed.success) {
      const details = parsed.error.issues.map((issue) => ({
        path: issue.path.join('.'),
        message: issue.message,
      }));
      throw new ValidationError('Invalid export ID', details);
    }
    return parsed.data;
  }
}
