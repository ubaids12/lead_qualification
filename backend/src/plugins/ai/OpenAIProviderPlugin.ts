import OpenAI from 'openai';
import { z, ZodType } from 'zod';
import {
  IAIProviderPlugin,
  logAIUsage,
  parseAndValidateAIResponse,
  withAIRetry,
} from '../contracts/IAIProviderPlugin';

export class OpenAIProviderPlugin implements IAIProviderPlugin {
  private readonly client: OpenAI | null;
  private readonly maxRetries: number;
  private readonly maxOutputTokens: number;

  constructor(
    private readonly apiKey: string | undefined,
    private readonly model: string,
    options?: { maxRetries?: number; maxOutputTokens?: number },
  ) {
    this.client = apiKey ? new OpenAI({ apiKey }) : null;
    this.maxRetries = options?.maxRetries ?? 3;
    this.maxOutputTokens = options?.maxOutputTokens ?? 4096;
  }

  public getProviderName(): string {
    return 'openai';
  }

  public async generateStructuredJSON<T>(
    systemPrompt: string,
    userPrompt: string,
    schema: ZodType<T, z.ZodTypeDef, unknown>,
  ): Promise<T> {
    if (!this.client || !this.apiKey) {
      throw new Error('OPENAI_API_KEY is not configured');
    }

    const client = this.client;
    const response = await withAIRetry(
      () =>
        client.chat.completions.create({
          model: this.model,
          temperature: 0.1,
          max_tokens: this.maxOutputTokens,
          response_format: { type: 'json_object' },
          messages: [
            { role: 'system', content: systemPrompt },
            { role: 'user', content: userPrompt },
          ],
        }),
      this.getProviderName(),
      this.maxRetries,
    );

    const content = response.choices[0]?.message?.content;
    logAIUsage(this.getProviderName(), this.model, {
      finishReason: response.choices[0]?.finish_reason,
      promptTokens: response.usage?.prompt_tokens,
      completionTokens: response.usage?.completion_tokens,
      totalTokens: response.usage?.total_tokens,
    });
    if (!content) {
      throw new Error('OpenAI returned an empty response');
    }

    return parseAndValidateAIResponse(content, schema);
  }
}
