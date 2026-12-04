import type { PrismaClient } from '@prisma/client';
import { AIProviderName, AppConfig } from '../config/AppConfig';
import type { StoredCampaignAIConfig } from '../modules/campaign/CampaignDTOs';
import { decryptSecret } from '../shared/security/SecretCrypto';
import { CloudflareProviderPlugin } from '../plugins/ai/CloudflareProviderPlugin';
import { AITarget, FallbackAIProviderPlugin } from '../plugins/ai/FallbackAIProviderPlugin';
import { GeminiProviderPlugin } from '../plugins/ai/GeminiProviderPlugin';
import { GroqProviderPlugin } from '../plugins/ai/GroqProviderPlugin';
import { NvidiaProviderPlugin } from '../plugins/ai/NvidiaProviderPlugin';
import { OpenAIProviderPlugin } from '../plugins/ai/OpenAIProviderPlugin';
import { IAIProviderPlugin } from '../plugins/contracts/IAIProviderPlugin';
import { IStoragePlugin } from '../plugins/contracts/IStoragePlugin';
import { MinIOStoragePlugin } from '../plugins/storage/MinIOStoragePlugin';
import { S3StoragePlugin } from '../plugins/storage/S3StoragePlugin';
import { PrismaClientManager } from '../shared/database/PrismaClientManager';
import { QueueManager } from '../shared/queue/QueueManager';
import { PluginRegistry } from './PluginRegistry';

export type ProcessRole = 'api' | 'worker';

export const PLUGIN_KEYS = {
  STORAGE: 'storage',
  CSV_PARSER: 'csvParser',
  PDF_PROCESSOR: 'pdfProcessor',
  AI_PROVIDER: 'aiProvider',
} as const;

export function createStoragePlugin(config: AppConfig): IStoragePlugin {
  return config.storageProvider === 's3'
    ? new S3StoragePlugin(config.s3)
    : new MinIOStoragePlugin(config.minio);
}

function buildProviderTargets(
  provider: AIProviderName,
  keys: string[],
  models: string[],
  config: AppConfig,
  accountIds: string[] = [],
  idPrefix = '',
): AITarget[] {
  const options = {
    maxRetries: 0,
    maxOutputTokens: config.ai.maxOutputTokens,
  };
  const targets: AITarget[] = [];

  models.forEach((model) => {
    keys.forEach((key, index) => {
      if (provider === 'nvidia') {
        targets.push({
          id: `${idPrefix}nvidia:key${index + 1}:${model}`,
          provider,
          model,
          plugin: new NvidiaProviderPlugin(key, model, {
            ...options,
            enableThinking: config.ai.nvidiaEnableThinking,
          }),
          maxRequestsPerSecond: config.ai.maxRequestsPerSecond,
          maxRequestsPerMinute: config.ai.maxRequestsPerMinute,
          maxTokensPerMinute: config.ai.maxTokensPerMinute,
        });
      } else if (provider === 'cloudflare') {
        const accountId = accountIds[index] ?? accountIds[0];
        if (accountId) {
          targets.push({
            id: `${idPrefix}cloudflare:acct${index + 1}:${model}`,
            provider,
            model,
            plugin: new CloudflareProviderPlugin(accountId, key, model, options),
            maxRequestsPerSecond: config.ai.maxRequestsPerSecond,
            maxRequestsPerMinute: config.ai.maxRequestsPerMinute,
            maxTokensPerMinute: config.ai.maxTokensPerMinute,
          });
        }
      } else if (provider === 'groq') {
        targets.push({
          id: `${idPrefix}groq:key${index + 1}:${model}`,
          provider,
          model,
          plugin: new GroqProviderPlugin(key, model, options),
          maxRequestsPerSecond: config.ai.maxRequestsPerSecond,
          maxRequestsPerMinute: config.ai.maxRequestsPerMinute,
          maxTokensPerMinute: config.ai.maxTokensPerMinute,
        });
      } else if (provider === 'gemini') {
        targets.push({
          id: `${idPrefix}gemini:key${index + 1}:${model}`,
          provider,
          model,
          plugin: new GeminiProviderPlugin(key, model, options),
          maxRequestsPerSecond: config.ai.maxRequestsPerSecond,
          maxRequestsPerMinute: config.ai.maxRequestsPerMinute,
          maxTokensPerMinute: config.ai.maxTokensPerMinute,
        });
      } else {
        targets.push({
          id: `${idPrefix}openai:key${index + 1}:${model}`,
          provider,
          model,
          plugin: new OpenAIProviderPlugin(key, model, options),
          maxRequestsPerSecond: config.ai.maxRequestsPerSecond,
          maxRequestsPerMinute: config.ai.maxRequestsPerMinute,
          maxTokensPerMinute: config.ai.maxTokensPerMinute,
        });
      }
    });
  });

  return targets;
}

