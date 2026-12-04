import PgBoss from 'pg-boss';
import { IngestionService } from '../modules/ingestion/Ingestion.Service';
import { LeadIngestionJobPayload, QUEUE_NAMES } from './queues';

export class LeadIngestionWorker {
  constructor(
    private readonly ingestionService: IngestionService,
    private readonly concurrency: number,
  ) { }

  public async register(boss: PgBoss): Promise<void> {
    await boss.createQueue(QUEUE_NAMES.LEAD_INGESTION, {
      name: QUEUE_NAMES.LEAD_INGESTION,
      retryLimit: 3,
      retryBackoff: true,
      expireInSeconds: 1800,
    });

    for (let i = 0; i < this.concurrency; i++) {
      await boss.work<LeadIngestionJobPayload>(
        QUEUE_NAMES.LEAD_INGESTION,
        { batchSize: 1 },
        async (jobs) => {
          for (const job of jobs) {
            const { campaignId, objectKey } = job.data;
            await this.ingestionService.ingestCampaignCSV(campaignId, objectKey);
          }
        },
      );
    }
  }
}
