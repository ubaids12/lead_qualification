import assert from 'node:assert/strict';
import { Server } from 'node:http';
import { Readable } from 'node:stream';
import { after, before, describe, it } from 'node:test';
import {
  IngestionErrorType,
  LeadProcessingStatus,
  PostCheckStatus,
  QualificationStatus,
  StorageProvider,
} from '@prisma/client';
import { createApp } from '../src/app';
import { ApiContainer, createApiContainer } from '../src/container/createApiContainer';
import { ExportRepository } from '../src/modules/export/ExportRepository';
import { ExportService } from '../src/modules/export/ExportService';
import { IStoragePlugin } from '../src/plugins/contracts/IStoragePlugin';

function createMockStoragePlugin(): IStoragePlugin & {
  objects: Map<string, string>;
  failNextUpload: boolean;
} {
  const objects = new Map<string, string>();
  const plugin = {
    objects,
    failNextUpload: false,
    getProviderName: () => StorageProvider.MINIO,
    getBucketName: () => 'test-bucket',
    getPresignedPutUrl: async () => 'https://example.test/put',
    createMultipartUpload: async () => 'upload-1',
    getPresignedPartUrls: async () => [],
    completeMultipartUpload: async () => ({ etag: '"etag"' }),
    abortMultipartUpload: async () => undefined,
    getObjectStream: async (key: string) => Readable.from([objects.get(key) ?? '']),
    uploadStream: async (key: string, stream: Readable) => {
      const chunks: Buffer[] = [];
      for await (const chunk of stream) {
        chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk as Uint8Array));
      }
      if (plugin.failNextUpload) {
        plugin.failNextUpload = false;
        throw new Error('Simulated storage stream failure');
      }
      const text = Buffer.concat(chunks).toString('utf8');
      objects.set(key, text);
      return { sizeBytes: Buffer.byteLength(text, 'utf8'), etag: '"mock-etag"' };
    },
    getPresignedGetUrl: async (key: string, filename: string) =>
      `https://example.test/download/${encodeURIComponent(key)}?filename=${encodeURIComponent(filename)}`,
    deleteObject: async (key: string) => {
      objects.delete(key);
    },
    headObject: async () => null,
    checkHealth: async () => true,
    destroy: () => undefined,
  };
  return plugin;
}

