import { Readable } from 'node:stream';
import {
  AbortMultipartUploadCommand,
  CompleteMultipartUploadCommand,
  CreateMultipartUploadCommand,
  DeleteObjectCommand,
  GetObjectCommand,
  HeadBucketCommand,
  HeadObjectCommand,
  PutObjectCommand,
  S3Client,
  UploadPartCommand,
} from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { StorageProvider } from '@prisma/client';
import {
  CompletedPartInput,
  IStoragePlugin,
  ObjectMetadata,
  PresignedPartUrl,
} from '../contracts/IStoragePlugin';

export abstract class BaseS3CompatibleStoragePlugin implements IStoragePlugin {
  protected constructor(
    protected readonly client: S3Client,
    protected readonly bucket: string,
    protected readonly provider: StorageProvider,
  ) {}

  public getProviderName(): StorageProvider {
    return this.provider;
  }

  public getBucketName(): string {
    return this.bucket;
  }

  public async getPresignedPutUrl(
    objectKey: string,
    contentType: string,
    expiresInSeconds: number,
  ): Promise<string> {
    console.log(
      `[Storage:${this.provider}] Presigning PUT url bucket=${this.bucket} key=${objectKey} ttl=${expiresInSeconds}s`,
    );
    const command = new PutObjectCommand({
      Bucket: this.bucket,
      Key: objectKey,
      ContentType: contentType,
    });
    return getSignedUrl(this.client, command, { expiresIn: expiresInSeconds });
  }

  public async createMultipartUpload(objectKey: string, contentType: string): Promise<string> {
    console.log(
      `[Storage:${this.provider}] Creating multipart upload bucket=${this.bucket} key=${objectKey}`,
    );
    const response = await this.client.send(
      new CreateMultipartUploadCommand({
        Bucket: this.bucket,
        Key: objectKey,
        ContentType: contentType,
      }),
    );

    if (!response.UploadId) {
      throw new Error('Storage provider did not return an UploadId');
    }

    return response.UploadId;
  }

  public async getPresignedPartUrls(
    objectKey: string,
    uploadId: string,
    partCount: number,
    expiresInSeconds: number,
  ): Promise<PresignedPartUrl[]> {
    const urls: PresignedPartUrl[] = [];
    for (let partNumber = 1; partNumber <= partCount; partNumber++) {
      const command = new UploadPartCommand({
        Bucket: this.bucket,
        Key: objectKey,
        UploadId: uploadId,
        PartNumber: partNumber,
      });
      const url = await getSignedUrl(this.client, command, { expiresIn: expiresInSeconds });
      urls.push({ partNumber, url });
    }
    return urls;
  }

  public async completeMultipartUpload(
    objectKey: string,
    uploadId: string,
    parts: CompletedPartInput[],
  ): Promise<{ etag: string | null }> {
    const sortedParts = [...parts]
      .sort((a, b) => a.partNumber - b.partNumber)
      .map((part) => ({
        PartNumber: part.partNumber,
        ETag: part.etag,
      }));

    const response = await this.client.send(
      new CompleteMultipartUploadCommand({
        Bucket: this.bucket,
        Key: objectKey,
        UploadId: uploadId,
        MultipartUpload: {
          Parts: sortedParts,
        },
      }),
    );

    return { etag: response.ETag ?? null };
  }

  public async abortMultipartUpload(objectKey: string, uploadId: string): Promise<void> {
    try {
      await this.client.send(
        new AbortMultipartUploadCommand({
          Bucket: this.bucket,
          Key: objectKey,
          UploadId: uploadId,
        }),
      );
    } catch (error) {
      // NoSuchUpload means the upload was already aborted or completed
      if (this.isNotFoundError(error)) {
        return;
      }
      throw error;
    }
  }

  public async getObjectStream(objectKey: string): Promise<Readable> {
    const response = await this.client.send(
      new GetObjectCommand({
        Bucket: this.bucket,
        Key: objectKey,
      }),
    );

    if (!response.Body) {
      throw new Error(`Storage object "${objectKey}" returned an empty body`);
    }

    if (response.Body instanceof Readable) {
      return response.Body;
    }

    return Readable.from(response.Body as AsyncIterable<Uint8Array>);
  }

