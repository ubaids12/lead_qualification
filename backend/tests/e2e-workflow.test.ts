import assert from 'node:assert/strict';
import { Server } from 'node:http';
import { Readable } from 'node:stream';
import { after, before, describe, it } from 'node:test';
import { StorageProvider } from '@prisma/client';
import { z, ZodType } from 'zod';
import { createApp } from '../src/app';
import { ApiContainer, createApiContainer } from '../src/container/createApiContainer';
import { ExportRepository } from '../src/modules/export/ExportRepository';
import { ExportService } from '../src/modules/export/ExportService';
import { ICPRepository } from '../src/modules/icp/ICPRepository';
import { ICPService } from '../src/modules/icp/ICP.Service';
import { IngestionService } from '../src/modules/ingestion/Ingestion.Service';
import { LeadNormalizer } from '../src/modules/ingestion/LeadNormalizer';
import { ParameterizedBatchWriter } from '../src/modules/ingestion/ParameterizedBatchWriter';
import { CompanyQualificationService } from '../src/modules/qualification/CompanyQualificationService';
import { PostFitCheckService } from '../src/modules/qualification/PostFitCheck.Service';
import { TitleQualificationService } from '../src/modules/qualification/TitleQualification.Service';
import { IAIProviderPlugin } from '../src/plugins/contracts/IAIProviderPlugin';
import { IPDFProcessorPlugin } from '../src/plugins/contracts/IPDFProcessorPlugin';
import { IStoragePlugin } from '../src/plugins/contracts/IStoragePlugin';
import { FastCSVParserPlugin } from '../src/plugins/csv/FastCSVParserPlugin';

