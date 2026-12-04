import { PromptType } from '@prisma/client';
import { z } from 'zod';
import { ValidationError } from '../../shared/errors/AppError';
import { UpdatePromptDTO } from './PromptDTOs';

const promptTypeSchema = z.nativeEnum(PromptType);

const updatePromptSchema = z.object({
  content: z
    .string({ required_error: 'Prompt content is required' })
    .trim()
    .min(10, 'Prompt content must be at least 10 characters')
    .max(10_000, 'Prompt content must be at most 10,000 characters'),
});

export class PromptValidator {
  public validateType(type: unknown): PromptType {
    const parsed = promptTypeSchema.safeParse(type);
    if (!parsed.success) {
      throw new ValidationError('Invalid prompt type; expected COMPANY_FIT or TITLE_FIT');
    }
    return parsed.data;
  }

  public validateUpdate(body: unknown): UpdatePromptDTO {
    const parsed = updatePromptSchema.safeParse(body);
    if (!parsed.success) {
      const issues = parsed.error.issues.map((i) => ({
        field: i.path.join('.') || 'body',
        message: i.message,
      }));
      throw new ValidationError('Invalid prompt update payload', issues);
    }
    return parsed.data;
  }
}