function buildSystemTargets(config: AppConfig): AITarget[] {
  const providerOrder: AIProviderName[] = [
    config.ai.provider,
    ...config.ai.fallbackProviders,
  ];
  const seenProviders = new Set<AIProviderName>();
  const targets: AITarget[] = [];

  for (const provider of providerOrder) {
    if (seenProviders.has(provider)) {
      continue;
    }
    seenProviders.add(provider);

    if (provider === 'nvidia') {
      const models = config.ai.nvidiaModels.length > 0 ? config.ai.nvidiaModels : [config.ai.nvidiaModel];
      targets.push(...buildProviderTargets(provider, config.ai.nvidiaApiKeys, models, config));
    } else if (provider === 'cloudflare') {
      const models =
        config.ai.cloudflareModels.length > 0 ? config.ai.cloudflareModels : [config.ai.cloudflareModel];
      targets.push(
        ...buildProviderTargets(
          provider,
          config.ai.cloudflareApiTokens,
          models,
          config,
          config.ai.cloudflareAccountIds,
        ),
      );
    } else if (provider === 'groq') {
      const models = config.ai.groqModels.length > 0 ? config.ai.groqModels : [config.ai.groqModel];
      targets.push(...buildProviderTargets(provider, config.ai.groqApiKeys, models, config));
    } else if (provider === 'gemini') {
      const models = config.ai.geminiModels.length > 0 ? config.ai.geminiModels : [config.ai.geminiModel];
      targets.push(...buildProviderTargets(provider, config.ai.geminiApiKeys, models, config));
    } else {
      const models = config.ai.openaiModels.length > 0 ? config.ai.openaiModels : [config.ai.openaiModel];
      targets.push(...buildProviderTargets(provider, config.ai.openaiApiKeys, models, config));
    }
  }

  return targets;
}

export function createAIProviderPlugin(config: AppConfig): IAIProviderPlugin {
  const targets = buildSystemTargets(config);

  if (targets.length === 0) {
    if (config.ai.provider === 'nvidia') {
      return new NvidiaProviderPlugin(config.ai.nvidiaApiKey, config.ai.nvidiaModel, {
        maxOutputTokens: config.ai.maxOutputTokens,
        enableThinking: config.ai.nvidiaEnableThinking,
      });
    }
    if (config.ai.provider === 'cloudflare') {
      return new CloudflareProviderPlugin(
        config.ai.cloudflareAccountId,
        config.ai.cloudflareApiToken,
        config.ai.cloudflareModel,
      );
    }
    if (config.ai.provider === 'gemini') {
      return new GeminiProviderPlugin(config.ai.geminiApiKey, config.ai.geminiModel);
    }
    if (config.ai.provider === 'groq') {
      return new GroqProviderPlugin(config.ai.groqApiKey, config.ai.groqModel);
    }
    return new OpenAIProviderPlugin(config.ai.openaiApiKey, config.ai.openaiModel);
  }

  return new FallbackAIProviderPlugin(targets, {
    rateLimitCooldownMs: config.ai.rateLimitCooldownMs,
  });
}

