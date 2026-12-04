import path from 'node:path';
import dotenv from 'dotenv';
import { z } from 'zod';

dotenv.config({ path: path.resolve(process.cwd(), '../.env') });
dotenv.config();

const optionalNonEmpty = z.preprocess(
  (val) => (typeof val === 'string' && val.trim() === '' ? undefined : val),
  z.string().min(1).optional(),
);

const envSchema = z
  .object({
    NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
    PORT: z.coerce.number().int().positive().default(4000),
    CORS_ORIGIN: z.string().min(1).default('http://localhost:5173'),
    DATABASE_URL: z.string().min(1, 'DATABASE_URL is required'),
    API_DB_POOL_SIZE: z.coerce.number().int().positive().default(10),
    WORKER_DB_POOL_SIZE: z.coerce.number().int().positive().default(10),
    PGBOSS_POOL_SIZE: z.coerce.number().int().positive().default(5),

    STORAGE_PROVIDER: z.enum(['minio', 's3']).default('minio'),

    MINIO_ENDPOINT: z.string().url('MINIO_ENDPOINT must be a valid URL').default('http://localhost:9000'),
    MINIO_ROOT_USER: z.string().min(1).default('minioadmin'),
    MINIO_ROOT_PASSWORD: z.string().min(1).default('minioadmin_dev_password'),
    MINIO_BUCKET: z.string().min(1).default('roister-leads'),
    MINIO_REGION: z.string().min(1).default('us-east-1'),

    S3_BUCKET: optionalNonEmpty,
    S3_REGION: z.string().min(1).default('us-east-1'),
    S3_ENDPOINT: z.preprocess(
      (val) => (typeof val === 'string' && val.trim() === '' ? undefined : val),
      z.string().url('S3_ENDPOINT must be a valid URL').optional(),
    ),
    S3_ACCESS_KEY_ID: optionalNonEmpty,
    S3_SECRET_ACCESS_KEY: optionalNonEmpty,

    MAX_CSV_SIZE_BYTES: z.coerce.number().int().positive().default(115_343_360),
    MAX_PDF_SIZE_BYTES: z.coerce.number().int().positive().default(20_971_520),
    MULTIPART_CHUNK_SIZE_BYTES: z.coerce
      .number()
      .int()
      .min(5_242_880, 'MULTIPART_CHUNK_SIZE_BYTES must be at least 5MB (S3 minimum)')
      .default(5_242_880),
    UPLOAD_CONCURRENCY: z.coerce.number().int().min(1).max(10).default(3),
    PRESIGNED_URL_TTL_SECONDS: z.coerce.number().int().min(60).max(3600).default(900),

    AI_PROVIDER: z.enum(['openai', 'gemini', 'groq', 'cloudflare', 'nvidia']).default('openai'),
    AI_FALLBACK_PROVIDERS: optionalNonEmpty,
    AI_MAX_OUTPUT_TOKENS: z.coerce.number().int().min(256).max(32768).default(4096),
    AI_MAX_REQUESTS_PER_SECOND: z.coerce.number().int().min(0).max(1000).default(0),
    AI_MAX_REQUESTS_PER_MINUTE: z.coerce.number().int().min(0).max(100000).default(0),
    AI_MAX_TOKENS_PER_MINUTE: z.coerce.number().int().min(0).max(10000000).default(0),
    AI_RATE_LIMIT_COOLDOWN_MS: z.coerce.number().int().min(1000).max(3600000).default(60_000),
    OPENAI_API_KEY: optionalNonEmpty,
    OPENAI_MODEL: z.string().min(1).default('gpt-4o-mini'),
    GEMINI_API_KEY: optionalNonEmpty,
    GEMINI_MODEL: z.string().min(1).default('gemini-3.8-flash'),
    GROQ_API_KEY: optionalNonEmpty,
    GROQ_MODEL: z.string().min(1).default('qwen/qwen3.8-27b'),
    CLOUDFLARE_ACCOUNT_ID: optionalNonEmpty,
    CLOUDFLARE_API_TOKEN: optionalNonEmpty,
    CLOUDFLARE_MODEL: z.string().min(1).default('@cf/meta/llama-3.3-70b-instruct-fp8-fast'),
    NVIDIA_API_KEY: optionalNonEmpty,
    NVIDIA_MODEL: z.string().min(1).default('meta/llama-3.3-70b-instruct'),
    NVIDIA_ENABLE_THINKING: z
      .enum(['true', 'false'])
      .default('false')
      .transform((val) => val === 'true'),

    INGESTION_BATCH_SIZE: z.coerce.number().int().min(50).max(5000).default(1000),
    INGESTION_CONCURRENCY: z.coerce.number().int().min(1).max(10).default(2),
    ICP_EXTRACTION_CONCURRENCY: z.coerce.number().int().min(1).max(10).default(2),
    COMPANY_QUAL_BATCH_SIZE: z.coerce.number().int().min(1).max(100).default(20),
    COMPANY_QUAL_CONCURRENCY: z.coerce.number().int().min(1).max(10).default(3),
    TITLE_QUAL_BATCH_SIZE: z.coerce.number().int().min(1).max(100).default(25),
    TITLE_QUAL_CONCURRENCY: z.coerce.number().int().min(1).max(10).default(3),
    POST_CHECK_BATCH_SIZE: z.coerce.number().int().min(50).max(5000).default(1000),
  })
  .superRefine((data, ctx) => {
    if (data.STORAGE_PROVIDER === 's3' && !data.S3_BUCKET) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['S3_BUCKET'],
        message: 'S3_BUCKET is required when STORAGE_PROVIDER=s3',
      });
    }
  });

