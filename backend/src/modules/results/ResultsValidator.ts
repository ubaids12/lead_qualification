import { LeadProcessingStatus, QualificationStatus } from '@prisma/client';
import { z } from 'zod';
import { ValidationError } from '../../shared/errors/AppError';
import { RejectionReasonFilter, ResultSortField, ResultsQueryDTO, SortOrder } from './ResultsDTOs';

const ALLOWED_SORT_FIELDS: readonly ResultSortField[] = [
  'rowNumber',
  'email',
  'firstName',
  'lastName',
  'jobTitle',
  'processingStatus',
  'companyFitStatus',
  'titleFitStatus',
  'createdAt',
];

const ALLOWED_REJECTION_REASONS: readonly RejectionReasonFilter[] = [
  'PERSONAL_EMAIL_PROVIDER',
  'DOMAIN_MISMATCH',
  'COMPANY_DISQUALIFIED',
  'TITLE_DISQUALIFIED',
  'POST_CHECK_FAILED',
];

const resultsQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(50),
  companyFit: z.nativeEnum(QualificationStatus).optional(),
  titleFit: z.nativeEnum(QualificationStatus).optional(),
  status: z.nativeEnum(LeadProcessingStatus).optional(),
  rejectionReason: z
    .enum(ALLOWED_REJECTION_REASONS as [RejectionReasonFilter, ...RejectionReasonFilter[]])
    .optional(),
  search: z.preprocess(
    (val) => (typeof val === 'string' && val.trim() === '' ? undefined : val),
    z.string().trim().max(200).optional(),
  ),
  sortBy: z
    .enum(ALLOWED_SORT_FIELDS as [ResultSortField, ...ResultSortField[]])
    .default('rowNumber'),
  sortOrder: z.enum(['asc', 'desc'] as [SortOrder, ...SortOrder[]]).default('asc'),
});

export class ResultsValidator {
  public validateQuery(query: unknown): ResultsQueryDTO {
    const parsed = resultsQuerySchema.safeParse(query);
    if (!parsed.success) {
      const details = parsed.error.issues.map((issue) => ({
        path: issue.path.join('.'),
        message: issue.message,
      }));
      throw new ValidationError('Invalid results query parameters', details);
    }
    return parsed.data;
  }
}