describe('Phase 7 End-to-End 10-Step Workflow Test', () => {
  let container: ApiContainer;
  let server: Server;
  let baseUrl: string;
  const createdCampaignIds: string[] = [];

  before(async () => {
    container = createApiContainer();
    await container.initialize();

    const app = createApp(container);
    await new Promise<void>((resolve) => {
      server = app.listen(0, () => {
        const addr = server.address();
        if (addr && typeof addr === 'object') {
          baseUrl = `http://127.0.0.1:${addr.port}/api`;
        }
        resolve();
      });
    });
  });

  after(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    if (createdCampaignIds.length > 0) {
      await container.prismaManager.getClient().campaign.deleteMany({
        where: { id: { in: createdCampaignIds } },
      });
    }
    await container.shutdown();
  });

  it('executes the complete 10-step lead qualification and CSV export workflow', async () => {
    const prisma = container.prismaManager.getClient();

    // 1. Create campaign via HTTP API
    const createRes = await fetch(`${baseUrl}/campaigns`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'E2E Full Workflow Campaign' }),
    });
    assert.equal(createRes.status, 201);
    const campaign = await createRes.json();
    const campaignId: string = campaign.id;
    createdCampaignIds.push(campaignId);

    // 2. Mock storage + PDF + AI plugins for deterministic offline E2E execution
    const sampleCsv = [
      'Email,First Name,Last Name,Company,Domain,Industry,Job Title',
      'alice@acme.com,Alice,Smith,Acme Corp,acme.com,SaaS,VP Engineering',
      'bob@gmail.com,Bob,Jones,Acme Corp,acme.com,SaaS,VP Engineering',
      'eve@beta.org,Eve,Green,Beta Org,beta.org,Non-Profit,Intern',
      ',Blank,User,Acme Corp,acme.com,SaaS,VP Engineering',
    ].join('\n');

    const storedObjects = new Map<string, string>([
      ['e2e/leads.csv', sampleCsv],
      ['e2e/icp.pdf', '%PDF-1.4 mock'],
    ]);

    const mockStorage: IStoragePlugin = {
      getProviderName: () => StorageProvider.MINIO,
      getBucketName: () => 'e2e-bucket',
      getPresignedPutUrl: async () => 'https://example.test/put',
      createMultipartUpload: async () => 'up-1',
      getPresignedPartUrls: async () => [],
      completeMultipartUpload: async () => ({ etag: '"e1"' }),
      abortMultipartUpload: async () => undefined,
      getObjectStream: async (key: string) => Readable.from([storedObjects.get(key) ?? '']),
      uploadStream: async (key: string, stream: Readable) => {
        const chunks: Buffer[] = [];
        for await (const chunk of stream) {
          chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk as Uint8Array));
        }
        const content = Buffer.concat(chunks).toString('utf8');
        storedObjects.set(key, content);
        return { sizeBytes: Buffer.byteLength(content, 'utf8'), etag: '"exp-etag"' };
      },
      getPresignedGetUrl: async (key: string, filename: string) =>
        `https://example.test/get/${encodeURIComponent(key)}?filename=${encodeURIComponent(filename)}`,
      deleteObject: async (key: string) => {
        storedObjects.delete(key);
      },
      headObject: async () => null,
      checkHealth: async () => true,
      destroy: () => undefined,
    };

    const mockPdf: IPDFProcessorPlugin = {
      extractText: async () => 'Ideal Customer Profile: B2B SaaS companies, target VP Engineering.',
    };

    const mockAi: IAIProviderPlugin = {
      getProviderName: () => 'mock-ai',
      generateStructuredJSON: async <T>(
        systemPrompt: string,
        _userPrompt: string,
        schema: ZodType<T, z.ZodTypeDef, unknown>,
      ): Promise<T> => {
        if (systemPrompt.includes('companyId')) {
          const companies = await prisma.company.findMany({ where: { campaignId } });
          return schema.parse({
            results: companies.map((c) => ({
              companyId: c.id,
              decision: c.domain === 'acme.com' ? 'QUALIFIED' : 'DISQUALIFIED',
              reason: c.domain === 'acme.com' ? 'Matches SaaS ICP' : 'Non-profit excluded',
              confidence: 0.95,
            })),
          });
        }

        if (systemPrompt.includes('titleId')) {
          const titles = await prisma.jobTitle.findMany({ where: { campaignId } });
          return schema.parse({
            results: titles.map((t) => ({
              titleId: t.id,
              decision: t.normalizedTitle.includes('vp') ? 'QUALIFIED' : 'DISQUALIFIED',
              reason: t.normalizedTitle.includes('vp') ? 'Target buyer' : 'Too junior',
              confidence: 0.92,
            })),
          });
        }

        return schema.parse({
          summary: 'B2B SaaS companies with VP Engineering buyers',
          targetIndustries: ['SaaS'],
          companySizes: ['50-500'],
          geographies: ['North America'],
          targetTitles: ['VP Engineering'],
          excludedCriteria: ['Non-Profit'],
          keySignals: ['Hiring engineers'],
        });
      },
    };

    // 3. CSV Ingestion
    const ingestionService = new IngestionService(
      prisma,
      mockStorage,
      new FastCSVParserPlugin(),
      new LeadNormalizer(),
      new ParameterizedBatchWriter(prisma),
      100,
    );
    const ingSummary = await ingestionService.ingestCampaignCSV(campaignId, 'e2e/leads.csv');
    assert.equal(ingSummary.importedCount, 3);
    assert.equal(ingSummary.rejectedCount, 1);

    // 4. ICP Extraction + Prompt Generation
    const icpService = new ICPService(
      new ICPRepository(prisma),
      mockStorage,
      mockPdf,
      mockAi,
      container.promptService,
    );
    const icpRes = await icpService.extractICP(campaignId, 'e2e/icp.pdf');
    assert.equal(icpRes.skipped, false);

    // 5. Approve Prompts via HTTP API
    const approveRes = await fetch(`${baseUrl}/campaigns/${campaignId}/prompts/approve`, {
      method: 'POST',
    });
    assert.equal(approveRes.status, 200);

    // 6. Company-Fit Qualification
    const companyQual = new CompanyQualificationService(prisma, mockAi, 20);
    const compSummary = await companyQual.qualifyCompanies(campaignId);
    assert.equal(compSummary.processedCount, 2);

    // 7. Title-Fit Qualification
    const titleQual = new TitleQualificationService(prisma, mockAi, 25);
    const titleSummary = await titleQual.qualifyTitles(campaignId);
    assert.equal(titleSummary.processedCount, 1);

    // 8. Deterministic Post-Fit Checks
    const postCheck = new PostFitCheckService(prisma, 100);
    const postSummary = await postCheck.runPostChecks(campaignId);
    assert.equal(postSummary.processedCount, 3);

    // 9. Verify Analytics & Results APIs
    const analyticsRes = await fetch(`${baseUrl}/campaigns/${campaignId}/analytics`);
    assert.equal(analyticsRes.status, 200);
    const analytics = await analyticsRes.json();
    assert.equal(analytics.totalImportedLeads, 3);
    assert.equal(analytics.blankEmailDrops, 1);
    assert.equal(analytics.personalEmailDrops, 1);
    assert.equal(analytics.finalQualifiedLeads, 1);

    const leadsRes = await fetch(`${baseUrl}/campaigns/${campaignId}/leads?status=QUALIFIED`);
    assert.equal(leadsRes.status, 200);
    const leadsBody = await leadsRes.json();
    assert.equal(leadsBody.items.length, 1);
    assert.equal(leadsBody.items[0].email, 'alice@acme.com');

    // 10. CSV Export & Download URL
    const exportService = new ExportService(
      container.campaignRepository,
      new ExportRepository(prisma),
      mockStorage,
      container.queueManager,
      container.config.upload,
    );
    const exportJob = await exportService.requestExport(campaignId, { qualifiedOnly: true });
    const exportRun = await exportService.processExport(campaignId, exportJob.id);
    assert.equal(exportRun.rowCount, 1);

    const exportDone = await exportService.getExportById(campaignId, exportJob.id);
    assert.equal(exportDone.status, 'COMPLETED');
    assert.ok(exportDone.downloadUrl?.startsWith('https://example.test/get/'));
  });
});
