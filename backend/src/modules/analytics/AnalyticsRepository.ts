import { Prisma, PrismaClient } from '@prisma/client';
import { CampaignAnalyticsDTO } from './AnalyticsDTOs';

export class AnalyticsRepository {
  constructor(private readonly prisma: PrismaClient) {}

  public async getCampaignAnalytics(campaignId: string): Promise<CampaignAnalyticsDTO> {
    const [leadRows, errorRows, companyRows, titleRows] = await Promise.all([
      this.prisma.$queryRaw<
        Array<{
          totalImportedLeads: bigint;
          leadsPassingCompanyFit: bigint;
          leadsPassingTitleFit: bigint;
          personalEmailDrops: bigint;
          domainMismatchDrops: bigint;
          finalQualifiedLeads: bigint;
        }>
      >(Prisma.sql`
        SELECT
          COUNT(*)::bigint AS "totalImportedLeads",
          COUNT(*) FILTER (WHERE "companyFitStatus" = 'QUALIFIED')::bigint AS "leadsPassingCompanyFit",
          COUNT(*) FILTER (
            WHERE "companyFitStatus" = 'QUALIFIED' AND "titleFitStatus" = 'QUALIFIED'
          )::bigint AS "leadsPassingTitleFit",
          COUNT(*) FILTER (
            WHERE "postCheckStatus" = 'FAILED'
              AND "postCheckFailureReasons"::text LIKE '%PERSONAL_EMAIL_PROVIDER:%'
          )::bigint AS "personalEmailDrops",
          COUNT(*) FILTER (
            WHERE "postCheckStatus" = 'FAILED'
              AND "postCheckFailureReasons"::text NOT LIKE '%PERSONAL_EMAIL_PROVIDER:%'
              AND "postCheckFailureReasons"::text LIKE '%DOMAIN_MISMATCH:%'
          )::bigint AS "domainMismatchDrops",
          COUNT(*) FILTER (WHERE "processingStatus" = 'QUALIFIED')::bigint AS "finalQualifiedLeads"
        FROM "leads"
        WHERE "campaignId" = ${campaignId}::uuid
      `),

      this.prisma.$queryRaw<
        Array<{
          blankEmailDrops: bigint;
          malformedEmailDrops: bigint;
          duplicateEmailDrops: bigint;
        }>
      >(Prisma.sql`
        SELECT
          COUNT(*) FILTER (WHERE "errorType" = 'BLANK_EMAIL')::bigint AS "blankEmailDrops",
          COUNT(*) FILTER (WHERE "errorType" IN ('MALFORMED_CSV', 'INVALID_EMAIL'))::bigint AS "malformedEmailDrops",
          COUNT(*) FILTER (WHERE "errorType" = 'DUPLICATE_EMAIL')::bigint AS "duplicateEmailDrops"
        FROM "ingestion_errors"
        WHERE "campaignId" = ${campaignId}::uuid
      `),

      this.prisma.$queryRaw<
        Array<{
          uniqueCompaniesIdentified: bigint;
          companyFitCount: bigint;
          companyNoFitCount: bigint;
        }>
      >(Prisma.sql`
        SELECT
          COUNT(*)::bigint AS "uniqueCompaniesIdentified",
          COUNT(*) FILTER (WHERE "qualificationStatus" = 'QUALIFIED')::bigint AS "companyFitCount",
          COUNT(*) FILTER (WHERE "qualificationStatus" = 'DISQUALIFIED')::bigint AS "companyNoFitCount"
        FROM "companies"
        WHERE "campaignId" = ${campaignId}::uuid
      `),

      this.prisma.$queryRaw<
        Array<{
          uniqueTitlesEvaluated: bigint;
          titleFitCount: bigint;
          titleNoFitCount: bigint;
        }>
      >(Prisma.sql`
        SELECT
          COUNT(*) FILTER (
            WHERE "qualificationStatus" IN ('QUALIFIED', 'DISQUALIFIED')
          )::bigint AS "uniqueTitlesEvaluated",
          COUNT(*) FILTER (WHERE "qualificationStatus" = 'QUALIFIED')::bigint AS "titleFitCount",
          COUNT(*) FILTER (WHERE "qualificationStatus" = 'DISQUALIFIED')::bigint AS "titleNoFitCount"
        FROM "job_titles"
        WHERE "campaignId" = ${campaignId}::uuid
      `),
    ]);

    const leadStats = leadRows[0];
    const errorStats = errorRows[0];
    const companyStats = companyRows[0];
    const titleStats = titleRows[0];

    const totalImportedLeads = Number(leadStats?.totalImportedLeads ?? 0n);
    const blankEmailDrops = Number(errorStats?.blankEmailDrops ?? 0n);
    const malformedEmailDrops = Number(errorStats?.malformedEmailDrops ?? 0n);
    const duplicateEmailDrops = Number(errorStats?.duplicateEmailDrops ?? 0n);

    return {
      campaignId,
      totalInputRows:
        totalImportedLeads + blankEmailDrops + malformedEmailDrops + duplicateEmailDrops,
      totalImportedLeads,
      blankEmailDrops,
      malformedEmailDrops,
      duplicateEmailDrops,
      remainingLeadsAfterPreprocessing: totalImportedLeads,
      uniqueCompaniesIdentified: Number(companyStats?.uniqueCompaniesIdentified ?? 0n),
      companyFitCount: Number(companyStats?.companyFitCount ?? 0n),
      companyNoFitCount: Number(companyStats?.companyNoFitCount ?? 0n),
      leadsPassingCompanyFit: Number(leadStats?.leadsPassingCompanyFit ?? 0n),
      uniqueTitlesEvaluated: Number(titleStats?.uniqueTitlesEvaluated ?? 0n),
      titleFitCount: Number(titleStats?.titleFitCount ?? 0n),
      titleNoFitCount: Number(titleStats?.titleNoFitCount ?? 0n),
      leadsPassingTitleFit: Number(leadStats?.leadsPassingTitleFit ?? 0n),
      personalEmailDrops: Number(leadStats?.personalEmailDrops ?? 0n),
      domainMismatchDrops: Number(leadStats?.domainMismatchDrops ?? 0n),
      finalQualifiedLeads: Number(leadStats?.finalQualifiedLeads ?? 0n),
    };
  }
}
