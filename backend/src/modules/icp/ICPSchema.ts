import { z } from 'zod';

export const structuredICPSchema = z.object({
  summary: z.string().min(1),
  targetIndustries: z.array(z.string()).default([]),
  companySizes: z.array(z.string()).default([]),
  geographies: z.array(z.string()).default([]),
  targetTitles: z.array(z.string()).default([]),
  excludedCriteria: z.array(z.string()).default([]),
  keySignals: z.array(z.string()).default([]),
});

export type StructuredICPData = z.infer<typeof structuredICPSchema>;
export const ICP_SCHEMA_VERSION = 1;
