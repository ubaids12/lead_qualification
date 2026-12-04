import { PutBucketCorsCommand, S3Client } from '@aws-sdk/client-s3';
import { StorageProvider } from '@prisma/client';
import { MinIOConfig } from '../../config/AppConfig';
import { BaseS3CompatibleStoragePlugin } from './BaseS3CompatibleStoragePlugin';

export class MinIOStoragePlugin extends BaseS3CompatibleStoragePlugin {
  constructor(config: MinIOConfig) {
    const client = new S3Client({
      endpoint: config.endpoint,
      region: config.region,
      credentials: {
        accessKeyId: config.accessKey,
        secretAccessKey: config.secretKey,
      },
      forcePathStyle: true,
    });
    super(client, config.bucket, StorageProvider.MINIO);
  }

  public async ensureBucketCors(allowedOrigin: string): Promise<void> {
    try {
      await this.client.send(
        new PutBucketCorsCommand({
          Bucket: this.bucket,
          CORSConfiguration: {
            CORSRules: [
              {
                AllowedOrigins: [allowedOrigin],
                AllowedMethods: ['GET', 'PUT', 'POST', 'HEAD', 'DELETE'],
                AllowedHeaders: ['*'],
                ExposeHeaders: ['ETag'],
                MaxAgeSeconds: 3600,
              },
            ],
          },
        }),
      );
    } catch (error) {
      // MinIO may not support PutBucketCors on some versions if global CORS is enabled
      console.warn('[MinIOStoragePlugin] Could not set bucket CORS:', (error as Error).message);
    }
  }
}
