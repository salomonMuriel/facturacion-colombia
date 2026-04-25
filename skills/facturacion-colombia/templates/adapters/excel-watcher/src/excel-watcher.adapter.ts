import {
  Injectable,
  Logger,
  OnApplicationBootstrap,
  OnModuleDestroy,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import chokidar, { type FSWatcher } from 'chokidar';
import { existsSync } from 'node:fs';
import { mkdir } from 'node:fs/promises';
import { basename, join, resolve } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import {
  CanonicalInvoiceSchema,
  EventsService,
  InvoiceService,
  type Adapter,
  type CanonicalInvoice,
} from '@scalia/facturacion-instance/adapter-sdk';
import { loadConfig, type ExcelWatcherConfig } from './excel-watcher.config.js';
import { parseFile, ExcelParseError } from './excel-parser.js';
import { FAILED_DIR, PROCESSED_DIR, moveToFailed, moveToProcessed } from './file-mover.js';

const SHUTDOWN_DRAIN_MS = 5_000;

@Injectable()
export class ExcelWatcherAdapter
  implements Adapter, OnApplicationBootstrap, OnModuleDestroy
{
  readonly name = 'excel-watcher';
  private readonly logger = new Logger(ExcelWatcherAdapter.name);
  private config: ExcelWatcherConfig | null = null;
  private watcher: FSWatcher | null = null;
  private readonly inFlight = new Set<Promise<void>>();

  constructor(
    private readonly invoices: InvoiceService,
    private readonly events: EventsService,
  ) {}

  async onApplicationBootstrap(): Promise<void> {
    this.config = loadConfig();
    const dir = resolve(this.config.dir);
    if (!existsSync(dir)) {
      throw new Error(`EXCEL_WATCHER_DIR does not exist: ${dir}`);
    }
    await mkdir(join(dir, PROCESSED_DIR), { recursive: true });
    await mkdir(join(dir, FAILED_DIR), { recursive: true });
    await this.start();
  }

  async onModuleDestroy(): Promise<void> {
    await this.stop();
  }

  async start(): Promise<void> {
    if (this.watcher || !this.config) return;
    const dir = resolve(this.config.dir);
    const stabilityThreshold = Math.max(50, this.config.pollMs * this.config.stablePolls);

    this.watcher = chokidar.watch(dir, {
      persistent: true,
      ignoreInitial: false,
      depth: 0,
      usePolling: true,
      interval: this.config.pollMs,
      binaryInterval: this.config.pollMs,
      awaitWriteFinish: {
        stabilityThreshold,
        pollInterval: Math.max(50, Math.floor(this.config.pollMs / 4)),
      },
    });
    this.watcher.on('add', (filePath) => this.queueFile(filePath));
    this.watcher.on('error', (err) => this.logger.error({ err }, 'chokidar error'));
    this.logger.log(`Watching ${dir} (poll=${this.config.pollMs}ms, stability=${stabilityThreshold}ms)`);
  }

  async stop(): Promise<void> {
    const watcher = this.watcher;
    this.watcher = null;
    if (watcher) await watcher.close();
    if (this.inFlight.size === 0) return;
    const drain = Promise.allSettled([...this.inFlight]);
    const timeout = sleep(SHUTDOWN_DRAIN_MS).then(() => 'timeout' as const);
    const result = await Promise.race([drain.then(() => 'drained' as const), timeout]);
    if (result === 'timeout') {
      this.logger.warn(
        { remaining: this.inFlight.size },
        'shutdown drain timed out; some files may be re-processed on next start',
      );
    }
  }

  private queueFile(filePath: string): void {
    if (!filePath.toLowerCase().endsWith('.xlsx')) return;
    const promise = this.processFile(filePath).finally(() => {
      this.inFlight.delete(promise);
    });
    this.inFlight.add(promise);
  }

  private async processFile(filePath: string): Promise<void> {
    if (!this.config) return;
    const fileName = basename(filePath);
    this.logger.log({ fileName }, 'processing file');

    let invoices: Awaited<ReturnType<typeof parseFile>>;
    try {
      invoices = await parseFile(filePath, this.config);
    } catch (err) {
      const reason = err instanceof Error ? err.message : String(err);
      this.logger.error({ fileName, reason }, 'whole-file parse failed');
      try {
        await moveToFailed(filePath, this.config.dir, reason);
      } catch (moveErr) {
        this.logger.error(
          { fileName, moveErr: moveErr instanceof Error ? moveErr.message : String(moveErr) },
          'failed to move bad file to failed/',
        );
      }
      await this.events.emit('adapter.file_failed', {
        adapter: this.name,
        source: fileName,
        reason,
        failed_at: new Date().toISOString(),
      });
      return;
    }

    let ingested = 0;
    let skipped = 0;
    let failed = 0;
    for (const item of invoices) {
      if (item.error) {
        failed += 1;
        await this.events.emit('adapter.invoice_failed', {
          adapter: this.name,
          source: `${fileName}:${item.error.sourceRows.join(',')}`,
          prefix: item.error.prefix,
          number: item.error.number,
          reason: item.error.reason,
          failed_at: new Date().toISOString(),
        });
        continue;
      }
      const canonical = item.canonical as CanonicalInvoice;
      const validated = CanonicalInvoiceSchema.safeParse(canonical);
      if (!validated.success) {
        failed += 1;
        const reason = validated.error.issues
          .map((i) => `${i.path.join('.')}: ${i.message}`)
          .join('; ');
        await this.events.emit('adapter.invoice_failed', {
          adapter: this.name,
          source: fileName,
          prefix: canonical.prefix,
          number: canonical.number,
          reason: `canonical schema validation failed: ${reason}`,
          failed_at: new Date().toISOString(),
        });
        continue;
      }
      try {
        await this.invoices.ingest(validated.data);
        ingested += 1;
      } catch (err) {
        if (
          err instanceof Prisma.PrismaClientKnownRequestError &&
          err.code === 'P2002'
        ) {
          this.logger.log(
            { fileName, prefix: canonical.prefix, number: canonical.number },
            'invoice already ingested; skipping',
          );
          skipped += 1;
          continue;
        }
        failed += 1;
        const reason = err instanceof Error ? err.message : String(err);
        this.logger.error(
          { fileName, prefix: canonical.prefix, number: canonical.number, reason },
          'ingest failed',
        );
        await this.events.emit('adapter.invoice_failed', {
          adapter: this.name,
          source: fileName,
          prefix: canonical.prefix,
          number: canonical.number,
          reason,
          failed_at: new Date().toISOString(),
        });
      }
    }

    try {
      await moveToProcessed(filePath, this.config.dir);
    } catch (err) {
      this.logger.error(
        { fileName, err: err instanceof Error ? err.message : String(err) },
        'failed to move file to processed/',
      );
    }

    this.logger.log(
      { fileName, ingested, skipped, failed },
      'file processed',
    );
  }
}

// Re-export so consumers/tests don't need to know about the parser type.
export { ExcelParseError };
