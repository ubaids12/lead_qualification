import { z, ZodType } from 'zod';
import { IAIProviderPlugin } from '../contracts/IAIProviderPlugin';

export interface AITarget {
  id: string;
  provider: 'openai' | 'gemini' | 'groq' | 'cloudflare' | 'nvidia';
  model: string;
  plugin: IAIProviderPlugin;
  maxRequestsPerSecond?: number;
  maxRequestsPerMinute?: number;
  maxTokensPerMinute?: number;
}

export interface FallbackAIOptions {
  rateLimitCooldownMs?: number;
  dailyQuotaCooldownMs?: number;
  maxWaitMs?: number;
  estimatedOutputTokens?: number;
  now?: () => number;
}

interface TargetState {
  cooldownUntil: number;
  requestTimestamps: number[];
  tokenEntries: Array<{ ts: number; tokens: number }>;
  lastErrorMessage?: string;
}

const ONE_SECOND_MS = 1_000;
const ONE_MINUTE_MS = 60_000;

export class FallbackAIProviderPlugin implements IAIProviderPlugin {
  private readonly states = new Map<string, TargetState>();
  private readonly rateLimitCooldownMs: number;
  private readonly dailyQuotaCooldownMs: number;
  private readonly maxWaitMs: number;
  private readonly estimatedOutputTokens: number;
  private readonly now: () => number;

  constructor(
    private readonly targets: AITarget[],
    options?: FallbackAIOptions,
  ) {
    if (targets.length === 0) {
      throw new Error('FallbackAIProviderPlugin requires at least one AI target');
    }
    this.rateLimitCooldownMs = options?.rateLimitCooldownMs ?? 60_000;
    this.dailyQuotaCooldownMs = options?.dailyQuotaCooldownMs ?? 3_600_000;
    this.maxWaitMs = options?.maxWaitMs ?? 90_000;
    this.estimatedOutputTokens = options?.estimatedOutputTokens ?? 1_500;
    this.now = options?.now ?? (() => Date.now());

    for (const target of targets) {
      this.states.set(target.id, {
        cooldownUntil: 0,
        requestTimestamps: [],
        tokenEntries: [],
      });
    }
  }

  public getProviderName(): string {
    return this.targets.length === 1
      ? this.targets[0].provider
      : `fallback(${this.targets.map((t) => t.id).join(' -> ')})`;
  }

