import OpenAI from 'openai';
import { z, ZodType } from 'zod';
import {
  IAIProviderPlugin,
  logAIUsage,
  parseAndValidateAIResponse,
  withAIRetry,
} from '../contracts/IAIProviderPlugin';

const GROQ_BASE_URL = 'https://api.groq.com/openai/v1';

export interface AIProviderOptions {
  maxRetries?: number;
  maxOutputTokens?: number;
}

export class GroqProviderPlugin implements IAIProviderPlugin {
  private readonly client: OpenAI | null;
  private readonly maxRetries: number;
  private readonly maxOutputTokens: number;

  constructor(
    private readonly apiKey: string | undefined,
    private readonly model: string,
    options?: AIProviderOptions,
  ) {
    this.client = apiKey ? new OpenAI({ apiKey, baseURL: GROQ_BASE_URL }) : null;
    this.maxRetries = options?.maxRetries ?? 3;
    this.maxOutputTokens = options?.maxOutputTokens ?? 2048;
  }

  public getProviderName(): string {
    return 'groq';
  }

  public async generateStructuredJSON<T>(
    systemPrompt: string,
    userPrompt: string,
    schema: ZodType<T, z.ZodTypeDef, unknown>,
  ): Promise<T> {
    if (!this.client || !this.apiKey) {
      throw new Error('GROQ_API_KEY is not configured');
    }

    const client = this.client;
    let content: string | null | undefined;

    try {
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
      content = response.choices[0]?.message?.content;
      logAIUsage(this.getProviderName(), this.model, {
        finishReason: response.choices[0]?.finish_reason,
        promptTokens: response.usage?.prompt_tokens,
        completionTokens: response.usage?.completion_tokens,
        totalTokens: response.usage?.total_tokens,
      });
    } catch (error) {
      const msg = error instanceof Error ? error.message : '';
      if (!msg.includes('Failed to validate JSON')) {
        throw error;
      }

      console.warn('[AI:groq] json_object validation failed, retrying without response_format...');
      const fallbackResponse = await withAIRetry(
        () =>
          client.chat.completions.create({
            model: this.model,
            temperature: 0.1,
            max_tokens: this.maxOutputTokens,
            messages: [
              {
                role: 'system',
                content: `${systemPrompt}\n\nIMPORTANT: Output ONLY a raw JSON object with no markdown fences or extra text.`,
              },
              { role: 'user', content: userPrompt },
            ],
          }),
        this.getProviderName(),
        this.maxRetries,
      );
      const raw = fallbackResponse.choices[0]?.message?.content ?? '';
      logAIUsage(this.getProviderName(), this.model, {
        finishReason: fallbackResponse.choices[0]?.finish_reason,
        promptTokens: fallbackResponse.usage?.prompt_tokens,
        completionTokens: fallbackResponse.usage?.completion_tokens,
        totalTokens: fallbackResponse.usage?.total_tokens,
      });
      const firstBrace = raw.indexOf('{');
      const lastBrace = raw.lastIndexOf('}');
      content = firstBrace !== -1 && lastBrace > firstBrace ? raw.slice(firstBrace, lastBrace + 1) : raw;
    }

    if (!content) {
      throw new Error('Groq returned an empty response');
    }

    return parseAndValidateAIResponse(content, schema);
  }
}
