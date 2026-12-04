import PgBoss from 'pg-boss';
import { ICPService } from '../modules/icp/ICP.Service';
import { ICPExtractionJobPayload, QUEUE_NAMES } from './queues';

export class ICPExtractionWorker {
  constructor(
    private readonly icpService: ICPService,
    private readonly concurrency: number,
  ) { }

  public async register(boss: PgBoss): Promise<void> {
    await boss.createQueue(QUEUE_NAMES.ICP_EXTRACTION, {
      name: QUEUE_NAMES.ICP_EXTRACTION,
      retryLimit: 3,
      retryBackoff: true,
      expireInSeconds: 300,
    });

    for (let i = 0; i < this.concurrency; i++) {
      await boss.work<ICPExtractionJobPayload>(
        QUEUE_NAMES.ICP_EXTRACTION,
        { batchSize: 1 },
        async (jobs) => {
          for (const job of jobs) {
            const { campaignId, objectKey } = job.data;
            await this.icpService.extractICP(campaignId, objectKey);
          }
        },
      );
    }
  }
}
