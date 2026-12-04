import OpenAI from 'openai';
import { z, ZodType } from 'zod';
import {
  IAIProviderPlugin,
  logAIUsage,
  parseAndValidateAIResponse,
  withAIRetry,
} from '../contracts/IAIProviderPlugin';
import type { AIProviderOptions } from './GroqProviderPlugin';

const NVIDIA_BASE_URL = 'https://integrate.api.nvidia.com/v1';

export interface NvidiaProviderOptions extends AIProviderOptions {
  enableThinking?: boolean;
}

type NvidiaChatCompletionParams = OpenAI.Chat.Completions.ChatCompletionCreateParamsNonStreaming & {
  chat_template_kwargs?: {
    enable_thinking: boolean;
  };
};

export class NvidiaProviderPlugin implements IAIProviderPlugin {
  private readonly client: OpenAI | null;
  private readonly maxRetries: number;
  private readonly maxOutputTokens: number;
  private readonly enableThinking: boolean;

  constructor(
    private readonly apiKey: string | undefined,
    private readonly model: string,
    options?: NvidiaProviderOptions,
  ) {
    this.client = apiKey ? new OpenAI({ apiKey, baseURL: NVIDIA_BASE_URL }) : null;
    this.maxRetries = options?.maxRetries ?? 3;
    this.maxOutputTokens = options?.maxOutputTokens ?? 4096;
    this.enableThinking = options?.enableThinking ?? false;
  }

  public getProviderName(): string {
    return 'nvidia';
  }

  public async generateStructuredJSON<T>(
    systemPrompt: string,
    userPrompt: string,
    schema: ZodType<T, z.ZodTypeDef, unknown>,
  ): Promise<T> {
    if (!this.client || !this.apiKey) {
      throw new Error('NVIDIA_API_KEY is not configured');
    }

    const client = this.client;
    const chatTemplateKwargs = { enable_thinking: this.enableThinking };
    let content: string | null | undefined;

    const createCompletion = (
      params: NvidiaChatCompletionParams,
    ): Promise<OpenAI.Chat.Completions.ChatCompletion> =>
      client.chat.completions.create(
        params as OpenAI.Chat.Completions.ChatCompletionCreateParamsNonStreaming,
      );

    try {
      const response = await withAIRetry(
        () =>
          createCompletion({
            model: this.model,
            temperature: 0.1,
            max_tokens: this.maxOutputTokens,
            response_format: { type: 'json_object' },
            chat_template_kwargs: chatTemplateKwargs,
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
      const msg = error instanceof Error ? error.message.toLowerCase() : '';
      if (!msg.includes('json') && !msg.includes('response_format')) {
        throw error;
      }

      console.warn('[AI:nvidia] json_object mode rejected, retrying with raw JSON prompt...');
      const fallbackResponse = await withAIRetry(
        () =>
          createCompletion({
            model: this.model,
            temperature: 0.1,
            max_tokens: this.maxOutputTokens,
            chat_template_kwargs: chatTemplateKwargs,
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
      content =
        firstBrace !== -1 && lastBrace > firstBrace
          ? raw.slice(firstBrace, lastBrace + 1)
          : raw;
    }

    if (!content) {
      throw new Error('NVIDIA NIM returned an empty response');
    }

    return parseAndValidateAIResponse(content, schema);
  }
}
