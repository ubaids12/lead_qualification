import { CampaignStatus } from '@prisma/client';
import { z } from 'zod';
import { ValidationError } from '../../shared/errors/AppError';
import { CreateCampaignDTO, ListCampaignsQueryDTO, UpdateCampaignDTO } from './CampaignDTOs';

const uuidSchema = z.string().uuid('Invalid campaign ID format');

const campaignAIConfigSchema = z
  .object({
    provider: z.enum(['openai', 'gemini', 'groq', 'cloudflare', 'nvidia']),
    apiKey: z.string().trim().min(1).max(2000).optional(),
    model: z.string().trim().max(300).nullable().optional(),
    accountId: z.string().trim().max(200).nullable().optional(),
    fallbackToSystem: z.boolean().optional(),
  })
  .nullable()
  .optional();

const createCampaignSchema = z.object({
  name: z
    .string({ required_error: 'Campaign name is required' })
    .trim()
    .min(1, 'Campaign name cannot be empty')
    .max(200, 'Campaign name must be at most 200 characters'),
  description: z
    .string()
    .trim()
    .max(2000, 'Description must be at most 2000 characters')
    .nullable()
    .optional(),
  organizationId: z
    .string()
    .trim()
    .min(1)
    .max(100)
    .nullable()
    .optional(),
  aiConfig: campaignAIConfigSchema,
});

const updateCampaignSchema = z
  .object({
    name: z
      .string()
      .trim()
      .min(1, 'Campaign name cannot be empty')
      .max(200, 'Campaign name must be at most 200 characters')
      .optional(),
    description: z
      .string()
      .trim()
      .max(2000, 'Description must be at most 2000 characters')
      .nullable()
      .optional(),
    status: z.nativeEnum(CampaignStatus).optional(),
    aiConfig: campaignAIConfigSchema,
  })
  .refine(
    (data) =>
      data.name !== undefined ||
      data.description !== undefined ||
      data.status !== undefined ||
      data.aiConfig !== undefined,
    { message: 'At least one updatable field must be provided' },
  );

const listCampaignsQuerySchema = z.object({
  page: z.coerce.number().int().min(1, 'page must be >= 1').default(1),
  pageSize: z.coerce
    .number()
    .int()
    .min(1, 'pageSize must be >= 1')
    .max(100, 'pageSize must be <= 100')
    .default(20),
  status: z.nativeEnum(CampaignStatus).optional(),
  search: z.string().trim().min(1).max(200).optional(),
});

export class CampaignValidator {
  public validateId(id: unknown): string {
    const result = uuidSchema.safeParse(id);
    if (!result.success) {
      throw new ValidationError('Invalid campaign ID', this.formatIssues(result.error));
    }
    return result.data;
  }

  public validateCreate(body: unknown): CreateCampaignDTO {
    const result = createCampaignSchema.safeParse(body);
    if (!result.success) {
      throw new ValidationError('Invalid campaign payload', this.formatIssues(result.error));
    }
    return result.data;
  }

  public validateUpdate(body: unknown): UpdateCampaignDTO {
    const result = updateCampaignSchema.safeParse(body);
    if (!result.success) {
      throw new ValidationError('Invalid campaign update payload', this.formatIssues(result.error));
    }
    return result.data;
  }

  public validateListQuery(query: unknown): ListCampaignsQueryDTO {
    const result = listCampaignsQuerySchema.safeParse(query);
    if (!result.success) {
      throw new ValidationError('Invalid query parameters', this.formatIssues(result.error));
    }
    return result.data;
  }

  private formatIssues(error: z.ZodError): Array<{ field: string; message: string }> {
    return error.issues.map((issue) => ({
      field: issue.path.join('.') || 'body',
      message: issue.message,
    }));
  }
}
