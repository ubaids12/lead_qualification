import assert from 'node:assert/strict';
import { Readable } from 'node:stream';
import { after, before, describe, it } from 'node:test';
import { BatchStatus, ICPProcessingStatus, ProcessingStage } from '@prisma/client';
import { PDFDocument, StandardFonts } from 'pdf-lib';
import { z, ZodType } from 'zod';
import { createWorkerContainer, WorkerContainer } from '../src/container/createWorkerContainer';
import { ICPRepository } from '../src/modules/icp/ICPRepository';
import { ICPService } from '../src/modules/icp/ICP.Service';
import { structuredICPSchema } from '../src/modules/icp/ICPSchema';
import {
  AIResponseValidationError,
  IAIProviderPlugin,
  parseAndValidateAIResponse,
} from '../src/plugins/contracts/IAIProviderPlugin';
import { IPDFProcessorPlugin } from '../src/plugins/contracts/IPDFProcessorPlugin';
import { IStoragePlugin } from '../src/plugins/contracts/IStoragePlugin';
import { PDFParseProcessorPlugin } from '../src/plugins/pdf/PDFParseProcessorPlugin';

async function buildMinimalPdfBuffer(text: string): Promise<Buffer> {
  const doc = await PDFDocument.create();
  const page = doc.addPage([612, 792]);
  const font = await doc.embedFont(StandardFonts.Helvetica);
  page.drawText(text, { x: 50, y: 700, size: 12, font });
  const bytes = await doc.save({ useObjectStreams: false });
  return Buffer.from(bytes);
}

describe('ICP PDF Extraction & Structured AI Validation', () => {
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

  it('extracts text from a PDF buffer via PDFParseProcessorPlugin', async () => {
    const plugin = new PDFParseProcessorPlugin();
    const pdfBuf = await buildMinimalPdfBuffer('Target B2B SaaS companies with 50 to 500 employees');
    const text = await plugin.extractText(pdfBuf);
    assert.ok(text.includes('Target B2B SaaS companies'));
  });

  it('validates structured AI responses with Zod and rejects malformed payloads', () => {
    const validJson = JSON.stringify({
      summary: 'Mid-market B2B SaaS companies in North America',
      targetIndustries: ['SaaS', 'FinTech'],
      companySizes: ['50-500'],
      geographies: ['US', 'Canada'],
      targetTitles: ['VP Sales', 'CRO'],
      excludedCriteria: ['B2C'],
      keySignals: ['Hiring SDRs'],
    });
    const parsed = parseAndValidateAIResponse(validJson, structuredICPSchema);
    assert.equal(parsed.targetIndustries[0], 'SaaS');

    assert.throws(
      () => parseAndValidateAIResponse('not-json', structuredICPSchema),
      AIResponseValidationError,
    );

    assert.throws(
      () => parseAndValidateAIResponse(JSON.stringify({ summary: '' }), structuredICPSchema),
      AIResponseValidationError,
    );
  });

  it('persists CampaignICP, handles failures, recovers on retry, and advances stage when ingestion is done', async () => {
    const prisma = container.prismaManager.getClient();
    const campaign = await container.campaignRepository.create({
      name: 'Phase 4 ICP Extraction Test',
    });
    createdCampaignIds.push(campaign.id);

    // Mark ingestion completed first so we can verify stage advancement to AWAITING_PROMPT_REVIEW
    await prisma.processingBatch.create({
      data: {
        campaignId: campaign.id,
        stage: ProcessingStage.INGESTING,
        batchStatus: BatchStatus.COMPLETED,
        processedCount: 10,
        importedCount: 10,
      },
    });

    const pdfBuf = await buildMinimalPdfBuffer('Enterprise FinTech ICP Document');
    const mockStorage = {
      getObjectStream: async () => Readable.from([pdfBuf]),
    } as unknown as IStoragePlugin;

    let shouldFail = true;
    const mockAI: IAIProviderPlugin = {
      getProviderName: () => 'mock-ai',
      generateStructuredJSON: async <T>(
        _sys: string,
        _user: string,
        schema: ZodType<T, z.ZodTypeDef, unknown>,
      ): Promise<T> => {
        if (shouldFail) {
          throw new Error('Simulated AI rate limit 429');
        }
        return schema.parse({
          summary: 'Enterprise FinTech organizations',
          targetIndustries: ['FinTech'],
          companySizes: ['500+'],
          geographies: ['North America'],
          targetTitles: ['CTO', 'VP Engineering'],
          excludedCriteria: [],
          keySignals: ['SOC2'],
        });
      },
    };

    const icpRepo = new ICPRepository(prisma);
    const icpService = new ICPService(
      icpRepo,
      mockStorage,
      new PDFParseProcessorPlugin() as IPDFProcessorPlugin,
      mockAI,
    );

    // 1. Simulate AI failure
    await assert.rejects(() => icpService.extractICP(campaign.id, 'icp.pdf'), /429/);
    const failedIcp = await icpRepo.findByCampaignId(campaign.id);
    assert.equal(failedIcp?.status, ICPProcessingStatus.FAILED);
    assert.ok(failedIcp?.errorMessage?.includes('429'));

    // 2. Retry succeeds and advances campaign stage
    shouldFail = false;
    const result = await icpService.extractICP(campaign.id, 'icp.pdf');
    assert.equal(result.skipped, false);
    assert.equal(result.structuredData?.summary, 'Enterprise FinTech organizations');

    const updatedCampaign = await prisma.campaign.findUnique({ where: { id: campaign.id } });
    assert.equal(updatedCampaign?.currentStage, ProcessingStage.AWAITING_PROMPT_REVIEW);

    // 3. Re-running after COMPLETED is idempotent
    const rerun = await icpService.extractICP(campaign.id, 'icp.pdf');
    assert.equal(rerun.skipped, true);
  });
});
