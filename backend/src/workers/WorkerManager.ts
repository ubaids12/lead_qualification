import { QueueManager } from '../shared/queue/QueueManager';
import { CompanyQualificationWorker } from './CompanyQualificationWorker';
import { ExportWorker } from './ExportWorker';
import { ICPExtractionWorker } from './ICPExtractionWorker';
import { LeadIngestionWorker } from './LeadIngestionWorker';
import { PostFitCheckWorker } from './PostFitCheckWorker';
import { TitleQualificationWorker } from './TitleQualificationWorker';

export class WorkerManager {
  constructor(
    private readonly queueManager: QueueManager,
    private readonly leadIngestionWorker: LeadIngestionWorker,
    private readonly icpExtractionWorker: ICPExtractionWorker,
    private readonly companyQualificationWorker: CompanyQualificationWorker,
    private readonly titleQualificationWorker: TitleQualificationWorker,
    private readonly postFitCheckWorker: PostFitCheckWorker,
    private readonly exportWorker: ExportWorker,
  ) {}

  public async registerAll(): Promise<void> {
    const boss = this.queueManager.getBoss();
    await this.leadIngestionWorker.register(boss);
    await this.icpExtractionWorker.register(boss);
    await this.companyQualificationWorker.register(boss);
    await this.titleQualificationWorker.register(boss);
    await this.postFitCheckWorker.register(boss);
    await this.exportWorker.register(boss);
  }
}
