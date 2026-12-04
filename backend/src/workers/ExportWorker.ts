import PgBoss from 'pg-boss';
import { ExportService } from '../modules/export/ExportService';
import { CsvExportJobPayload, QUEUE_NAMES } from './queues';

export class ExportWorker {
  constructor(private readonly exportService: ExportService) {}

  public async register(boss: PgBoss): Promise<void> {
    await boss.createQueue(QUEUE_NAMES.CSV_EXPORT, {
      name: QUEUE_NAMES.CSV_EXPORT,
      retryLimit: 3,
      retryBackoff: true,
      expireInSeconds: 1800,
    });

    await boss.createQueue(QUEUE_NAMES.EXPORT_CLEANUP, {
      name: QUEUE_NAMES.EXPORT_CLEANUP,
      retryLimit: 1,
      expireInSeconds: 300,
    });

    await boss.work<CsvExportJobPayload>(
      QUEUE_NAMES.CSV_EXPORT,
      { batchSize: 1 },
      async (jobs) => {
        for (const job of jobs) {
          const { campaignId, exportId } = job.data;
          await this.exportService.processExport(campaignId, exportId);
        }
      },
    );

    await boss.schedule(QUEUE_NAMES.EXPORT_CLEANUP, '0 * * * *', {});
    await boss.work(QUEUE_NAMES.EXPORT_CLEANUP, { batchSize: 1 }, async () => {
      const cleaned = await this.exportService.cleanupExpiredExports();
      if (cleaned > 0) {
        console.log(`[ExportWorker] Cleaned up ${cleaned} expired export object(s).`);
      }
    });
  }
}
