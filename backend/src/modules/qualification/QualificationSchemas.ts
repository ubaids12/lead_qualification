import { z } from 'zod';

const normalizedDecisionSchema = z.preprocess(
  (val) => (typeof val === 'string' ? val.trim().toUpperCase() : val),
  z.enum(['QUALIFIED', 'DISQUALIFIED']),
);

export const companyQualificationItemSchema = z.object({
  companyId: z.string().min(1),
  decision: normalizedDecisionSchema,
  reason: z.string().trim().min(1),
  confidence: z.number().min(0).max(1).default(0.5),
});

export type CompanyQualificationItem = z.infer<typeof companyQualificationItemSchema>;

export const companyQualificationResponseSchema = z.object({
  results: z
    .array(companyQualificationItemSchema)
    .min(1, 'AI returned an empty results array'),
});

export type CompanyQualificationAIResponse = z.infer<typeof companyQualificationResponseSchema>;

export function createCompanyBatchResponseSchema(
  expectedCompanyIds: string[],
): z.ZodType<CompanyQualificationAIResponse, z.ZodTypeDef, unknown> {
  const expectedSet = new Set(expectedCompanyIds);

  return companyQualificationResponseSchema.superRefine((data, ctx) => {
    const seen = new Set<string>();
    const duplicateIds: string[] = [];
    const unexpectedIds: string[] = [];

    for (const item of data.results) {
      if (!expectedSet.has(item.companyId)) {
        unexpectedIds.push(item.companyId);
      } else if (seen.has(item.companyId)) {
        duplicateIds.push(item.companyId);
      } else {
        seen.add(item.companyId);
      }
    }

    const missingIds = expectedCompanyIds.filter((id) => !seen.has(id));

    if (duplicateIds.length > 0 || unexpectedIds.length > 0 || missingIds.length > 0) {
      const parts: string[] = [
        `expected=${expectedCompanyIds.length}`,
        `returned=${data.results.length}`,
      ];
      if (missingIds.length > 0) {
        parts.push(`missing=[${missingIds.slice(0, 10).join(',')}${missingIds.length > 10 ? ',...' : ''}]`);
      }
      if (duplicateIds.length > 0) {
        parts.push(`duplicate=[${duplicateIds.slice(0, 10).join(',')}]`);
      }
      if (unexpectedIds.length > 0) {
        parts.push(`unexpected=[${unexpectedIds.slice(0, 10).join(',')}]`);
      }

      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['results'],
        message: `Incomplete or mismatched company results (${parts.join(' ')})`,
      });
    }
  });
}

export function createSalvageableCompanyBatchSchema(
  expectedCompanyIds: string[],
): z.ZodType<CompanyQualificationAIResponse, z.ZodTypeDef, unknown> {
  const expectedSet = new Set(expectedCompanyIds);

  return z
    .object({
      results: z.array(z.unknown()).min(1, 'AI returned an empty results array'),
    })
    .transform((data, ctx): CompanyQualificationAIResponse => {
      const seen = new Set<string>();
      const validResults: CompanyQualificationItem[] = [];

      for (const rawItem of data.results) {
        const parsed = companyQualificationItemSchema.safeParse(rawItem);
        if (!parsed.success) {
          continue;
        }
        const item = parsed.data;
        if (!expectedSet.has(item.companyId) || seen.has(item.companyId)) {
          continue;
        }
        seen.add(item.companyId);
        validResults.push(item);
      }

      if (validResults.length === 0) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['results'],
          message: `AI returned 0 valid company results (expected=${expectedCompanyIds.length})`,
        });
        return z.NEVER;
      }

      return { results: validResults };
    });
}

export const titleQualificationResponseSchema = z.object({
  results: z.array(
    z.object({
      titleId: z.string().min(1),
      decision: normalizedDecisionSchema,
      reason: z.string().trim().min(1),
      confidence: z.number().min(0).max(1).default(0.5),
    }),
  ),
});

export type TitleQualificationAIResponse = z.infer<typeof titleQualificationResponseSchema>;
