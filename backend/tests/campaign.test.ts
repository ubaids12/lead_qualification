import assert from 'node:assert/strict';
import { Server } from 'node:http';
import { AddressInfo } from 'node:net';
import { after, before, describe, it } from 'node:test';
import { Prisma } from '@prisma/client';
import { createApp } from '../src/app';
import { ApiContainer, createApiContainer } from '../src/container/createApiContainer';

describe('Campaign API & Database Constraints', () => {
  let container: ApiContainer;
  let server: Server;
  let baseUrl: string;
  const createdCampaignIds: string[] = [];

  before(async () => {
    container = createApiContainer();
    await container.initialize();
    const app = createApp(container);
    server = app.listen(0);
    const { port } = server.address() as AddressInfo;
    baseUrl = `http://127.0.0.1:${port}`;
  });

  after(async () => {
    if (createdCampaignIds.length > 0) {
      await container.prismaManager.getClient().campaign.deleteMany({
        where: { id: { in: createdCampaignIds } },
      });
    }
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await container.shutdown();
  });

  it('POST /api/campaigns creates a campaign and initial ProcessingState', async () => {
    const res = await fetch(`${baseUrl}/api/campaigns`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: 'Test Phase 2 Campaign',
        description: 'Integration test campaign',
      }),
    });

    assert.equal(res.status, 201);
    const body = (await res.json()) as {
      id: string;
      name: string;
      description: string;
      status: string;
      currentStage: string;
    };
    createdCampaignIds.push(body.id);

    assert.equal(body.name, 'Test Phase 2 Campaign');
    assert.equal(body.description, 'Integration test campaign');
    assert.equal(body.status, 'DRAFT');
    assert.equal(body.currentStage, 'CREATED');
  });

  it('GET /api/campaigns/:id retrieves campaign details', async () => {
    const id = createdCampaignIds[0];
    const res = await fetch(`${baseUrl}/api/campaigns/${id}`);
    assert.equal(res.status, 200);
    const body = (await res.json()) as { id: string; name: string };
    assert.equal(body.id, id);
    assert.equal(body.name, 'Test Phase 2 Campaign');
  });

  it('GET /api/campaigns/:id/status returns lightweight status without leads or batches', async () => {
    const id = createdCampaignIds[0];
    const res = await fetch(`${baseUrl}/api/campaigns/${id}/status`);
    assert.equal(res.status, 200);
    const body = (await res.json()) as Record<string, unknown>;

    assert.equal(body.id, id);
    assert.equal(body.status, 'DRAFT');
    assert.equal(body.currentStage, 'CREATED');
    assert.ok(body.processing !== null && typeof body.processing === 'object');
    assert.equal('leads' in body, false);
    assert.equal('processingBatches' in body, false);
  });

  it('GET /api/campaigns supports server-side pagination', async () => {
    for (let i = 1; i <= 3; i++) {
      const createRes = await fetch(`${baseUrl}/api/campaigns`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: `Paginated Campaign ${i}` }),
      });
      assert.equal(createRes.status, 201);
      const created = (await createRes.json()) as { id: string };
      createdCampaignIds.push(created.id);
    }

    const page1Res = await fetch(`${baseUrl}/api/campaigns?page=1&pageSize=2`);
    assert.equal(page1Res.status, 200);
    const page1 = (await page1Res.json()) as {
      items: Array<{ id: string }>;
      pagination: { page: number; pageSize: number; totalItems: number; totalPages: number };
    };

    assert.equal(page1.items.length, 2);
    assert.equal(page1.pagination.page, 1);
    assert.equal(page1.pagination.pageSize, 2);
    assert.ok(page1.pagination.totalItems >= 4);
    assert.ok(page1.pagination.totalPages >= 2);
  });

  it('PATCH /api/campaigns/:id updates metadata and enforces status transitions', async () => {
    const id = createdCampaignIds[0];
    const patchRes = await fetch(`${baseUrl}/api/campaigns/${id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'Updated Campaign Name', status: 'ACTIVE' }),
    });
    assert.equal(patchRes.status, 200);
    const updated = (await patchRes.json()) as { name: string; status: string };
    assert.equal(updated.name, 'Updated Campaign Name');
    assert.equal(updated.status, 'ACTIVE');

    // Complete it, then verify transitioning back to DRAFT is rejected with 409
    const completeRes = await fetch(`${baseUrl}/api/campaigns/${id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ status: 'COMPLETED' }),
    });
    assert.equal(completeRes.status, 200);

    const invalidTransition = await fetch(`${baseUrl}/api/campaigns/${id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ status: 'DRAFT' }),
    });
    assert.equal(invalidTransition.status, 409);
  });

  it('returns 400 VALIDATION_ERROR for invalid payloads, queries, and UUIDs', async () => {
    const emptyName = await fetch(`${baseUrl}/api/campaigns`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: '   ' }),
    });
    assert.equal(emptyName.status, 400);
    const err1 = (await emptyName.json()) as { error: { code: string } };
    assert.equal(err1.error.code, 'VALIDATION_ERROR');

    const badId = await fetch(`${baseUrl}/api/campaigns/not-a-uuid`);
    assert.equal(badId.status, 400);

    const badPageSize = await fetch(`${baseUrl}/api/campaigns?pageSize=500`);
    assert.equal(badPageSize.status, 400);
  });

  it('returns 404 NOT_FOUND for nonexistent campaign IDs', async () => {
    const missingId = '00000000-0000-4000-8000-000000000000';
    const res1 = await fetch(`${baseUrl}/api/campaigns/${missingId}`);
    assert.equal(res1.status, 404);

    const res2 = await fetch(`${baseUrl}/api/campaigns/${missingId}/status`);
    assert.equal(res2.status, 404);

    const res3 = await fetch(`${baseUrl}/api/campaigns/${missingId}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'Nope' }),
    });
    assert.equal(res3.status, 404);
  });

  it('enforces unique company and unique email per campaign in PostgreSQL', async () => {
    const prisma = container.prismaManager.getClient();
    const campaignId = createdCampaignIds[0];

    const company = await prisma.company.create({
      data: {
        campaignId,
        normalizedKey: 'acme.com',
        normalizedName: 'acme',
        rawName: 'Acme Corp',
        domain: 'acme.com',
      },
    });

    await assert.rejects(
      () =>
        prisma.company.create({
          data: {
            campaignId,
            normalizedKey: 'acme.com',
            normalizedName: 'acme',
            rawName: 'Acme Inc',
            domain: 'acme.com',
          },
        }),
      (err: unknown) =>
        err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002',
    );

    await prisma.lead.create({
      data: {
        campaignId,
        companyId: company.id,
        email: 'Jane.Doe@acme.com',
        normalizedEmail: 'jane.doe@acme.com',
        rowNumber: 1,
      },
    });

    await assert.rejects(
      () =>
        prisma.lead.create({
          data: {
            campaignId,
            companyId: company.id,
            email: 'jane.doe@acme.com',
            normalizedEmail: 'jane.doe@acme.com',
            rowNumber: 2,
          },
        }),
      (err: unknown) =>
        err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002',
    );
  });
});