describe('Phase 6: Results API, Analytics API & Streaming CSV Export', () => {
  let container: ApiContainer;
  let server: Server;
  let baseUrl: string;
  let campaignId: string;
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

    const prisma = container.prismaManager.getClient();
    const campaign = await prisma.campaign.create({
      data: { name: 'Phase 6 Test Campaign' },
    });
    campaignId = campaign.id;
    createdCampaignIds.push(campaignId);

    const acme = await prisma.company.create({
      data: {
        campaignId,
        normalizedKey: 'acme.com',
        normalizedName: 'acme',
        rawName: 'Acme Corp',
        domain: 'acme.com',
        industry: 'SaaS',
        qualificationStatus: QualificationStatus.QUALIFIED,
        qualificationReason: 'Target B2B SaaS company',
      },
    });

    const beta = await prisma.company.create({
      data: {
        campaignId,
        normalizedKey: 'beta.org',
        normalizedName: 'beta',
        rawName: 'Beta NonProfit',
        domain: 'beta.org',
        industry: 'Non-Profit',
        qualificationStatus: QualificationStatus.DISQUALIFIED,
        qualificationReason: 'Out of ICP industry',
      },
    });

    await prisma.jobTitle.createMany({
      data: [
        {
          campaignId,
          normalizedTitle: 'vp engineering',
          sampleRawTitle: 'VP Engineering',
          qualificationStatus: QualificationStatus.QUALIFIED,
        },
        {
          campaignId,
          normalizedTitle: 'intern',
          sampleRawTitle: 'Intern',
          qualificationStatus: QualificationStatus.DISQUALIFIED,
        },
      ],
    });

    await prisma.ingestionError.createMany({
      data: [
        { campaignId, rowNumber: 1, errorType: IngestionErrorType.BLANK_EMAIL, errorMessage: 'Blank' },
        { campaignId, rowNumber: 2, errorType: IngestionErrorType.INVALID_EMAIL, errorMessage: 'Invalid' },
        { campaignId, rowNumber: 3, errorType: IngestionErrorType.DUPLICATE_EMAIL, errorMessage: 'Dup' },
        { campaignId, rowNumber: 4, errorType: IngestionErrorType.DUPLICATE_EMAIL, errorMessage: 'Dup' },
      ],
    });

    await prisma.lead.createMany({
      data: [
        {
          campaignId,
          companyId: acme.id,
          email: 'alice@acme.com',
          normalizedEmail: 'alice@acme.com',
          firstName: 'Alice',
          lastName: 'Smith',
          cleanedFirstName: 'Alice',
          cleanedLastName: 'Smith',
          cleanedCompanyName: 'Acme',
          jobTitle: 'VP Engineering',
          normalizedTitle: 'vp engineering',
          rowNumber: 10,
          processingStatus: LeadProcessingStatus.QUALIFIED,
          companyFitStatus: QualificationStatus.QUALIFIED,
          titleFitStatus: QualificationStatus.QUALIFIED,
          postCheckStatus: PostCheckStatus.PASSED,
        },
        {
          campaignId,
          companyId: acme.id,
          email: 'bob@gmail.com',
          normalizedEmail: 'bob@gmail.com',
          firstName: 'Bob',
          lastName: 'Jones',
          cleanedFirstName: 'Bob',
          cleanedLastName: 'Jones',
          cleanedCompanyName: 'Acme',
          jobTitle: 'VP Engineering',
          normalizedTitle: 'vp engineering',
          rowNumber: 11,
          processingStatus: LeadProcessingStatus.DISQUALIFIED,
          companyFitStatus: QualificationStatus.QUALIFIED,
          titleFitStatus: QualificationStatus.QUALIFIED,
          postCheckStatus: PostCheckStatus.FAILED,
          postCheckFailureReasons: ['PERSONAL_EMAIL_PROVIDER:gmail.com'],
        },
        {
          campaignId,
          companyId: acme.id,
          email: 'carol@otherdomain.io',
          normalizedEmail: 'carol@otherdomain.io',
          firstName: 'Carol',
          lastName: 'White',
          cleanedFirstName: 'Carol',
          cleanedLastName: 'White',
          cleanedCompanyName: 'Acme',
          jobTitle: 'VP Engineering',
          normalizedTitle: 'vp engineering',
          rowNumber: 12,
          processingStatus: LeadProcessingStatus.DISQUALIFIED,
          companyFitStatus: QualificationStatus.QUALIFIED,
          titleFitStatus: QualificationStatus.QUALIFIED,
          postCheckStatus: PostCheckStatus.FAILED,
          postCheckFailureReasons: ['DOMAIN_MISMATCH:otherdomain.io!=acme.com'],
        },
        {
          campaignId,
          companyId: acme.id,
          email: 'dave@acme.com',
          normalizedEmail: 'dave@acme.com',
          firstName: 'Dave',
          lastName: 'Brown',
          cleanedFirstName: 'Dave',
          cleanedLastName: 'Brown',
          cleanedCompanyName: 'Acme',
          jobTitle: 'Intern',
          normalizedTitle: 'intern',
          rowNumber: 13,
          processingStatus: LeadProcessingStatus.DISQUALIFIED,
          companyFitStatus: QualificationStatus.QUALIFIED,
          titleFitStatus: QualificationStatus.DISQUALIFIED,
          postCheckStatus: PostCheckStatus.PENDING,
        },
        {
          campaignId,
          companyId: beta.id,
          email: 'eve@beta.org',
          normalizedEmail: 'eve@beta.org',
          firstName: 'Eve',
          lastName: 'Green',
          cleanedFirstName: 'Eve',
          cleanedLastName: 'Green',
          cleanedCompanyName: 'Beta NonProfit',
          jobTitle: 'VP Engineering',
          normalizedTitle: 'vp engineering',
          rowNumber: 14,
          processingStatus: LeadProcessingStatus.DISQUALIFIED,
          companyFitStatus: QualificationStatus.DISQUALIFIED,
          titleFitStatus: QualificationStatus.PENDING,
          postCheckStatus: PostCheckStatus.PENDING,
        },
      ],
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

  it('GET /api/campaigns/:id/leads supports pagination, filtering, searching, and whitelisted sorting', async () => {
    // Default pagination (50) and all leads
    const allRes = await fetch(`${baseUrl}/campaigns/${campaignId}/leads`);
    assert.equal(allRes.status, 200);
    const allBody = await allRes.json();
    assert.equal(allBody.pagination.pageSize, 50);
    assert.equal(allBody.pagination.totalItems, 5);
    assert.equal(allBody.items.length, 5);

    // Filter by status=QUALIFIED
    const qualRes = await fetch(`${baseUrl}/campaigns/${campaignId}/leads?status=QUALIFIED`);
    const qualBody = await qualRes.json();
    assert.equal(qualBody.pagination.totalItems, 1);
    assert.equal(qualBody.items[0].email, 'alice@acme.com');

    // Filter by rejectionReason=PERSONAL_EMAIL_PROVIDER
    const personalRes = await fetch(
      `${baseUrl}/campaigns/${campaignId}/leads?rejectionReason=PERSONAL_EMAIL_PROVIDER`,
    );
    const personalBody = await personalRes.json();
    assert.equal(personalBody.pagination.totalItems, 1);
    assert.equal(personalBody.items[0].email, 'bob@gmail.com');

    // Search by company / contact / title + sort desc
    const searchRes = await fetch(
      `${baseUrl}/campaigns/${campaignId}/leads?search=Acme&sortBy=rowNumber&sortOrder=desc&pageSize=2&page=1`,
    );
    const searchBody = await searchRes.json();
    assert.equal(searchBody.pagination.totalItems, 4);
    assert.equal(searchBody.pagination.totalPages, 2);
    assert.equal(searchBody.items.length, 2);
    assert.equal(searchBody.items[0].rowNumber, 13);

    // Rejects non-whitelisted sort field & pageSize > 100
    const badSort = await fetch(`${baseUrl}/campaigns/${campaignId}/leads?sortBy=password`);
    assert.equal(badSort.status, 400);

    const badSize = await fetch(`${baseUrl}/campaigns/${campaignId}/leads?pageSize=101`);
    assert.equal(badSize.status, 400);
  });

  it('GET /api/campaigns/:id/analytics returns accurate SQL-aggregated funnel metrics without double-counting', async () => {
    const res = await fetch(`${baseUrl}/campaigns/${campaignId}/analytics`);
    assert.equal(res.status, 200);
    const data = await res.json();

    assert.equal(data.totalImportedLeads, 5);
    assert.equal(data.blankEmailDrops, 1);
    assert.equal(data.malformedEmailDrops, 1);
    assert.equal(data.duplicateEmailDrops, 2);
    assert.equal(data.totalInputRows, 9);
    assert.equal(data.remainingLeadsAfterPreprocessing, 5);
    assert.equal(data.uniqueCompaniesIdentified, 2);
    assert.equal(data.companyFitCount, 1);
    assert.equal(data.companyNoFitCount, 1);
    assert.equal(data.leadsPassingCompanyFit, 4);
    assert.equal(data.uniqueTitlesEvaluated, 2);
    assert.equal(data.titleFitCount, 1);
    assert.equal(data.titleNoFitCount, 1);
    assert.equal(data.leadsPassingTitleFit, 3);
    assert.equal(data.personalEmailDrops, 1);
    assert.equal(data.domainMismatchDrops, 1);
    assert.equal(data.finalQualifiedLeads, 1);
  });

  it('ExportService streams qualified leads with keyset pagination, handles retries/idempotency, generates presigned URL, and cleans up expired exports', async () => {
    const prisma = container.prismaManager.getClient();
    const mockStorage = createMockStoragePlugin();
    const exportRepo = new ExportRepository(prisma);
    const exportService = new ExportService(
      container.campaignRepository,
      exportRepo,
      mockStorage,
      container.queueManager,
      container.config.upload,
    );

    // Request export + idempotent second request while PENDING
    const job1 = await exportService.requestExport(campaignId, { qualifiedOnly: true });
    const job2 = await exportService.requestExport(campaignId, { qualifiedOnly: true });
    assert.equal(job1.id, job2.id);
    assert.equal(job1.status, 'PENDING');

    // Simulate failure & retry
    mockStorage.failNextUpload = true;
    await assert.rejects(() => exportService.processExport(campaignId, job1.id), /Simulated/);
    const failedJob = await exportService.getExportById(campaignId, job1.id);
    assert.equal(failedJob.status, 'FAILED');

    // Retry succeeds
    const result = await exportService.processExport(campaignId, job1.id);
    assert.equal(result.skipped, false);
    assert.equal(result.rowCount, 1);
    assert.ok(result.sizeBytes > 0);

    // Idempotent re-run skips
    const rerun = await exportService.processExport(campaignId, job1.id);
    assert.equal(rerun.skipped, true);

    // Presigned download URL generated & CSV contains only qualified lead
    const completed = await exportService.getExportById(campaignId, job1.id);
    assert.equal(completed.status, 'COMPLETED');
    assert.ok(completed.downloadUrl?.includes('https://example.test/download/'));

    const storedKey = Array.from(mockStorage.objects.keys())[0];
    const csvContent = mockStorage.objects.get(storedKey) ?? '';
    assert.ok(csvContent.includes('alice@acme.com'));
    assert.ok(!csvContent.includes('bob@gmail.com'));
    assert.ok(!csvContent.includes('eve@beta.org'));

    // Cleanup expired exports
    await prisma.exportJob.update({
      where: { id: job1.id },
      data: { expiresAt: new Date(Date.now() - 10_000) },
    });
    const cleaned = await exportService.cleanupExpiredExports();
    assert.equal(cleaned, 1);
    assert.equal(mockStorage.objects.has(storedKey), false);
  });
});
