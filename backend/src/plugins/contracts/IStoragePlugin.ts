import { Readable } from 'node:stream';
import { StorageProvider } from '@prisma/client';

export interface CompletedPartInput {
  partNumber: number;
  etag: string;
}

export interface PresignedPartUrl {
  partNumber: number;
  url: string;
}

export interface ObjectMetadata {
  contentLength: number;
  etag: string | null;
  contentType: string | null;
}

export interface IStoragePlugin {
  getProviderName(): StorageProvider;
  getBucketName(): string;
  getPresignedPutUrl(
    objectKey: string,
    contentType: string,
    expiresInSeconds: number,
  ): Promise<string>;
  createMultipartUpload(objectKey: string, contentType: string): Promise<string>;
  getPresignedPartUrls(
    objectKey: string,
    uploadId: string,
    partCount: number,
    expiresInSeconds: number,
  ): Promise<PresignedPartUrl[]>;
  completeMultipartUpload(
    objectKey: string,
    uploadId: string,
    parts: CompletedPartInput[],
  ): Promise<{ etag: string | null }>;
  abortMultipartUpload(objectKey: string, uploadId: string): Promise<void>;
  getObjectStream(objectKey: string): Promise<Readable>;
  uploadStream(
    objectKey: string,
    stream: Readable,
    contentType: string,
  ): Promise<{ sizeBytes: number; etag: string | null }>;
  getPresignedGetUrl(
    objectKey: string,
    filename: string,
    expiresInSeconds: number,
  ): Promise<string>;
  deleteObject(objectKey: string): Promise<void>;
  headObject(objectKey: string): Promise<ObjectMetadata | null>;
  checkHealth(): Promise<boolean>;
  destroy(): void;
}
