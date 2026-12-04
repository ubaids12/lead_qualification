import PgBoss from 'pg-boss';
import { CompanyQualificationService } from '../modules/qualification/CompanyQualificationService';
import { CampaignStageJobPayload, QUEUE_NAMES } from './queues';

export class CompanyQualificationWorker {
  constructor(
    private readonly companyQualificationService: CompanyQualificationService,
    private readonly concurrency: number,
  ) { }

  public async register(boss: PgBoss): Promise<void> {
    await boss.createQueue(QUEUE_NAMES.COMPANY_QUALIFICATION, {
      name: QUEUE_NAMES.COMPANY_QUALIFICATION,
      retryLimit: 3,
      retryBackoff: true,
      expireInSeconds: 1800,
    });

    for (let i = 0; i < this.concurrency; i++) {
      await boss.work<CampaignStageJobPayload>(
        QUEUE_NAMES.COMPANY_QUALIFICATION,
        { batchSize: 1 },
        async (jobs) => {
          for (const job of jobs) {
            await this.companyQualificationService.qualifyCompanies(job.data.campaignId);
          }
        },
      );
    }
  }
}
