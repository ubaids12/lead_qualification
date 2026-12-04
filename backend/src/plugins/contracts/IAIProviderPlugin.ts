import { z, ZodType } from 'zod';

export interface IAIProviderPlugin {
  getProviderName(): string;
  generateStructuredJSON<T>(
    systemPrompt: string,
    userPrompt: string,
    schema: ZodType<T, z.ZodTypeDef, unknown>,
  ): Promise<T>;
}

export class AIResponseValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'AIResponseValidationError';
  }
}

export interface AIUsageSummary {
  finishReason?: string | null;
  promptTokens?: number | null;
  completionTokens?: number | null;
  totalTokens?: number | null;
}

export function logAIUsage(provider: string, model: string, usage: AIUsageSummary): void {
  console.log(
    `[AI:${provider}] model=${model} finishReason=${usage.finishReason ?? 'unknown'} tokens=prompt:${usage.promptTokens ?? 'n/a'},completion:${usage.completionTokens ?? 'n/a'},total:${usage.totalTokens ?? 'n/a'}`,
  );
}

export function parseAndValidateAIResponse<T>(
  rawText: string,
  schema: ZodType<T, z.ZodTypeDef, unknown>,
): T {
  let parsedJson: unknown;
  try {
    parsedJson = JSON.parse(rawText);
  } catch (error) {
    const firstBrace = rawText.indexOf('{');
    const lastBrace = rawText.lastIndexOf('}');
    if (firstBrace !== -1 && lastBrace > firstBrace) {
      try {
        parsedJson = JSON.parse(rawText.slice(firstBrace, lastBrace + 1));
      } catch {
        throw new AIResponseValidationError(
          `AI provider returned invalid JSON: ${(error as Error).message}`,
        );
      }
    } else {
      throw new AIResponseValidationError(
        `AI provider returned invalid JSON: ${(error as Error).message}`,
      );
    }
  }

  const validated = schema.safeParse(parsedJson);
  if (!validated.success) {
    const issues = validated.error.issues
      .map((i) => `${i.path.join('.')}: ${i.message}`)
      .join('; ');
    throw new AIResponseValidationError(`AI JSON failed schema validation: ${issues}`);
  }

  return validated.data;
}

function isRetryableAIError(error: unknown): boolean {
  if (!error || typeof error !== 'object') {
    return false;
  }
  if (error instanceof AIResponseValidationError) {
    return false;
  }
  const err = error as { status?: number; statusCode?: number; code?: string; message?: string };
  const status = err.status ?? err.statusCode;
  if (status === 429 || (status !== undefined && status >= 500 && status < 600)) {
    return true;
  }
  const msg = (err.message ?? '').toLowerCase();
  return (
    msg.includes('rate limit') ||
    msg.includes('429') ||
    msg.includes('timeout') ||
    msg.includes('econnreset') ||
    msg.includes('temporarily unavailable')
  );
}

export async function withAIRetry<T>(
  operation: () => Promise<T>,
  providerName: string,
  maxRetries = 3,
  baseDelayMs = 500,
): Promise<T> {
  let attempt = 0;
  while (true) {
    try {
      return await operation();
    } catch (error) {
      if (attempt >= maxRetries || !isRetryableAIError(error)) {
        throw error;
      }
      attempt += 1;
      const jitter = Math.floor(Math.random() * 200);
      const delayMs = baseDelayMs * Math.pow(2, attempt - 1) + jitter;
      console.warn(
        `[AI:${providerName}] Transient error, retrying attempt ${attempt}/${maxRetries} in ${delayMs}ms: ${(error as Error).message}`,
      );
      await new Promise((resolve) => setTimeout(resolve, delayMs));
    }
  }
}