export type EnvConfig = z.infer<typeof envSchema>;

export interface MinIOConfig {
  endpoint: string;
  accessKey: string;
  secretKey: string;
  bucket: string;
  region: string;
}

export interface S3Config {
  bucket: string;
  region: string;
  endpoint?: string;
  accessKeyId?: string;
  secretAccessKey?: string;
}

export interface UploadConfig {
  maxCsvSizeBytes: number;
  maxPdfSizeBytes: number;
  multipartChunkSizeBytes: number;
  uploadConcurrency: number;
  presignedUrlTtlSeconds: number;
}

export type AIProviderName = 'openai' | 'gemini' | 'groq' | 'cloudflare' | 'nvidia';

export interface AIConfig {
  provider: AIProviderName;
  fallbackProviders: AIProviderName[];
  maxOutputTokens: number;
  maxRequestsPerSecond: number;
  maxRequestsPerMinute: number;
  maxTokensPerMinute: number;
  rateLimitCooldownMs: number;
  openaiApiKey?: string;
  openaiApiKeys: string[];
  openaiModel: string;
  openaiModels: string[];
  geminiApiKey?: string;
  geminiApiKeys: string[];
  geminiModel: string;
  geminiModels: string[];
  groqApiKey?: string;
  groqApiKeys: string[];
  groqModel: string;
  groqModels: string[];
  cloudflareAccountId?: string;
  cloudflareAccountIds: string[];
  cloudflareApiToken?: string;
  cloudflareApiTokens: string[];
  cloudflareModel: string;
  cloudflareModels: string[];
  nvidiaApiKey?: string;
  nvidiaApiKeys: string[];
  nvidiaModel: string;
  nvidiaModels: string[];
  nvidiaEnableThinking: boolean;
}

export interface WorkerConfig {
  ingestionBatchSize: number;
  ingestionConcurrency: number;
  icpExtractionConcurrency: number;
  companyQualBatchSize: number;
  companyQualConcurrency: number;
  titleQualBatchSize: number;
  titleQualConcurrency: number;
  postCheckBatchSize: number;
}

export class AppConfig {
  private readonly env: EnvConfig;

  constructor(rawEnv: NodeJS.ProcessEnv = process.env) {
    const parsed = envSchema.safeParse(rawEnv);
    if (!parsed.success) {
      const details = parsed.error.issues
        .map((issue) => `${issue.path.join('.')}: ${issue.message}`)
        .join('; ');
      throw new Error(`Invalid environment configuration: ${details}`);
    }
    this.env = parsed.data;
  }

  public get nodeEnv(): EnvConfig['NODE_ENV'] {
    return this.env.NODE_ENV;
  }

  public get port(): number {
    return this.env.PORT;
  }

  public get corsOrigin(): string {
    return this.env.CORS_ORIGIN;
  }

  public get databaseUrl(): string {
    return this.env.DATABASE_URL;
  }

  public get apiDbPoolSize(): number {
    return this.env.API_DB_POOL_SIZE;
  }

  public get workerDbPoolSize(): number {
    return this.env.WORKER_DB_POOL_SIZE;
  }

  public get pgBossPoolSize(): number {
    return this.env.PGBOSS_POOL_SIZE;
  }

  public get storageProvider(): EnvConfig['STORAGE_PROVIDER'] {
    return this.env.STORAGE_PROVIDER;
  }

  public get minio(): MinIOConfig {
    return {
      endpoint: this.env.MINIO_ENDPOINT,
      accessKey: this.env.MINIO_ROOT_USER,
      secretKey: this.env.MINIO_ROOT_PASSWORD,
      bucket: this.env.MINIO_BUCKET,
      region: this.env.MINIO_REGION,
    };
  }