export function createCampaignAIResolver(
  prisma: PrismaClient,
  config: AppConfig,
  defaultPlugin: IAIProviderPlugin,
): (campaignId: string) => Promise<IAIProviderPlugin> {
  return async (campaignId: string): Promise<IAIProviderPlugin> => {
    const campaign = await prisma.campaign.findUnique({
      where: { id: campaignId },
      select: { aiConfig: true },
    });
    const stored = campaign?.aiConfig as StoredCampaignAIConfig | null | undefined;
    if (!stored?.encryptedApiKey || !stored.provider) {
      return defaultPlugin;
    }

    const decrypted = decryptSecret(stored.encryptedApiKey);
    const keys = decrypted
      .split(',')
      .map((k) => k.trim())
      .filter((k) => k.length > 0);
    if (keys.length === 0) {
      return defaultPlugin;
    }

    const defaultModelForProvider =
      stored.provider === 'nvidia'
        ? config.ai.nvidiaModel
        : stored.provider === 'cloudflare'
          ? config.ai.cloudflareModel
          : stored.provider === 'groq'
            ? config.ai.groqModel
            : stored.provider === 'gemini'
              ? config.ai.geminiModel
              : config.ai.openaiModel;

    const models = (stored.model ?? defaultModelForProvider)
      .split(',')
      .map((m) => m.trim())
      .filter((m) => m.length > 0);
    const accountIds = (stored.accountId ?? '')
      .split(',')
      .map((a) => a.trim())
      .filter((a) => a.length > 0);

    const userTargets = buildProviderTargets(
      stored.provider,
      keys,
      models.length > 0 ? models : [defaultModelForProvider],
      config,
      accountIds,
      'user:',
    );

    if (userTargets.length === 0) {
      return defaultPlugin;
    }

    const combinedTargets = stored.fallbackToSystem
      ? [...userTargets, ...buildSystemTargets(config)]
      : userTargets;

    return new FallbackAIProviderPlugin(combinedTargets, {
      rateLimitCooldownMs: config.ai.rateLimitCooldownMs,
    });
  };
}

export class InfraContainer {
  public readonly config: AppConfig;
  public readonly prismaManager: PrismaClientManager;
  public readonly queueManager: QueueManager;
  public readonly pluginRegistry: PluginRegistry;

  constructor(public readonly role: ProcessRole) {
    this.config = new AppConfig();
    const dbPoolSize =
      role === 'worker' ? this.config.workerDbPoolSize : this.config.apiDbPoolSize;

    this.prismaManager = new PrismaClientManager(this.config.databaseUrl, dbPoolSize);
    this.queueManager = new QueueManager(this.config.databaseUrl, this.config.pgBossPoolSize);
    this.pluginRegistry = new PluginRegistry();
  }

  public async initialize(): Promise<void> {
    let prismaConnected = false;
    let queueStarted = false;

    try {
      console.log(`[Infra:${this.role}] Connecting to PostgreSQL...`);
      await this.prismaManager.connect();
      prismaConnected = true;

      console.log(`[Infra:${this.role}] Starting pg-boss queue...`);
      await this.queueManager.start();
      queueStarted = true;

      if (this.pluginRegistry.has(PLUGIN_KEYS.STORAGE)) {
        const storage = this.pluginRegistry.get<IStoragePlugin>(PLUGIN_KEYS.STORAGE);
        if (storage instanceof MinIOStoragePlugin) {
          console.log(`[Infra:${this.role}] Ensuring MinIO bucket CORS for ${this.config.corsOrigin}...`);
          await storage.ensureBucketCors(this.config.corsOrigin);
        }
      }

      console.log(`[Infra:${this.role}] Initialization complete.`);
    } catch (error) {
      console.error(`[Infra:${this.role}] Initialization failed; cleaning up partial resources...`);
      if (queueStarted) {
        await this.queueManager.stop().catch(() => undefined);
      }
      if (prismaConnected) {
        await this.prismaManager.disconnect().catch(() => undefined);
      }
      if (this.pluginRegistry.has(PLUGIN_KEYS.STORAGE)) {
        this.pluginRegistry.get<IStoragePlugin>(PLUGIN_KEYS.STORAGE).destroy();
      }
      throw error;
    }
  }

  public async shutdown(): Promise<void> {
    console.log(`[Infra:${this.role}] Shutting down queue, database, and plugins...`);
    await this.queueManager.stop();
    await this.prismaManager.disconnect();
    if (this.pluginRegistry.has(PLUGIN_KEYS.STORAGE)) {
      this.pluginRegistry.get<IStoragePlugin>(PLUGIN_KEYS.STORAGE).destroy();
    }
    console.log(`[Infra:${this.role}] Shutdown complete.`);
  }
}
