import assert from 'node:assert/strict';
import { Readable } from 'node:stream';
import { after, before, describe, it } from 'node:test';
import { BatchStatus, ProcessingStage } from '@prisma/client';
import { createWorkerContainer, WorkerContainer } from '../src/container/createWorkerContainer';
import { IngestionService } from '../src/modules/ingestion/Ingestion.Service';
import { LeadNormalizer } from '../src/modules/ingestion/LeadNormalizer';
import { ParameterizedBatchWriter } from '../src/modules/ingestion/ParameterizedBatchWriter';
import { IStoragePlugin } from '../src/plugins/contracts/IStoragePlugin';
import { FastCSVParserPlugin } from '../src/plugins/csv/FastCSVParserPlugin';

describe('CSV Streaming, Normalization & Lead Ingestion', () => {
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

  it('normalizes emails, titles, and companies accurately', () => {
    const normalizer = new LeadNormalizer();

    const blank = normalizer.normalizeRow(1, { email: '  ', company: 'Acme' });
    assert.equal(blank.ok, false);
    if (!blank.ok) assert.equal(blank.errorType, 'BLANK_EMAIL');

    const invalid = normalizer.normalizeRow(2, { email: 'not-an-email', company: 'Acme' });
    assert.equal(invalid.ok, false);
    if (!invalid.ok) assert.equal(invalid.errorType, 'INVALID_EMAIL');

    const valid = normalizer.normalizeRow(3, {
      Email: '  Alice.Smith@Acme.COM ',
      'First Name': 'Alice',
      'Job Title': '  VP   of   Engineering ',
      Company: 'Acme, Inc.',
    });
    assert.equal(valid.ok, true);
    if (valid.ok) {
      assert.equal(valid.lead.normalizedEmail, 'alice.smith@acme.com');
      assert.equal(valid.lead.normalizedTitle, 'vp of engineering');
      assert.equal(valid.lead.company?.normalizedKey, 'domain:acme.com');
      assert.equal(valid.lead.company?.normalizedName, 'acme');
    }

    // Free email domain falls back to normalized company name
    const freeEmail = normalizer.normalizeRow(4, {
      email: 'bob@gmail.com',
      company: 'Beta Labs LLC',
    });
    assert.equal(freeEmail.ok, true);
    if (freeEmail.ok) {
      assert.equal(freeEmail.lead.company?.normalizedKey, 'name:beta labs');
    }
  });

  it('ingests CSV in bounded batches, isolates bad rows, deduplicates companies, and supports crash recovery', async () => {
    const prisma = container.prismaManager.getClient();
    const campaign = await container.campaignRepository.create({
      name: 'Phase 4 Ingestion Test',
    });
    createdCampaignIds.push(campaign.id);

    const csvContent = [
      'email,first_name,last_name,job_title,company,domain',
      'alice@acme.com,Alice,Smith,CTO,Acme Inc,https://www.acme.com',
      'bob@acme.com,Bob,Jones,VP Sales,Acme Corp,acme.com',
      ',No,Email,Engineer,NoEmail Co,noemail.com',
      'bad-email,Bad,Email,Engineer,BadEmail Co,bademail.com',
      'alice@acme.com,Alice,Dup,CTO,Acme Inc,acme.com',
      'malformed,only,three',
      'carol@globex.io,Carol,Lee,Head of Growth,Globex,globex.io',
    ].join('\n');

    const mockStorage = {
      getObjectStream: async () => Readable.from([csvContent]),
    } as unknown as IStoragePlugin;

    const batchWriter = new ParameterizedBatchWriter(prisma);
    const service = new IngestionService(
      prisma,
      mockStorage,
      new FastCSVParserPlugin(),
      new LeadNormalizer(),
      batchWriter,
      2, // Small batch size to exercise multi-batch checkpointing
    );

    const summary = await service.ingestCampaignCSV(campaign.id, 'mock-key.csv');
    assert.equal(summary.skipped, false);
    assert.equal(summary.processedCount, 7);
    assert.equal(summary.importedCount, 3); // alice, bob, carol
    assert.equal(summary.duplicateCount, 1); // duplicate alice@acme.com
    assert.equal(summary.rejectedCount, 2); // blank + bad-email
    assert.equal(summary.malformedCount, 1); // malformed 3-col row

    const companies = await prisma.company.findMany({ where: { campaignId: campaign.id } });
    assert.equal(companies.length, 2); // acme.com & globex.io

    const errors = await prisma.ingestionError.findMany({ where: { campaignId: campaign.id } });
    assert.equal(errors.length, 3); // blank email, invalid email, malformed CSV (cross-batch dup counted in duplicateCount)

    // Re-running completed ingestion should be idempotent and skip
    const rerun = await service.ingestCampaignCSV(campaign.id, 'mock-key.csv');
    assert.equal(rerun.skipped, true);
    assert.equal(rerun.importedCount, 3);

    // Simulate crash recovery: reset batch to RUNNING at cursorId='2' and re-run
    await prisma.processingBatch.update({
      where: {
        campaignId_stage: { campaignId: campaign.id, stage: ProcessingStage.INGESTING },
      },
      data: {
        batchStatus: BatchStatus.RUNNING,
        cursorId: '2',
      },
    });

    const recovered = await service.ingestCampaignCSV(campaign.id, 'mock-key.csv');
    assert.equal(recovered.skipped, false);
    const totalLeadsInDb = await prisma.lead.count({ where: { campaignId: campaign.id } });
    assert.equal(totalLeadsInDb, 3); // Zero duplicate leads created on recovery
  });

  it('streams ~100MB CSV with bounded memory usage', async () => {
    const parser = new FastCSVParserPlugin();
    const normalizer = new LeadNormalizer();

    const targetBytes = 100 * 1024 * 1024; // 100MB
    const sampleRow =
      'lead_ROWNUM@example-company.com,FirstName,LastName,Senior Vice President of Operations,Example Enterprise Corporation,example-company.com\n';
    let bytesEmitted = 0;
    let rowIdx = 0;
    let headerSent = false;

    const hugeStream = new Readable({
      read() {
        if (!headerSent) {
          headerSent = true;
          this.push('email,first_name,last_name,job_title,company,domain\n');
        }
        let chunk = '';
        while (chunk.length < 64 * 1024 && bytesEmitted < targetBytes) {
          rowIdx += 1;
          const line = sampleRow.replace('ROWNUM', String(rowIdx));
          chunk += line;
          bytesEmitted += Buffer.byteLength(line);
        }
        if (chunk.length > 0) {
          this.push(chunk);
        } else {
          this.push(null);
        }
      },
    });

    const startHeap = process.memoryUsage().heapUsed;
    let parsedCount = 0;
    let peakHeapDelta = 0;

    for await (const row of parser.parseStream(hugeStream)) {
      if (!row.isMalformed) {
        normalizer.normalizeRow(row.rowNumber, row.data);
      }
      parsedCount += 1;
      if (parsedCount % 50_000 === 0) {
        const delta = process.memoryUsage().heapUsed - startHeap;
        if (delta > peakHeapDelta) {
          peakHeapDelta = delta;
        }
      }
    }

    assert.ok(bytesEmitted >= targetBytes);
    assert.ok(parsedCount > 500_000);
    // Streaming should keep heap growth well below 100MB for a 100MB CSV
    assert.ok(
      peakHeapDelta < 100 * 1024 * 1024,
      `Expected heap delta < 100MB, got ${(peakHeapDelta / 1024 / 1024).toFixed(1)}MB`,
    );
  });
});