  public get s3(): S3Config {
    return {
      bucket: this.env.S3_BUCKET ?? '',
      region: this.env.S3_REGION,
      endpoint: this.env.S3_ENDPOINT,
      accessKeyId: this.env.S3_ACCESS_KEY_ID,
      secretAccessKey: this.env.S3_SECRET_ACCESS_KEY,
    };
  }

  public get upload(): UploadConfig {
    return {
      maxCsvSizeBytes: this.env.MAX_CSV_SIZE_BYTES,
      maxPdfSizeBytes: this.env.MAX_PDF_SIZE_BYTES,
      multipartChunkSizeBytes: this.env.MULTIPART_CHUNK_SIZE_BYTES,
      uploadConcurrency: this.env.UPLOAD_CONCURRENCY,
      presignedUrlTtlSeconds: this.env.PRESIGNED_URL_TTL_SECONDS,
    };
  }

  public get ai(): AIConfig {
    const parseList = (raw?: string): string[] =>
      raw
        ? raw
            .split(',')
            .map((v) => v.trim())
            .filter((v) => v.length > 0)
        : [];

    const validProviders = new Set<AIProviderName>([
      'openai',
      'gemini',
      'groq',
      'cloudflare',
      'nvidia',
    ]);
    const fallbackProviders = parseList(this.env.AI_FALLBACK_PROVIDERS).filter(
      (p): p is AIProviderName => validProviders.has(p as AIProviderName),
    );

    const openaiApiKeys = parseList(this.env.OPENAI_API_KEY);
    const openaiModels = parseList(this.env.OPENAI_MODEL);
    const geminiApiKeys = parseList(this.env.GEMINI_API_KEY);
    const geminiModels = parseList(this.env.GEMINI_MODEL);
    const groqApiKeys = parseList(this.env.GROQ_API_KEY);
    const groqModels = parseList(this.env.GROQ_MODEL);
    const cloudflareAccountIds = parseList(this.env.CLOUDFLARE_ACCOUNT_ID);
    const cloudflareApiTokens = parseList(this.env.CLOUDFLARE_API_TOKEN);
    const cloudflareModels = parseList(this.env.CLOUDFLARE_MODEL);
    const nvidiaApiKeys = parseList(this.env.NVIDIA_API_KEY);
    const nvidiaModels = parseList(this.env.NVIDIA_MODEL);

    return {
      provider: this.env.AI_PROVIDER,
      fallbackProviders,
      maxOutputTokens: this.env.AI_MAX_OUTPUT_TOKENS,
      maxRequestsPerSecond: this.env.AI_MAX_REQUESTS_PER_SECOND,
      maxRequestsPerMinute: this.env.AI_MAX_REQUESTS_PER_MINUTE,
      maxTokensPerMinute: this.env.AI_MAX_TOKENS_PER_MINUTE,
      rateLimitCooldownMs: this.env.AI_RATE_LIMIT_COOLDOWN_MS,
      openaiApiKey: openaiApiKeys[0],
      openaiApiKeys,
      openaiModel: openaiModels[0] ?? this.env.OPENAI_MODEL,
      openaiModels,
      geminiApiKey: geminiApiKeys[0],
      geminiApiKeys,
      geminiModel: geminiModels[0] ?? this.env.GEMINI_MODEL,
      geminiModels,
      groqApiKey: groqApiKeys[0],
      groqApiKeys,
      groqModel: groqModels[0] ?? this.env.GROQ_MODEL,
      groqModels,
      cloudflareAccountId: cloudflareAccountIds[0],
      cloudflareAccountIds,
      cloudflareApiToken: cloudflareApiTokens[0],
      cloudflareApiTokens,
      cloudflareModel: cloudflareModels[0] ?? this.env.CLOUDFLARE_MODEL,
      cloudflareModels,
      nvidiaApiKey: nvidiaApiKeys[0],
      nvidiaApiKeys,
      nvidiaModel: nvidiaModels[0] ?? this.env.NVIDIA_MODEL,
      nvidiaModels,
      nvidiaEnableThinking: this.env.NVIDIA_ENABLE_THINKING,
    };
  }

  public get worker(): WorkerConfig {
    return {
      ingestionBatchSize: this.env.INGESTION_BATCH_SIZE,
      ingestionConcurrency: this.env.INGESTION_CONCURRENCY,
      icpExtractionConcurrency: this.env.ICP_EXTRACTION_CONCURRENCY,
      companyQualBatchSize: this.env.COMPANY_QUAL_BATCH_SIZE,
      companyQualConcurrency: this.env.COMPANY_QUAL_CONCURRENCY,
      titleQualBatchSize: this.env.TITLE_QUAL_BATCH_SIZE,
      titleQualConcurrency: this.env.TITLE_QUAL_CONCURRENCY,
      postCheckBatchSize: this.env.POST_CHECK_BATCH_SIZE,
    };
  }
}
