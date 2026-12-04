import assert from 'node:assert/strict';
import { Server } from 'node:http';
import { AddressInfo } from 'node:net';
import { after, before, describe, it } from 'node:test';
import { BatchStatus, ICPProcessingStatus, ProcessingStage } from '@prisma/client';
import { createApp } from '../src/app';
import { ApiContainer, createApiContainer } from '../src/container/createApiContainer';

describe('Prompt Generation, Versioning & Approval Gating', () => {
  let container: ApiContainer;
  let server: Server;
  let baseUrl: string;
  let campaignId: string;

  before(async () => {
    container = createApiContainer();
    await container.initialize();
    const app = createApp(container);
    server = app.listen(0);
    const { port } = server.address() as AddressInfo;
    baseUrl = `http://127.0.0.1:${port}`;

    const prisma = container.prismaManager.getClient();
    const campaign = await container.campaignRepository.create({
      name: 'Phase 5 Prompt Test Campaign',
    });
    campaignId = campaign.id;

    await prisma.processingBatch.create({
      data: {
        campaignId,
        stage: ProcessingStage.INGESTING,
        batchStatus: BatchStatus.COMPLETED,
        processedCount: 5,
        importedCount: 5,
      },
    });

    await prisma.campaignICP.create({
      data: {
        campaignId,
        status: ICPProcessingStatus.COMPLETED,
        schemaVersion: 1,
        extractedText: 'Enterprise SaaS ICP',
        structuredData: {
          summary: 'Enterprise B2B SaaS companies',
          targetIndustries: ['SaaS', 'Cloud'],
          companySizes: ['200-1000'],
          geographies: ['North America'],
          targetTitles: ['CTO', 'VP Engineering'],
          excludedCriteria: ['Agencies'],
          keySignals: ['SOC2'],
        },
      },
    });
  });

  after(async () => {
    if (campaignId) {
      await container.prismaManager.getClient().campaign.deleteMany({
        where: { id: campaignId },
      });
    }
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await container.shutdown();
  });

  it('generates both prompts, increments version on edit, and gates qualification until approved', async () => {
    const genRes = await fetch(`${baseUrl}/api/campaigns/${campaignId}/prompts/generate`, {
      method: 'POST',
    });
    assert.equal(genRes.status, 201);
    const generated = (await genRes.json()) as {
      allApproved: boolean;
      prompts: Array<{ promptType: string; version: number; approvalStatus: string }>;
    };
    assert.equal(generated.allApproved, false);
    assert.equal(generated.prompts.length, 2);
    assert.equal(generated.prompts[0].version, 1);

    // Attempting to start qualification before approval fails with 409
    const blockedRes = await fetch(`${baseUrl}/api/campaigns/${campaignId}/qualify`, {
      method: 'POST',
    });
    assert.equal(blockedRes.status, 409);

    // Approve both prompts
    const approve1 = await fetch(`${baseUrl}/api/campaigns/${campaignId}/prompts/approve`, {
      method: 'POST',
    });
    assert.equal(approve1.status, 200);
    const approvedBundle = (await approve1.json()) as { allApproved: boolean };
    assert.equal(approvedBundle.allApproved, true);

    // Editing COMPANY_FIT increments version to 2 and resets approvalStatus to DRAFT
    const editRes = await fetch(`${baseUrl}/api/campaigns/${campaignId}/prompts/COMPANY_FIT`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        content: 'Updated company-fit prompt focusing strictly on B2B SaaS with 200+ employees.',
      }),
    });
    assert.equal(editRes.status, 200);
    const edited = (await editRes.json()) as { version: number; approvalStatus: string };
    assert.equal(edited.version, 2);
    assert.equal(edited.approvalStatus, 'DRAFT');

    // Qualification is blocked again until re-approved
    const blockedAfterEdit = await fetch(`${baseUrl}/api/campaigns/${campaignId}/qualify`, {
      method: 'POST',
    });
    assert.equal(blockedAfterEdit.status, 409);

    // Re-approve and verify /qualify succeeds (202)
    const approve2 = await fetch(`${baseUrl}/api/campaigns/${campaignId}/prompts/approve`, {
      method: 'POST',
    });
    assert.equal(approve2.status, 200);

    const qualifyRes = await fetch(`${baseUrl}/api/campaigns/${campaignId}/qualify`, {
      method: 'POST',
    });
    assert.equal(qualifyRes.status, 202);
  });
});
