/**
 * Standalone ~100MB CSV streaming & normalization benchmark.
 * Run with: npx tsx tests/benchmark-100mb.ts
 */
import { Readable } from 'node:stream';
import { LeadNormalizer } from '../src/modules/ingestion/LeadNormalizer';
import { FastCSVParserPlugin } from '../src/plugins/csv/FastCSVParserPlugin';

async function runBenchmark(): Promise<void> {
  const TARGET_BYTES = 100 * 1024 * 1024; // 100 MB
  const header = 'Email,First Name,Last Name,Company,Domain,Industry,Job Title\n';
  const sampleRow =
    'lead{idx}@acme-enterprise-{idx}.com,Alice,Johnson,Acme Enterprise Corp,acme-enterprise-{idx}.com,B2B SaaS,VP of Revenue Operations\n';

  let bytesEmitted = 0;
  let rowIndex = 0;
  let headerSent = false;

  const syntheticCsvStream = new Readable({
    read() {
      if (!headerSent) {
        headerSent = true;
        bytesEmitted += Buffer.byteLength(header);
        this.push(header);
        return;
      }

      if (bytesEmitted >= TARGET_BYTES) {
        this.push(null);
        return;
      }

      const chunkRows: string[] = [];
      for (let i = 0; i < 500 && bytesEmitted < TARGET_BYTES; i++) {
        rowIndex += 1;
        const line = sampleRow.replaceAll('{idx}', String(rowIndex));
        bytesEmitted += Buffer.byteLength(line);
        chunkRows.push(line);
      }
      this.push(chunkRows.join(''));
    },
  });

  const parser = new FastCSVParserPlugin();
  const normalizer = new LeadNormalizer();

  const startMs = Date.now();
  let parsedRows = 0;
  let validRows = 0;
  let peakHeapBytes = process.memoryUsage().heapUsed;
  let peakRssBytes = process.memoryUsage().rss;

  for await (const row of parser.parseStream(syntheticCsvStream)) {
    parsedRows += 1;
    if (!row.isMalformed) {
      const normalized = normalizer.normalizeRow(row.rowNumber, row.data);
      if (normalized.ok) {
        validRows += 1;
      }
    }
    if (parsedRows % 50_000 === 0) {
      const mem = process.memoryUsage();
      peakHeapBytes = Math.max(peakHeapBytes, mem.heapUsed);
      peakRssBytes = Math.max(peakRssBytes, mem.rss);
    }
  }

  const elapsedSec = (Date.now() - startMs) / 1000;
  const totalMb = bytesEmitted / (1024 * 1024);

  console.log('=== 100MB CSV Streaming Benchmark ===');
  console.log(`Input size:       ${totalMb.toFixed(2)} MB`);
  console.log(`Parsed rows:      ${parsedRows.toLocaleString()} (valid: ${validRows.toLocaleString()})`);
  console.log(`Elapsed time:     ${elapsedSec.toFixed(2)}s`);
  console.log(`Throughput:       ${(totalMb / elapsedSec).toFixed(2)} MB/s (${Math.round(parsedRows / elapsedSec).toLocaleString()} rows/s)`);
  console.log(`Peak Heap Used:   ${(peakHeapBytes / (1024 * 1024)).toFixed(2)} MB`);
  console.log(`Peak RSS Memory:  ${(peakRssBytes / (1024 * 1024)).toFixed(2)} MB`);
}

runBenchmark().catch((err) => {
  console.error('Benchmark failed:', err);
  process.exit(1);
});
