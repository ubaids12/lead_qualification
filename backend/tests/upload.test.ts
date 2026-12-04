import assert from 'node:assert/strict';
import { Server } from 'node:http';
import { AddressInfo } from 'node:net';
import { after, before, describe, it } from 'node:test';
import { DeleteObjectCommand } from '@aws-sdk/client-s3';
import { createApp } from '../src/app';
import { AppConfig } from '../src/config/AppConfig';
import { ApiContainer, createApiContainer } from '../src/container/createApiContainer';
import { S3StoragePlugin } from '../src/plugins/storage/S3StoragePlugin';

describe('Storage Plugins & Presigned Uploads', () => {
  let container: ApiContainer;
  let server: Server;
  let baseUrl: string;
  let campaignId: string;
  const uploadedKeys: string[] = [];

  before(async () => {
    container = createApiContainer();
    await container.initialize();
    const app = createApp(container);
    server = app.listen(0);
    const { port } = server.address() as AddressInfo;
    baseUrl = `http://127.0.0.1:${port}`;

    const res = await fetch(`${baseUrl}/api/campaigns`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: 'Phase 3 Upload Test Campaign' }),
    });
    assert.equal(res.status, 201);
    const body = (await res.json()) as { id: string };
    campaignId = body.id;
  });

  after(async () => {
    // Clean up test objects from MinIO if accessible
    for (const key of uploadedKeys) {
      await (container.storagePlugin as unknown as { client?: { send: (cmd: unknown) => Promise<void> } })
        .client?.send(
          new DeleteObjectCommand({
            Bucket: container.storagePlugin.getBucketName(),
            Key: key,
          }),
        )
        .catch(() => undefined);
    }

    if (campaignId) {
      await container.prismaManager.getClient().campaign.deleteMany({
        where: { id: campaignId },
      });
    }
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await container.shutdown();
  });

  it('supports S3StoragePlugin configuration and presigned URL generation', async () => {
    const config = new AppConfig({
      ...process.env,
      STORAGE_PROVIDER: 's3',
      S3_BUCKET: 'prod-roister-bucket',
      S3_REGION: 'us-west-2',
      S3_ENDPOINT: 'https://s3.us-west-2.amazonaws.com',
      S3_ACCESS_KEY_ID: 'test-access-key',
      S3_SECRET_ACCESS_KEY: 'test-secret-key',
    });

    const s3Plugin = new S3StoragePlugin(config.s3);
    assert.equal(s3Plugin.getProviderName(), 'S3');
    assert.equal(s3Plugin.getBucketName(), 'prod-roister-bucket');

    const url = await s3Plugin.getPresignedPutUrl(
      'campaigns/test/icp.pdf',
      'application/pdf',
      300,
    );
    assert.ok(url.includes('prod-roister-bucket'));
    assert.ok(url.includes('X-Amz-Signature'));
    s3Plugin.destroy();
  });

  it('uploads an ICP PDF directly to MinIO via presigned PUT URL and verifies idempotent completion', async () => {
    const pdfBytes = Buffer.from('%PDF-1.4\n1 0 obj\n<<>>\nendobj\ntrailer\n<<>>\n%%EOF');

    const initRes = await fetch(`${baseUrl}/api/campaigns/${campaignId}/uploads/init`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        fileType: 'ICP_PDF',
        filename: 'enterprise icp.pdf',
        contentType: 'application/pdf',
        sizeBytes: pdfBytes.length,
      }),
    });
    assert.equal(initRes.status, 201);
    const init = (await initRes.json()) as {
      file: { id: string; objectKey: string; uploadStatus: string };
      isMultipart: boolean;
      uploadUrl: string;
    };
    uploadedKeys.push(init.file.objectKey);
    assert.equal(init.isMultipart, false);
    assert.equal(init.file.uploadStatus, 'PENDING');

    const putRes = await fetch(init.uploadUrl, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/pdf' },
      body: pdfBytes,
    });
    assert.equal(putRes.status, 200);

    const completeRes = await fetch(
      `${baseUrl}/api/campaigns/${campaignId}/uploads/${init.file.id}/complete`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({}),
      },
    );
    assert.equal(completeRes.status, 200);
    const completed = (await completeRes.json()) as {
      uploadStatus: string;
      sizeBytes: number;
      etag: string | null;
    };
    assert.equal(completed.uploadStatus, 'UPLOADED');
    assert.equal(completed.sizeBytes, pdfBytes.length);
    assert.ok(completed.etag);

    // Repeated completion should be idempotent
    const repeatRes = await fetch(
      `${baseUrl}/api/campaigns/${campaignId}/uploads/${init.file.id}/complete`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({}),
      },
    );
    assert.equal(repeatRes.status, 200);
    const repeated = (await repeatRes.json()) as { uploadStatus: string };
    assert.equal(repeated.uploadStatus, 'UPLOADED');
  });

  it('completes a multipart CSV upload directly to MinIO', async () => {
    const chunkSize = container.config.upload.multipartChunkSizeBytes; // 5MB
    const totalSize = chunkSize + 1024; // 2 parts
    const fullBuffer = Buffer.alloc(totalSize, 'a');

    const initRes = await fetch(`${baseUrl}/api/campaigns/${campaignId}/uploads/init`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        fileType: 'LEADS_CSV',
        filename: 'leads-large.csv',
        contentType: 'text/csv',
        sizeBytes: totalSize,
      }),
    });
    assert.equal(initRes.status, 201);
    const init = (await initRes.json()) as {
      file: { id: string; objectKey: string };
      isMultipart: boolean;
      parts: Array<{ partNumber: number; url: string }>;
    };
    uploadedKeys.push(init.file.objectKey);
    assert.equal(init.isMultipart, true);
    assert.equal(init.parts.length, 2);

    const completedParts: Array<{ partNumber: number; etag: string }> = [];
    for (const part of init.parts) {
      const start = (part.partNumber - 1) * chunkSize;
      const end = Math.min(totalSize, start + chunkSize);
      const chunk = fullBuffer.subarray(start, end);

      const partRes = await fetch(part.url, {
        method: 'PUT',
        body: chunk,
      });
      assert.equal(partRes.status, 200);
      const etag = partRes.headers.get('etag');
      assert.ok(etag, `Part ${part.partNumber} must return ETag`);
      completedParts.push({ partNumber: part.partNumber, etag: etag.replace(/"/g, '') });
    }

    const completeRes = await fetch(
      `${baseUrl}/api/campaigns/${campaignId}/uploads/${init.file.id}/complete`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ parts: completedParts }),
      },
    );
    assert.equal(completeRes.status, 200);
    const completed = (await completeRes.json()) as {
      uploadStatus: string;
      sizeBytes: number;
      isMultipart: boolean;
    };
    assert.equal(completed.uploadStatus, 'UPLOADED');
    assert.equal(completed.isMultipart, true);
    assert.equal(completed.sizeBytes, totalSize);
  });

  it('supports idempotent multipart abort and rejects completing aborted uploads', async () => {
    const initRes = await fetch(`${baseUrl}/api/campaigns/${campaignId}/uploads/init`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        fileType: 'LEADS_CSV',
        filename: 'abort-me.csv',
        contentType: 'text/csv',
        sizeBytes: container.config.upload.multipartChunkSizeBytes + 512,
      }),
    });
    assert.equal(initRes.status, 201);
    const init = (await initRes.json()) as { file: { id: string } };

    const abort1 = await fetch(
      `${baseUrl}/api/campaigns/${campaignId}/uploads/${init.file.id}/abort`,
      { method: 'POST' },
    );
    assert.equal(abort1.status, 200);
    const aborted1 = (await abort1.json()) as { uploadStatus: string };
    assert.equal(aborted1.uploadStatus, 'ABORTED');

    // Repeated abort should remain idempotent
    const abort2 = await fetch(
      `${baseUrl}/api/campaigns/${campaignId}/uploads/${init.file.id}/abort`,
      { method: 'POST' },
    );
    assert.equal(abort2.status, 200);

    // Completing an aborted upload returns 409 CONFLICT
    const completeAborted = await fetch(
      `${baseUrl}/api/campaigns/${campaignId}/uploads/${init.file.id}/complete`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ parts: [{ partNumber: 1, etag: 'abc' }] }),
      },
    );
    assert.equal(completeAborted.status, 409);
  });

  it('marks upload FAILED when object is missing in storage on completion', async () => {
    const initRes = await fetch(`${baseUrl}/api/campaigns/${campaignId}/uploads/init`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        fileType: 'ICP_PDF',
        filename: 'never-uploaded.pdf',
        contentType: 'application/pdf',
        sizeBytes: 1024,
      }),
    });
    assert.equal(initRes.status, 201);
    const init = (await initRes.json()) as { file: { id: string } };

    const completeRes = await fetch(
      `${baseUrl}/api/campaigns/${campaignId}/uploads/${init.file.id}/complete`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({}),
      },
    );
    assert.equal(completeRes.status, 400);

    const listRes = await fetch(`${baseUrl}/api/campaigns/${campaignId}/uploads`);
    const listBody = (await listRes.json()) as {
      items: Array<{ id: string; uploadStatus: string }>;
    };
    const failedRecord = listBody.items.find((f) => f.id === init.file.id);
    assert.equal(failedRecord?.uploadStatus, 'FAILED');
  });

  it('rejects invalid file types and oversized files', async () => {
    const badExt = await fetch(`${baseUrl}/api/campaigns/${campaignId}/uploads/init`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        fileType: 'LEADS_CSV',
        filename: 'leads.txt',
        contentType: 'text/csv',
        sizeBytes: 100,
      }),
    });
    assert.equal(badExt.status, 400);

    const badMime = await fetch(`${baseUrl}/api/campaigns/${campaignId}/uploads/init`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        fileType: 'ICP_PDF',
        filename: 'icp.pdf',
        contentType: 'application/json',
        sizeBytes: 100,
      }),
    });
    assert.equal(badMime.status, 400);

    const tooBigCsv = await fetch(`${baseUrl}/api/campaigns/${campaignId}/uploads/init`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        fileType: 'LEADS_CSV',
        filename: 'huge.csv',
        contentType: 'text/csv',
        sizeBytes: container.config.upload.maxCsvSizeBytes + 1,
      }),
    });
    assert.equal(tooBigCsv.status, 400);
  });
});
