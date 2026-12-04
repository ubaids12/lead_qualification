import { PostCheckStatus, Prisma, PrismaClient, QualificationStatus } from '@prisma/client';
import { ResultsQueryDTO } from './ResultsDTOs';

export interface LeadWithCompanyRow {
  id: string;
  rowNumber: number;
  email: string;
  firstName: string | null;
  lastName: string | null;
  cleanedFirstName: string | null;
  cleanedLastName: string | null;
  cleanedCompanyName: string | null;
  jobTitle: string | null;
  processingStatus: LeadWithCompanyRowBase['processingStatus'];
  companyFitStatus: QualificationStatus;
  titleFitStatus: QualificationStatus;
  postCheckStatus: PostCheckStatus;
  postCheckFailureReasons: Prisma.JsonValue | null;
  createdAt: Date;
  company: {
    rawName: string;
    domain: string | null;
    industry: string | null;
    qualificationReason: string | null;
  } | null;
}

interface LeadWithCompanyRowBase {
  processingStatus: import('@prisma/client').LeadProcessingStatus;
}

const SORT_COLUMN_SQL: Record<ResultsQueryDTO['sortBy'], Prisma.Sql> = {
  rowNumber: Prisma.sql`l."rowNumber"`,
  email: Prisma.sql`l."email"`,
  firstName: Prisma.sql`l."firstName"`,
  lastName: Prisma.sql`l."lastName"`,
  jobTitle: Prisma.sql`l."jobTitle"`,
  processingStatus: Prisma.sql`l."processingStatus"`,
  companyFitStatus: Prisma.sql`l."companyFitStatus"`,
  titleFitStatus: Prisma.sql`l."titleFitStatus"`,
  createdAt: Prisma.sql`l."createdAt"`,
};

export class ResultsRepository {
  constructor(private readonly prisma: PrismaClient) {}

  public async findPaginated(
    campaignId: string,
    query: ResultsQueryDTO,
  ): Promise<{ items: LeadWithCompanyRow[]; totalItems: number }> {
    const skip = (query.page - 1) * query.pageSize;

    if (
      query.rejectionReason === 'PERSONAL_EMAIL_PROVIDER' ||
      query.rejectionReason === 'DOMAIN_MISMATCH'
    ) {
      return this.findPaginatedWithReasonPrefix(campaignId, query, skip);
    }

    const where = this.buildWhere(campaignId, query);
    const orderBy: Prisma.LeadOrderByWithRelationInput[] = [
      { [query.sortBy]: query.sortOrder },
      { id: 'asc' },
    ];

    const [items, totalItems] = await this.prisma.$transaction([
      this.prisma.lead.findMany({
        where,
        orderBy,
        skip,
        take: query.pageSize,
        select: {
          id: true,
          rowNumber: true,
          email: true,
          firstName: true,
          lastName: true,
          cleanedFirstName: true,
          cleanedLastName: true,
          cleanedCompanyName: true,
          jobTitle: true,
          processingStatus: true,
          companyFitStatus: true,
          titleFitStatus: true,
          postCheckStatus: true,
          postCheckFailureReasons: true,
          createdAt: true,
          company: {
            select: {
              rawName: true,
              domain: true,
              industry: true,
              qualificationReason: true,
            },
          },
        },
      }),
      this.prisma.lead.count({ where }),
    ]);

    return { items, totalItems };
  }

  private buildWhere(campaignId: string, query: ResultsQueryDTO): Prisma.LeadWhereInput {
    const where: Prisma.LeadWhereInput = { campaignId };

    if (query.companyFit) {
      where.companyFitStatus = query.companyFit;
    }
    if (query.titleFit) {
      where.titleFitStatus = query.titleFit;
    }
    if (query.status) {
      where.processingStatus = query.status;
    }

    if (query.rejectionReason === 'COMPANY_DISQUALIFIED') {
      where.companyFitStatus = QualificationStatus.DISQUALIFIED;
    } else if (query.rejectionReason === 'TITLE_DISQUALIFIED') {
      where.titleFitStatus = QualificationStatus.DISQUALIFIED;
    } else if (query.rejectionReason === 'POST_CHECK_FAILED') {
      where.postCheckStatus = PostCheckStatus.FAILED;
    }

    if (query.search) {
      where.OR = [
        { email: { contains: query.search, mode: 'insensitive' } },
        { firstName: { contains: query.search, mode: 'insensitive' } },
        { lastName: { contains: query.search, mode: 'insensitive' } },
        { cleanedFirstName: { contains: query.search, mode: 'insensitive' } },
        { cleanedLastName: { contains: query.search, mode: 'insensitive' } },
        { cleanedCompanyName: { contains: query.search, mode: 'insensitive' } },
        { jobTitle: { contains: query.search, mode: 'insensitive' } },
        { company: { rawName: { contains: query.search, mode: 'insensitive' } } },
      ];
    }

    return where;
  }