  public async generateStructuredJSON<T>(
    systemPrompt: string,
    userPrompt: string,
    schema: ZodType<T, z.ZodTypeDef, unknown>,
  ): Promise<T> {
    const estimatedInputTokens = Math.ceil((systemPrompt.length + userPrompt.length) / 4);
    const estimatedTokens = estimatedInputTokens + this.estimatedOutputTokens;
    const deadline = this.now() + this.maxWaitMs;
    const attemptedInCurrentPass = new Set<string>();
    const validationFailedInPass = new Set<string>();
    let lastError: unknown;

    while (true) {
      const currentTime = this.now();
      let selected: AITarget | null = null;
      let earliestReadyAt = Number.POSITIVE_INFINITY;

      for (const target of this.targets) {
        if (attemptedInCurrentPass.has(target.id)) {
          continue;
        }
        const readyAt = this.getTargetReadyAt(target, currentTime, estimatedTokens);
        if (readyAt <= currentTime) {
          selected = target;
          break;
        }
        if (readyAt < earliestReadyAt) {
          earliestReadyAt = readyAt;
        }
      }

      if (!selected) {
        // If we tried some targets in this pass and others are throttled, reset pass & wait if possible
        if (attemptedInCurrentPass.size > 0 && earliestReadyAt === Number.POSITIVE_INFINITY) {
          attemptedInCurrentPass.clear();
          for (const target of this.targets) {
            const readyAt = this.getTargetReadyAt(target, currentTime, estimatedTokens);
            if (readyAt < earliestReadyAt) {
              earliestReadyAt = readyAt;
            }
          }
        }

        const waitMs = Math.max(0, earliestReadyAt - currentTime);
        if (!Number.isFinite(earliestReadyAt) || currentTime + waitMs > deadline) {
          if (lastError instanceof Error) {
            throw lastError;
          }
          throw new Error('All AI targets are currently rate-limited or unavailable');
        }

        console.warn(
          `[AI:fallback] All ${this.targets.length} target(s) throttled/cooling down; waiting ${waitMs}ms...`,
        );
        await new Promise((resolve) => setTimeout(resolve, waitMs));
        attemptedInCurrentPass.clear();
        continue;
      }

      const state = this.getState(selected.id);
      this.recordUsage(state, currentTime, estimatedTokens);

      try {
        return await selected.plugin.generateStructuredJSON(systemPrompt, userPrompt, schema);
      } catch (error) {
        lastError = error;
        attemptedInCurrentPass.add(selected.id);

        if (error instanceof Error && error.name === 'AIResponseValidationError') {
          validationFailedInPass.add(selected.id);
          console.warn(
            `[AI:fallback] Target "${selected.id}" returned invalid JSON/schema (${error.message}); trying next target...`,
          );
          if (validationFailedInPass.size >= this.targets.length) {
            throw error;
          }
          continue;
        }

        if (!this.isFailoverError(error)) {
          throw error;
        }

        const cooldownMs = this.computeCooldownMs(error);
        const failedAt = this.now();
        state.cooldownUntil = failedAt + cooldownMs;
        state.lastErrorMessage = error instanceof Error ? error.message : String(error);

        console.warn(
          `[AI:fallback] Target "${selected.id}" failed (${state.lastErrorMessage}); cooling down for ${cooldownMs}ms and failing over...`,
        );
      }
    }
  }

  private getState(targetId: string): TargetState {
    const state = this.states.get(targetId);
    if (!state) {
      throw new Error(`Missing state for AI target "${targetId}"`);
    }
    return state;
  }

  private pruneWindows(state: TargetState, nowMs: number): void {
    const minuteCutoff = nowMs - ONE_MINUTE_MS;
    while (state.requestTimestamps.length > 0 && state.requestTimestamps[0] <= minuteCutoff) {
      state.requestTimestamps.shift();
    }
    while (state.tokenEntries.length > 0 && state.tokenEntries[0].ts <= minuteCutoff) {
      state.tokenEntries.shift();
    }
  }

  private getTargetReadyAt(target: AITarget, nowMs: number, estimatedTokens: number): number {
    const state = this.getState(target.id);
    this.pruneWindows(state, nowMs);

    let readyAt = Math.max(nowMs, state.cooldownUntil);

    const maxRps = target.maxRequestsPerSecond ?? 0;
    if (maxRps > 0) {
      const secondCutoff = nowMs - ONE_SECOND_MS;
      const recentSecond = state.requestTimestamps.filter((ts) => ts > secondCutoff);
      if (recentSecond.length >= maxRps) {
        const oldestInSecond = recentSecond[recentSecond.length - maxRps];
        readyAt = Math.max(readyAt, oldestInSecond + ONE_SECOND_MS + 1);
      }
    }

    const maxRpm = target.maxRequestsPerMinute ?? 0;
    if (maxRpm > 0 && state.requestTimestamps.length >= maxRpm) {
      const oldestInMinute = state.requestTimestamps[state.requestTimestamps.length - maxRpm];
      readyAt = Math.max(readyAt, oldestInMinute + ONE_MINUTE_MS + 1);
    }

    const maxTpm = target.maxTokensPerMinute ?? 0;
    if (maxTpm > 0 && state.tokenEntries.length > 0) {
      const usedTokens = state.tokenEntries.reduce((sum, entry) => sum + entry.tokens, 0);
      if (usedTokens + estimatedTokens > maxTpm) {
        let tokensToFree = usedTokens + estimatedTokens - maxTpm;
        for (const entry of state.tokenEntries) {
          tokensToFree -= entry.tokens;
          if (tokensToFree <= 0) {
            readyAt = Math.max(readyAt, entry.ts + ONE_MINUTE_MS + 1);
            break;
          }
        }
      }
    }

    return readyAt;
  }

