import { PrismaClient } from '@prisma/client';

export class PrismaClientManager {
  private readonly client: PrismaClient;
  private isConnected = false;

  constructor(databaseUrl: string, poolSize: number) {
    const urlWithPool = PrismaClientManager.withConnectionLimit(databaseUrl, poolSize);
    this.client = new PrismaClient({
      datasources: {
        db: { url: urlWithPool },
      },
    });
  }

  private static withConnectionLimit(databaseUrl: string, poolSize: number): string {
    const url = new URL(databaseUrl);
    if (!url.searchParams.has('connection_limit')) {
      url.searchParams.set('connection_limit', String(poolSize));
    }
    return url.toString();
  }

  public getClient(): PrismaClient {
    return this.client;
  }

  public async connect(): Promise<void> {
    if (this.isConnected) {
      return;
    }
    await this.client.$connect();
    this.isConnected = true;
  }

  public async disconnect(): Promise<void> {
    if (!this.isConnected) {
      return;
    }
    await this.client.$disconnect();
    this.isConnected = false;
  }

  public async healthCheck(): Promise<boolean> {
    try {
      await this.client.$queryRaw`SELECT 1`;
      return true;
    } catch {
      return false;
    }
  }
}
