import PgBoss from 'pg-boss';
import { PostFitCheckService } from '../modules/qualification/PostFitCheck.Service';
import { CampaignStageJobPayload, QUEUE_NAMES } from './queues';

export class PostFitCheckWorker {
  constructor(
    private readonly postFitCheckService: PostFitCheckService,
    private readonly concurrency: number,
  ) { }

  public async register(boss: PgBoss): Promise<void> {
    await boss.createQueue(QUEUE_NAMES.POST_FIT_CHECKS, {
      name: QUEUE_NAMES.POST_FIT_CHECKS,
      retryLimit: 3,
      retryBackoff: true,
      expireInSeconds: 900,
    });

    for (let i = 0; i < this.concurrency; i++) {
      await boss.work<CampaignStageJobPayload>(
        QUEUE_NAMES.POST_FIT_CHECKS,
        { batchSize: 1 },
        async (jobs) => {
          for (const job of jobs) {
            await this.postFitCheckService.runPostChecks(job.data.campaignId);
          }
        },
      );
    }
  }
}
