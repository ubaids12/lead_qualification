import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import {
  BatchStatus,
  CampaignStatus,
  ICPProcessingStatus,
  LeadProcessingStatus,
  PostCheckStatus,
  ProcessingStage,
  PromptApprovalStatus,
  PromptType,
  QualificationStatus,
} from '@prisma/client';
import { z, ZodType } from 'zod';
import { createWorkerContainer, WorkerContainer } from '../src/container/createWorkerContainer';
import { QualificationOrchestrationService } from '../src/modules/qualification/QualificationOrchestrationService';
import { CompanyQualificationService } from '../src/modules/qualification/CompanyQualificationService';
import { PostFitCheckService } from '../src/modules/qualification/PostFitCheck.Service';
import { TitleQualificationService } from '../src/modules/qualification/TitleQualification.Service';
import { IAIProviderPlugin } from '../src/plugins/contracts/IAIProviderPlugin';

describe('Qualification Pipeline: Company-Fit, Title-Fit, Post-Fit & Pause/Resume', () => {
  let container: WorkerContainer;
  const createdCampaignIds: string[] = [];

  before(async () => {
    container = createWorkerContainer();
    await container.initialize();
  });

  after(async () => {
    if (createdCampaignIds.length > 0) {
      await container.prismaManager.getClient().campaign.deleteMany({
        where: { id: { in: createdCampaignIds } },
      });
    }
    await container.shutdown();
  });

  it('evaluates deterministic post-fit checks, domain rules, and name/company cleaning', () => {
    const service = new PostFitCheckService(container.prismaManager.getClient(), 100);

    // 1. Personal email blocked
    const personal = service.evaluateLeadDeterministically({
      normalizedEmail: 'alice@gmail.com',
      firstName: '  ALICE! ',
      lastName: 'o\'connor ',
      companyRawName: 'Acme Software, Inc.',
      companyDomain: 'acme.com',
    });
    assert.equal(personal.passed, false);
    assert.ok(personal.reasons.includes('PERSONAL_EMAIL_PROVIDER:gmail.com'));
    assert.equal(personal.cleanedFirstName, 'Alice');
    assert.equal(personal.cleanedCompanyName, 'Acme Software');

    // 2. Company-domain exception when company domain is gmail.com
    const exception = service.evaluateLeadDeterministically({
      normalizedEmail: 'staff@gmail.com',
      firstName: 'Bob',
      lastName: 'Lee',
      companyRawName: 'Gmail Corp.',
      companyDomain: 'gmail.com',
    });
    assert.equal(exception.passed, true);
    assert.equal(exception.reasons.length, 0);
    assert.equal(exception.cleanedCompanyName, 'Gmail');

    // 3. Corporate domain mismatch
    const mismatch = service.evaluateLeadDeterministically({
      normalizedEmail: 'carol@competitor.io',
      firstName: 'Carol',
      lastName: 'King',
      companyRawName: 'Acme LLC',
      companyDomain: 'acme.com',
    });
    assert.equal(mismatch.passed, false);
    assert.ok(mismatch.reasons.some((r) => r.startsWith('DOMAIN_MISMATCH:')));

    // 4. Conservative subdomain match passes
    const subdomain = service.evaluateLeadDeterministically({
      normalizedEmail: 'dan@eu.acme.com',
      firstName: 'Dan',
      lastName: 'Wu',
      companyRawName: 'Acme GmbH',
      companyDomain: 'acme.com',
    });
    assert.equal(subdomain.passed, true);
    assert.equal(subdomain.cleanedCompanyName, 'Acme');
  });

  it('runs end-to-end company qualification, title qualification, post-checks, and pause/resume idempotently', async () => {
    const prisma = container.prismaManager.getClient();
    const campaign = await container.campaignRepository.create({
      name: 'Phase 5 Full Pipeline Test',
    });
    createdCampaignIds.push(campaign.id);

    await prisma.processingBatch.create({
      data: {
        campaignId: campaign.id,
        stage: ProcessingStage.INGESTING,
        batchStatus: BatchStatus.COMPLETED,
        processedCount: 4,
        importedCount: 4,
      },
    });

    await prisma.campaignICP.create({
      data: {
        campaignId: campaign.id,
        status: ICPProcessingStatus.COMPLETED,
        schemaVersion: 2,
        structuredData: {
          summary: 'B2B SaaS',
          targetIndustries: ['SaaS'],
          companySizes: ['50-500'],
          geographies: ['US'],
          targetTitles: ['CTO', 'VP Engineering'],
          excludedCriteria: [],
          keySignals: [],
        },
      },
    });

    await prisma.campaignPrompt.createMany({
      data: [
        {
          campaignId: campaign.id,
          promptType: PromptType.COMPANY_FIT,
          content: 'Qualify B2B SaaS companies.',
          version: 3,
          approvalStatus: PromptApprovalStatus.APPROVED,
          approvedAt: new Date(),
        },
        {
          campaignId: campaign.id,
          promptType: PromptType.TITLE_FIT,
          content: 'Qualify engineering leaders.',
          version: 2,
          approvalStatus: PromptApprovalStatus.APPROVED,
          approvedAt: new Date(),
        },
      ],
    });

    const acme = await prisma.company.create({
      data: {
        campaignId: campaign.id,
        normalizedKey: 'domain:acme.com',
        normalizedName: 'acme',
        rawName: 'Acme, Inc.',
        domain: 'acme.com',
      },
    });
    const bakery = await prisma.company.create({
      data: {
        campaignId: campaign.id,
        normalizedKey: 'domain:localbakery.com',
        normalizedName: 'local bakery',
        rawName: 'Local Bakery LLC',
        domain: 'localbakery.com',
      },
    });
    const omitted = await prisma.company.create({
      data: {
        campaignId: campaign.id,
        normalizedKey: 'domain:omitted.io',
        normalizedName: 'omitted',
        rawName: 'Omitted Co',
        domain: 'omitted.io',
      },
    });

    // Leads: 2 in Acme (one valid CTO, one personal gmail CTO), 1 in Bakery (disqualified company), 1 in Omitted
    await prisma.lead.createMany({
      data: [
        {
          campaignId: campaign.id,
          companyId: acme.id,
          email: 'alice@acme.com',
          normalizedEmail: 'alice@acme.com',
          firstName: '  alice ',
          lastName: 'SMITH',
          jobTitle: 'CTO',
          normalizedTitle: 'cto',
          rowNumber: 1,
          processingStatus: LeadProcessingStatus.INGESTED,
        },
        {
          campaignId: campaign.id,
          companyId: acme.id,
          email: 'personal@gmail.com',
          normalizedEmail: 'personal@gmail.com',
          firstName: 'Bob',
          lastName: 'Personal',
          jobTitle: 'CTO',
          normalizedTitle: 'cto',
          rowNumber: 2,
          processingStatus: LeadProcessingStatus.INGESTED,
        },
        {
          campaignId: campaign.id,
          companyId: bakery.id,
          email: 'owner@localbakery.com',
          normalizedEmail: 'owner@localbakery.com',
          firstName: 'Carol',
          lastName: 'Baker',
          jobTitle: 'Owner',
          normalizedTitle: 'owner',
          rowNumber: 3,
          processingStatus: LeadProcessingStatus.INGESTED,
        },
        {
          campaignId: campaign.id,
          companyId: omitted.id,
          email: 'dan@omitted.io',
          normalizedEmail: 'dan@omitted.io',
          firstName: 'Dan',
          lastName: 'Omitted',
          jobTitle: 'VP Engineering',
          normalizedTitle: 'vp engineering',
          rowNumber: 4,
          processingStatus: LeadProcessingStatus.INGESTED,
        },
      ],
    });

    let companyCalls = 0;
    let titleCalls = 0;

    const mockAI: IAIProviderPlugin = {
      getProviderName: () => 'mock-ai',
      generateStructuredJSON: async <T>(
        _sys: string,
        userPrompt: string,
        schema: ZodType<T, z.ZodTypeDef, unknown>,
      ): Promise<T> => {
        if (userPrompt.includes('Evaluate these companies:')) {
          companyCalls += 1;
          const jsonPart = userPrompt.split('Evaluate these companies:\n')[1] ?? '[]';
          const items = JSON.parse(jsonPart) as Array<{ companyId: string; name: string }>;
          const results = items
            .filter((c) => c.companyId !== omitted.id) // Intentionally omit one to test isolation
            .map((c) => ({
              companyId: c.companyId,
              decision: c.companyId === acme.id ? ('QUALIFIED' as const) : ('DISQUALIFIED' as const),
              reason: c.companyId === acme.id ? 'Matches B2B SaaS' : 'Local retail bakery',
              confidence: 0.9,
            }));
          return schema.parse({ results });
        }

        titleCalls += 1;
        const jsonPart = userPrompt.split('Evaluate these job titles:\n')[1] ?? '[]';
        const items = JSON.parse(jsonPart) as Array<{ titleId: string; normalizedTitle: string }>;
        return schema.parse({
          results: items.map((t) => ({
            titleId: t.titleId,
            decision: t.normalizedTitle === 'cto' ? ('QUALIFIED' as const) : ('DISQUALIFIED' as const),
            reason: 'Matches engineering decision maker',
            confidence: 0.95,
          })),
        });
      },
    };

    // Test pause & resume during CompanyQualification (batchSize = 2 across 3 companies -> 2 batches)
    const companyService = new CompanyQualificationService(prisma, mockAI, 2);

    const orchestrationService = new QualificationOrchestrationService(
      prisma,
      container.queueManager
    );

    // Pause before first run -> exits cleanly without evaluating
    await orchestrationService.pauseCampaign(campaign.id);
    const pausedRun = await companyService.qualifyCompanies(campaign.id);
    assert.equal(pausedRun.paused, true);
    assert.equal(companyCalls, 0);

    // Resume and run company qualification
    await orchestrationService.resumeCampaign(campaign.id);
    const companyRun = await companyService.qualifyCompanies(campaign.id);
    assert.equal(companyRun.paused, false);
    assert.equal(companyRun.skipped, false);
    assert.equal(companyCalls, 2); // 2 batches (2 + 1)

    // Verify promptVersion & icpVersion persisted, and omitted company isolated as FAILED
    const acmeDb = await prisma.company.findUnique({ where: { id: acme.id } });
    const omittedDb = await prisma.company.findUnique({ where: { id: omitted.id } });
    assert.equal(acmeDb?.qualificationStatus, QualificationStatus.QUALIFIED);
    assert.equal(acmeDb?.promptVersion, 3);
    assert.equal(acmeDb?.icpVersion, 2);
    assert.equal(omittedDb?.qualificationStatus, QualificationStatus.FAILED);

    // Re-running completed company qualification is idempotent
    const companyRerun = await companyService.qualifyCompanies(campaign.id);
    assert.equal(companyRerun.skipped, true);
    assert.equal(companyCalls, 2);

    // Run Title Qualification: only 'cto' (from Acme) should be extracted, NOT 'owner' or 'vp engineering'
    const titleService = new TitleQualificationService(prisma, mockAI, 10);
    const titleRun = await titleService.qualifyTitles(campaign.id);
    assert.equal(titleRun.skipped, false);
    assert.equal(titleCalls, 1);

    const jobTitles = await prisma.jobTitle.findMany({ where: { campaignId: campaign.id } });
    assert.equal(jobTitles.length, 1);
    assert.equal(jobTitles[0].normalizedTitle, 'cto');
    assert.equal(jobTitles[0].promptVersion, 2);

    // Run Deterministic Post-Fit Checks
    const postCheckService = new PostFitCheckService(prisma, 10);
    const postRun = await postCheckService.runPostChecks(campaign.id);
    assert.equal(postRun.skipped, false);

    const leads = await prisma.lead.findMany({
      where: { campaignId: campaign.id },
      orderBy: { rowNumber: 'asc' },
    });

    // Lead 1 (alice@acme.com): QUALIFIED, original firstName preserved, cleanedFirstName = 'Alice'
    assert.equal(leads[0].processingStatus, LeadProcessingStatus.QUALIFIED);
    assert.equal(leads[0].postCheckStatus, PostCheckStatus.PASSED);
    assert.equal(leads[0].firstName, '  alice ');
    assert.equal(leads[0].cleanedFirstName, 'Alice');
    assert.equal(leads[0].cleanedCompanyName, 'Acme');

    // Lead 2 (personal@gmail.com): companyFit QUALIFIED, titleFit QUALIFIED, postCheck FAILED -> DISQUALIFIED
    assert.equal(leads[1].companyFitStatus, QualificationStatus.QUALIFIED);
    assert.equal(leads[1].titleFitStatus, QualificationStatus.QUALIFIED);
    assert.equal(leads[1].postCheckStatus, PostCheckStatus.FAILED);
    assert.equal(leads[1].processingStatus, LeadProcessingStatus.DISQUALIFIED);

    // Lead 3 (localbakery): DISQUALIFIED
    assert.equal(leads[2].companyFitStatus, QualificationStatus.DISQUALIFIED);
    assert.equal(leads[2].processingStatus, LeadProcessingStatus.DISQUALIFIED);

    // Campaign marked COMPLETED
    const finalCampaign = await prisma.campaign.findUnique({ where: { id: campaign.id } });
    assert.equal(finalCampaign?.status, CampaignStatus.COMPLETED);
    assert.equal(finalCampaign?.currentStage, ProcessingStage.COMPLETED);
  });
});