  public async uploadStream(
    objectKey: string,
    stream: Readable,
    contentType: string,
  ): Promise<{ sizeBytes: number; etag: string | null }> {
    const PART_SIZE = 5 * 1024 * 1024; // 5 MB S3 minimum part size
    let pendingChunks: Buffer[] = [];
    let pendingBytes = 0;
    let totalBytes = 0;
    let uploadId: string | null = null;
    const completedParts: CompletedPartInput[] = [];
    let partNumber = 0;

    const flushPart = async (body: Buffer) => {
      if (!uploadId) {
        uploadId = await this.createMultipartUpload(objectKey, contentType);
      }
      partNumber += 1;
      const res = await this.client.send(
        new UploadPartCommand({
          Bucket: this.bucket,
          Key: objectKey,
          UploadId: uploadId,
          PartNumber: partNumber,
          Body: body,
        }),
      );
      completedParts.push({
        partNumber,
        etag: res.ETag ?? '',
      });
    };

    try {
      for await (const chunk of stream) {
        const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk as Uint8Array);
        if (buf.length === 0) continue;

        pendingChunks.push(buf);
        pendingBytes += buf.length;
        totalBytes += buf.length;

        while (pendingBytes >= PART_SIZE) {
          const combined = Buffer.concat(pendingChunks, pendingBytes);
          const partBuf = combined.subarray(0, PART_SIZE);
          const remainder = combined.subarray(PART_SIZE);
          pendingChunks = remainder.length > 0 ? [remainder] : [];
          pendingBytes = remainder.length;
          await flushPart(partBuf);
        }
      }

      if (!uploadId) {
        const singleBody = Buffer.concat(pendingChunks, pendingBytes);
        const res = await this.client.send(
          new PutObjectCommand({
            Bucket: this.bucket,
            Key: objectKey,
            Body: singleBody,
            ContentType: contentType,
          }),
        );
        return { sizeBytes: totalBytes, etag: res.ETag ?? null };
      }

      if (pendingBytes > 0) {
        await flushPart(Buffer.concat(pendingChunks, pendingBytes));
      }

      const completed = await this.completeMultipartUpload(objectKey, uploadId, completedParts);
      return { sizeBytes: totalBytes, etag: completed.etag };
    } catch (error) {
      if (uploadId) {
        await this.abortMultipartUpload(objectKey, uploadId).catch(() => undefined);
      }
      throw error;
    }
  }

  public async getPresignedGetUrl(
    objectKey: string,
    filename: string,
    expiresInSeconds: number,
  ): Promise<string> {
    const safeFilename = filename.replace(/["\r\n]/g, '_');
    const command = new GetObjectCommand({
      Bucket: this.bucket,
      Key: objectKey,
      ResponseContentDisposition: `attachment; filename="${safeFilename}"`,
    });
    return getSignedUrl(this.client, command, { expiresIn: expiresInSeconds });
  }

  public async deleteObject(objectKey: string): Promise<void> {
    try {
      await this.client.send(
        new DeleteObjectCommand({
          Bucket: this.bucket,
          Key: objectKey,
        }),
      );
    } catch (error) {
      if (this.isNotFoundError(error)) {
        return;
      }
      throw error;
    }
  }

  public async headObject(objectKey: string): Promise<ObjectMetadata | null> {
    try {
      const response = await this.client.send(
        new HeadObjectCommand({
          Bucket: this.bucket,
          Key: objectKey,
        }),
      );
      return {
        contentLength: response.ContentLength ?? 0,
        etag: response.ETag ?? null,
        contentType: response.ContentType ?? null,
      };
    } catch (error) {
      if (this.isNotFoundError(error)) {
        console.warn(`[Storage:${this.provider}] headObject not found key=${objectKey}`);
        return null;
      }
      console.error(`[Storage:${this.provider}] headObject failed key=${objectKey}`, error);
      throw error;
    }
  }

  public async checkHealth(): Promise<boolean> {
    try {
      await this.client.send(new HeadBucketCommand({ Bucket: this.bucket }));
      return true;
    } catch (error) {
      console.warn(
        `[Storage:${this.provider}] Health check failed for bucket=${this.bucket}:`,
        error instanceof Error ? error.message : error,
      );
      return false;
    }
  }

  public destroy(): void {
    this.client.destroy();
  }

  private isNotFoundError(error: unknown): boolean {
    if (!error || typeof error !== 'object') {
      return false;
    }
    const err = error as { name?: string; $metadata?: { httpStatusCode?: number } };
    return (
      err.name === 'NotFound' ||
      err.name === 'NoSuchKey' ||
      err.name === 'NoSuchUpload' ||
      err.$metadata?.httpStatusCode === 404
    );
  }
}
