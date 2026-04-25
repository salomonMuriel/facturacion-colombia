import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import PgBoss from 'pg-boss';
import { loadEnv } from './env.js';

export const QUEUE_INVOICE_SIGN = 'invoice.sign';
export const QUEUE_INVOICE_SUBMIT = 'invoice.submit';
const ALL_QUEUES = [QUEUE_INVOICE_SIGN, QUEUE_INVOICE_SUBMIT] as const;

export interface InvoiceJobData {
  invoiceId: string;
}

@Injectable()
export class QueueService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(QueueService.name);
  private boss: PgBoss | null = null;

  async onModuleInit() {
    const boss = new PgBoss({ connectionString: loadEnv().DATABASE_URL });
    boss.on('error', (err) => this.logger.error({ err }, 'pg-boss error'));
    await boss.start();
    for (const q of ALL_QUEUES) await boss.createQueue(q);
    this.boss = boss;
  }

  async onModuleDestroy() {
    if (this.boss) await this.boss.stop({ graceful: true });
    this.boss = null;
  }

  private require(): PgBoss {
    if (!this.boss) throw new Error('QueueService not started');
    return this.boss;
  }

  async send(name: string, data: InvoiceJobData): Promise<void> {
    await this.require().send(name, data);
  }

  async work(
    name: string,
    handler: (data: InvoiceJobData) => Promise<void>,
  ): Promise<void> {
    await this.require().work<InvoiceJobData>(name, async (jobs) => {
      for (const job of jobs) {
        await handler(job.data);
      }
    });
  }
}