  private recordUsage(state: TargetState, nowMs: number, estimatedTokens: number): void {
    this.pruneWindows(state, nowMs);
    state.requestTimestamps.push(nowMs);
    state.tokenEntries.push({ ts: nowMs, tokens: estimatedTokens });
  }

  private isFailoverError(error: unknown): boolean {
    if (!error || typeof error !== 'object') {
      return false;
    }
    const err = error as { status?: number; statusCode?: number; message?: string };
    const status = err.status ?? err.statusCode;
    if (
      status === 429 ||
      status === 401 ||
      status === 402 ||
      status === 403 ||
      status === 404 ||
      status === 410 ||
      status === 413 ||
      (status !== undefined && status >= 500 && status < 600)
    ) {
      return true;
    }

    const msg = (err.message ?? '').toLowerCase();
    if (
      status === 400 &&
      (msg.includes('max_tokens') ||
        msg.includes('context_window') ||
        msg.includes('context length') ||
        msg.includes('decommissioned') ||
        msg.includes('not supported') ||
        msg.includes('no body') ||
        msg.includes('model'))
    ) {
      return true;
    }

    return (
      msg.includes('429') ||
      msg.includes('rate limit') ||
      msg.includes('rate_limit') ||
      msg.includes('quota') ||
      msg.includes('too large') ||
      msg.includes('tokens per minute') ||
      msg.includes('requests per minute') ||
      msg.includes('requests per day') ||
      msg.includes('tokens per day') ||
      msg.includes('insufficient_quota') ||
      msg.includes('resource_exhausted') ||
      msg.includes('timeout') ||
      msg.includes('econnreset') ||
      msg.includes('temporarily unavailable') ||
      msg.includes('empty response')
    );
  }

  private computeCooldownMs(error: unknown): number {
    const err = error as {
      status?: number;
      statusCode?: number;
      headers?: Record<string, string | undefined>;
      message?: string;
    };
    const status = err?.status ?? err?.statusCode;
    const msg = err?.message ?? '';
    const lower = msg.toLowerCase();

    if (
      status === 401 ||
      status === 402 ||
      status === 403 ||
      status === 410 ||
      lower.includes('insufficient_quota')
    ) {
      return this.dailyQuotaCooldownMs;
    }

    if (
      lower.includes('requests per day') ||
      lower.includes('tokens per day') ||
      lower.includes('rpd') ||
      lower.includes('tpd')
    ) {
      return this.dailyQuotaCooldownMs;
    }

    const retryAfterHeader = err?.headers?.['retry-after'];
    if (retryAfterHeader) {
      const seconds = Number(retryAfterHeader);
      if (Number.isFinite(seconds) && seconds > 0) {
        return Math.ceil(seconds * 1_000);
      }
    }

    // Parse messages like "Please try again in 1m12.5s" or "Please try again in 8.2s" or "120ms"
    const minSecMatch = lower.match(/try again in\s+(\d+)m(\d+(?:\.\d+)?)s/);
    if (minSecMatch) {
      const mins = Number(minSecMatch[1]);
      const secs = Number(minSecMatch[2]);
      return Math.ceil((mins * 60 + secs) * 1_000);
    }

    const secMatch = lower.match(/try again in\s+(\d+(?:\.\d+)?)s/);
    if (secMatch) {
      return Math.ceil(Number(secMatch[1]) * 1_000);
    }

    const msMatch = lower.match(/try again in\s+(\d+(?:\.\d+)?)ms/);
    if (msMatch) {
      return Math.max(1_000, Math.ceil(Number(msMatch[1])));
    }

    return this.rateLimitCooldownMs;
  }
}