  private async findPaginatedWithReasonPrefix(
    campaignId: string,
    query: ResultsQueryDTO,
    skip: number,
  ): Promise<{ items: LeadWithCompanyRow[]; totalItems: number }> {
    const conditions: Prisma.Sql[] = [
      Prisma.sql`l."campaignId" = ${campaignId}::uuid`,
      Prisma.sql`l."postCheckStatus" = 'FAILED'::"PostCheckStatus"`,
      Prisma.sql`l."postCheckFailureReasons"::text LIKE ${`%${query.rejectionReason}:%`}`,
    ];

    if (query.companyFit) {
      conditions.push(Prisma.sql`l."companyFitStatus" = ${query.companyFit}::"QualificationStatus"`);
    }
    if (query.titleFit) {
      conditions.push(Prisma.sql`l."titleFitStatus" = ${query.titleFit}::"QualificationStatus"`);
    }
    if (query.status) {
      conditions.push(Prisma.sql`l."processingStatus" = ${query.status}::"LeadProcessingStatus"`);
    }
    if (query.search) {
      const pattern = `%${query.search}%`;
      conditions.push(
        Prisma.sql`(
          l."email" ILIKE ${pattern}
          OR l."firstName" ILIKE ${pattern}
          OR l."lastName" ILIKE ${pattern}
          OR l."cleanedFirstName" ILIKE ${pattern}
          OR l."cleanedLastName" ILIKE ${pattern}
          OR l."cleanedCompanyName" ILIKE ${pattern}
          OR l."jobTitle" ILIKE ${pattern}
          OR c."rawName" ILIKE ${pattern}
        )`,
      );
    }

    const whereSql = Prisma.join(conditions, ' AND ');
    const sortCol = SORT_COLUMN_SQL[query.sortBy];
    const sortDir = query.sortOrder === 'desc' ? Prisma.sql`DESC` : Prisma.sql`ASC`;

    const [rows, countRows] = await Promise.all([
      this.prisma.$queryRaw<
        Array<{
          id: string;
          rowNumber: number;
          email: string;
          firstName: string | null;
          lastName: string | null;
          cleanedFirstName: string | null;
          cleanedLastName: string | null;
          cleanedCompanyName: string | null;
          jobTitle: string | null;
          processingStatus: LeadWithCompanyRowBase['processingStatus'];
          companyFitStatus: QualificationStatus;
          titleFitStatus: QualificationStatus;
          postCheckStatus: PostCheckStatus;
          postCheckFailureReasons: Prisma.JsonValue | null;
          createdAt: Date;
          companyRawName: string | null;
          companyDomain: string | null;
          companyIndustry: string | null;
          companyQualificationReason: string | null;
        }>
      >(Prisma.sql`
        SELECT
          l."id",
          l."rowNumber",
          l."email",
          l."firstName",
          l."lastName",
          l."cleanedFirstName",
          l."cleanedLastName",
          l."cleanedCompanyName",
          l."jobTitle",
          l."processingStatus",
          l."companyFitStatus",
          l."titleFitStatus",
          l."postCheckStatus",
          l."postCheckFailureReasons",
          l."createdAt",
          c."rawName" AS "companyRawName",
          c."domain" AS "companyDomain",
          c."industry" AS "companyIndustry",
          c."qualificationReason" AS "companyQualificationReason"
        FROM "leads" l
        LEFT JOIN "companies" c ON c."id" = l."companyId"
        WHERE ${whereSql}
        ORDER BY ${sortCol} ${sortDir}, l."id" ASC
        LIMIT ${query.pageSize} OFFSET ${skip}
      `),
      this.prisma.$queryRaw<Array<{ total: bigint }>>(Prisma.sql`
        SELECT COUNT(*)::bigint AS total
        FROM "leads" l
        LEFT JOIN "companies" c ON c."id" = l."companyId"
        WHERE ${whereSql}
      `),
    ]);

    const items: LeadWithCompanyRow[] = rows.map((r) => ({
      id: r.id,
      rowNumber: r.rowNumber,
      email: r.email,
      firstName: r.firstName,
      lastName: r.lastName,
      cleanedFirstName: r.cleanedFirstName,
      cleanedLastName: r.cleanedLastName,
      cleanedCompanyName: r.cleanedCompanyName,
      jobTitle: r.jobTitle,
      processingStatus: r.processingStatus,
      companyFitStatus: r.companyFitStatus,
      titleFitStatus: r.titleFitStatus,
      postCheckStatus: r.postCheckStatus,
      postCheckFailureReasons: r.postCheckFailureReasons,
      createdAt: r.createdAt,
      company: r.companyRawName
        ? {
            rawName: r.companyRawName,
            domain: r.companyDomain,
            industry: r.companyIndustry,
            qualificationReason: r.companyQualificationReason,
          }
        : null,
    }));

    return {
      items,
      totalItems: Number(countRows[0]?.total ?? 0n),
    };
  }
}
