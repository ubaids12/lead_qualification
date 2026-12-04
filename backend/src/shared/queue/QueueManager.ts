import PgBoss from 'pg-boss';

export class QueueManager {
  private readonly boss: PgBoss;
  private isStarted = false;
  private readonly ensuredQueues = new Set<string>();

  constructor(databaseUrl: string, poolSize: number) {
    const useSsl =
      databaseUrl.includes('rds.amazonaws.com') ||
      databaseUrl.includes('sslmode=require') ||
      databaseUrl.includes('sslmode=verify-ca') ||
      databaseUrl.includes('sslmode=verify-full');

    this.boss = new PgBoss({
      connectionString: databaseUrl,
      max: poolSize,
      ...(useSsl ? { ssl: { rejectUnauthorized: false } } : {}),
    });

    this.boss.on('error', (error: Error) => {
      console.error('[QueueManager] pg-boss error:', error.message);
    });
  }

  public getBoss(): PgBoss {
    return this.boss;
  }

  public async send<T extends object>(
    queueName: string,
    data: T,
    options?: PgBoss.SendOptions,
  ): Promise<string | null> {
    if (!this.ensuredQueues.has(queueName)) {
      await this.boss.createQueue(queueName);
      this.ensuredQueues.add(queueName);
    }
    return options
      ? this.boss.send(queueName, data, options)
      : this.boss.send(queueName, data);
  }

  public async start(): Promise<void> {
    if (this.isStarted) {
      return;
    }
    await this.boss.start();
    this.isStarted = true;
  }

  public async stop(): Promise<void> {
    if (!this.isStarted) {
      return;
    }
    await this.boss.stop({ graceful: true, timeout: 10_000 });
    this.isStarted = false;
  }

  public isRunning(): boolean {
    return this.isStarted;
  }
}
