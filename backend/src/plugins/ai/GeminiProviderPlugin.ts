import type { GoogleGenAI } from '@google/genai' with { 'resolution-mode': 'import' };
import { z, ZodType } from 'zod';
import {
  IAIProviderPlugin,
  logAIUsage,
  parseAndValidateAIResponse,
  withAIRetry,
} from '../contracts/IAIProviderPlugin';

export class GeminiProviderPlugin implements IAIProviderPlugin {
  private readonly client: Promise<GoogleGenAI> | null;
  private readonly maxRetries: number;
  private readonly maxOutputTokens: number;

  constructor(
    private readonly apiKey: string | undefined,
    private readonly model: string,
    options?: { maxRetries?: number; maxOutputTokens?: number },
  ) {
    this.client = apiKey
      ? import('@google/genai').then(({ GoogleGenAI }) => new GoogleGenAI({ apiKey }))
      : null;
    this.maxRetries = options?.maxRetries ?? 3;
    this.maxOutputTokens = options?.maxOutputTokens ?? 4096;
  }

  public getProviderName(): string {
    return 'gemini';
  }

  public async generateStructuredJSON<T>(
    systemPrompt: string,
    userPrompt: string,
    schema: ZodType<T, z.ZodTypeDef, unknown>,
  ): Promise<T> {
    if (!this.client || !this.apiKey) {
      throw new Error('GEMINI_API_KEY is not configured');
    }

    const client = await this.client;
    const response = await withAIRetry(
      () =>
        client.models.generateContent({
          model: this.model,
          contents: userPrompt,
          config: {
            systemInstruction: systemPrompt,
            temperature: 0.1,
            maxOutputTokens: this.maxOutputTokens,
            responseMimeType: 'application/json',
          },
        }),
      this.getProviderName(),
      this.maxRetries,
    );

    const text = response.text;
    logAIUsage(this.getProviderName(), this.model, {
      finishReason: response.candidates?.[0]?.finishReason,
      promptTokens: response.usageMetadata?.promptTokenCount,
      completionTokens: response.usageMetadata?.candidatesTokenCount,
      totalTokens: response.usageMetadata?.totalTokenCount,
    });
    if (!text) {
      throw new Error('Gemini returned an empty response');
    }

    return parseAndValidateAIResponse(text, schema);
  }
}
