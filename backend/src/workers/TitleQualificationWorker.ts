import PgBoss from 'pg-boss';
import { TitleQualificationService } from '../modules/qualification/TitleQualification.Service';
import { CampaignStageJobPayload, QUEUE_NAMES } from './queues';

export class TitleQualificationWorker {
  constructor(
    private readonly titleQualificationService: TitleQualificationService,
    private readonly concurrency: number,
  ) { }

  public async register(boss: PgBoss): Promise<void> {
    await boss.createQueue(QUEUE_NAMES.TITLE_QUALIFICATION, {
      name: QUEUE_NAMES.TITLE_QUALIFICATION,
      retryLimit: 3,
      retryBackoff: true,
      expireInSeconds: 900,
    });

    for (let i = 0; i < this.concurrency; i++) {
      await boss.work<CampaignStageJobPayload>(
        QUEUE_NAMES.TITLE_QUALIFICATION,
        { batchSize: 1 },
        async (jobs) => {
          for (const job of jobs) {
            await this.titleQualificationService.qualifyTitles(job.data.campaignId);
          }
        },
      );
    }
  }
}
