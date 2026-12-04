import { S3Client, S3ClientConfig } from '@aws-sdk/client-s3';
import { StorageProvider } from '@prisma/client';
import { S3Config } from '../../config/AppConfig';
import { BaseS3CompatibleStoragePlugin } from './BaseS3CompatibleStoragePlugin';

export class S3StoragePlugin extends BaseS3CompatibleStoragePlugin {
  constructor(config: S3Config) {
    const clientConfig: S3ClientConfig = {
      region: config.region,
    };

    if (config.endpoint) {
      clientConfig.endpoint = config.endpoint;
      clientConfig.forcePathStyle = true;
      // AWS SDK v3.729+ defaults to WHEN_SUPPORTED checksums on presigned URLs, which Cloudflare R2 rejects.
      clientConfig.requestChecksumCalculation = 'WHEN_REQUIRED';
      clientConfig.responseChecksumValidation = 'WHEN_REQUIRED';
    }

    if (config.accessKeyId && config.secretAccessKey) {
      clientConfig.credentials = {
        accessKeyId: config.accessKeyId,
        secretAccessKey: config.secretAccessKey,
      };
    }

    super(new S3Client(clientConfig), config.bucket, StorageProvider.S3);
  }
}
