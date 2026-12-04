import { Readable } from 'node:stream';
import { ICPProcessingStatus } from '@prisma/client';
import { IAIProviderPlugin } from '../../plugins/contracts/IAIProviderPlugin';
import { IPDFProcessorPlugin } from '../../plugins/contracts/IPDFProcessorPlugin';
import { IStoragePlugin } from '../../plugins/contracts/IStoragePlugin';
import { PromptService } from '../prompt/Prompt.Service';
import { ICPRepository } from './ICPRepository';
import { StructuredICPData, structuredICPSchema } from './ICPSchema';

const ICP_SYSTEM_PROMPT = `You are an expert B2B revenue operations analyst.
Extract a structured Ideal Customer Profile (ICP) from the provided document text.
Return ONLY valid JSON matching these fields:
- summary: concise 1-3 sentence overview of the ideal customer
- targetIndustries: array of target industry strings
- companySizes: array of company size / employee / revenue ranges
- geographies: array of target regions or countries
- targetTitles: array of target buyer / decision-maker job titles
- excludedCriteria: array of disqualifying traits or exclusions
- keySignals: array of buying signals or qualifying attributes`;

export interface ICPExtractionResult {
  campaignId: string;
  skipped: boolean;
  structuredData: StructuredICPData | null;
}

export class ICPService {
  constructor(
    private readonly icpRepository: ICPRepository,
    private readonly storagePlugin: IStoragePlugin,
    private readonly pdfProcessorPlugin: IPDFProcessorPlugin,
    private readonly aiProviderPlugin: IAIProviderPlugin,
    private readonly promptService?: PromptService,
    private readonly resolveAIProvider?: (campaignId: string) => Promise<IAIProviderPlugin>,
  ) {}

  public async extractICP(campaignId: string, objectKey: string): Promise<ICPExtractionResult> {
    const existing = await this.icpRepository.findByCampaignId(campaignId);
    if (existing?.status === ICPProcessingStatus.COMPLETED) {
      return {
        campaignId,
        skipped: true,
        structuredData: (existing.structuredData as StructuredICPData | null) ?? null,
      };
    }

    await this.icpRepository.markProcessing(campaignId);

    try {
      const stream = await this.storagePlugin.getObjectStream(objectKey);
      const buffer = await this.streamToBuffer(stream);
      const extractedText = await this.pdfProcessorPlugin.extractText(buffer);

      const aiProvider = this.resolveAIProvider
        ? await this.resolveAIProvider(campaignId)
        : this.aiProviderPlugin;
      const userPrompt = `Extract the structured Ideal Customer Profile from this document:\n\n${extractedText.slice(0, 30_000)}`;
      const structuredData = await aiProvider.generateStructuredJSON(
        ICP_SYSTEM_PROMPT,
        userPrompt,
        structuredICPSchema,
      );

      await this.icpRepository.markCompleted(campaignId, extractedText, structuredData);

      if (this.promptService) {
        await this.promptService.generateFromStructuredICP(campaignId, structuredData);
      }

      return {
        campaignId,
        skipped: false,
        structuredData,
      };
    } catch (error) {
      await this.icpRepository.markFailed(campaignId, (error as Error).message);
      throw error;
    }
  }

  private async streamToBuffer(stream: Readable): Promise<Buffer> {
    const chunks: Buffer[] = [];
    for await (const chunk of stream) {
      chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk as Uint8Array));
    }
    return Buffer.concat(chunks);
  }
}
