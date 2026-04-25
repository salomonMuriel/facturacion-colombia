import 'reflect-metadata';
import { CHASSIS_DIR, TEMP_WATCH_DIR } from './setup-env.js';

import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { Server } from 'node:http';
import { setTimeout as sleep } from 'node:timers/promises';
import { Module, type INestApplication } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import ExcelJS from 'exceljs';
import supertest from 'supertest';

import { AppModule } from '../../../nest-base/src/app.module.js';
import { PrismaService } from '../../../nest-base/src/prisma.service.js';
import { ExcelWatcherModule } from '../src/excel-watcher.module.js';

@Module({ imports: [AppModule, ExcelWatcherModule] })
class TestAppModule {}

const API_KEY = process.env.CONTROL_PLANE_API_KEY!;
const POLL_INTERVAL_MS = 150;
const INGEST_TIMEOUT_MS = 20_000;
const FAIL_EVENT_TIMEOUT_MS = 10_000;

async function main() {
  let app: INestApplication | null = null;
  try {
    app = await NestFactory.create(TestAppModule, { logger: false });
    await app.init();
    const prisma = app.get(PrismaService);
    await truncate(prisma);

    // Wait until the watcher's OnApplicationBootstrap completes its initial
    // dir scan. With `ignoreInitial: false` we need the watcher to be ready
    // before dropping fixtures, otherwise it races with chokidar's setup.
    await sleep(300);

    const server = app.getHttpServer() as Server;

    await runGoldenPath(prisma, server);
    await runFailedFilePath(prisma, server);

    console.log('\nAll excel-watcher e2e checks passed.\n');
  } finally {
    if (app) await app.close();
    await rm(TEMP_WATCH_DIR, { recursive: true, force: true });
  }
}

async function runGoldenPath(prisma: PrismaService, server: Server): Promise<void> {
  const fileName = 'batch-001.xlsx';
  const filePath = join(TEMP_WATCH_DIR, fileName);
  const prefix = 'FE';
  const number = 9001;
  await writeFixture(filePath, [
    line({ prefix, number, description: 'Línea 1', quantity: 2, unit_price_cop: 100_000, iva_percent: 19 }),
    line({ prefix, number, description: 'Línea 2', quantity: 1, unit_price_cop: 50_000, iva_percent: 19 }),
    line({ prefix, number, description: 'Línea 3', quantity: 3, unit_price_cop: 25_000, iva_percent: 0 }),
  ]);

  const id = await waitForInvoice(prisma, prefix, number, INGEST_TIMEOUT_MS);

  const detail = await authed(supertest(server).get(`/cp/v1/invoices/${id}`));
  assert.equal(detail.status, 200, `expected 200 from /cp/v1/invoices/${id}, got ${detail.status}`);
  const body = detail.body as {
    status: string;
    cufe: string;
    canonical: { lines: unknown[]; totals: { total_cop: number } };
  };
  assert.equal(body.status, 'accepted', `expected accepted, got ${body.status}`);
  assert.equal(body.canonical.lines.length, 3, 'multi-line grouping should produce 3 lines');
  // 2*100000 + 1*50000 + 3*25000 = 325000; iva 19% on 250000 = 47500; total 372500
  assert.equal(body.canonical.totals.total_cop, 372_500);

  await waitForFileMoved(filePath, fileName, INGEST_TIMEOUT_MS, 'processed');

  const events = await authed(supertest(server).get('/cp/v1/events'));
  assert.equal(events.status, 200);
  const accepted = (events.body as { items: Array<{ type: string }> }).items.filter(
    (e) => e.type === 'invoice.accepted',
  );
  assert.ok(accepted.length >= 1, 'expected at least one invoice.accepted event');

  console.log(`  golden path OK (invoice ${id})`);
}

async function runFailedFilePath(prisma: PrismaService, server: Server): Promise<void> {
  const fileName = 'corrupt.xlsx';
  const filePath = join(TEMP_WATCH_DIR, fileName);
  await writeFile(filePath, 'this is not a real xlsx file', 'utf8');

  const dest = await waitForFileMoved(filePath, fileName, FAIL_EVENT_TIMEOUT_MS, 'failed');
  const sidecar = `${dest}.error.json`;
  assert.ok(existsSync(sidecar), `expected error sidecar at ${sidecar}`);
  const sidecarBody = JSON.parse(await readFile(sidecar, 'utf8')) as {
    original_name: string;
    reason: string;
  };
  assert.equal(sidecarBody.original_name, fileName);
  assert.match(sidecarBody.reason, /xlsx|zip|read|parse/i);

  await waitForEvent(server, 'adapter.file_failed', FAIL_EVENT_TIMEOUT_MS);

  console.log('  failed-file path OK');
}

function line(o: {
  prefix: string;
  number: number;
  description: string;
  quantity: number;
  unit_price_cop: number;
  iva_percent: number;
}) {
  return {
    A: o.prefix,
    B: o.number,
    C: new Date('2026-04-24T15:00:00Z'),
    D: '901456789-2',
    E: 'Distribuidora Ejemplo S.A.S.',
    F: '900123456-7',
    G: 'Comercializadora Demo S.A.S.',
    H: 'invoice',
    I: o.description,
    J: o.quantity,
    K: o.unit_price_cop,
    L: o.iva_percent,
  };
}

async function writeFixture(
  filePath: string,
  rows: Array<Record<string, unknown>>,
): Promise<void> {
  const wb = new ExcelJS.Workbook();
  const sheet = wb.addWorksheet('Facturas');
  sheet.addRow(['Prefijo', 'Número', 'Fecha', 'NIT cliente', 'RS cliente', 'NIT emisor', 'RS emisor', 'Tipo', 'Descripción', 'Cantidad', 'Precio', 'IVA']);
  for (const row of rows) {
    const out = sheet.addRow([]);
    for (const [col, val] of Object.entries(row)) {
      out.getCell(col).value = val as ExcelJS.CellValue;
    }
  }
  await wb.xlsx.writeFile(filePath);
}

async function waitForInvoice(
  prisma: PrismaService,
  prefix: string,
  number: number,
  timeoutMs: number,
): Promise<string> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const inv = await prisma.invoice.findUnique({
      where: { prefix_number: { prefix, number } },
    });
    if (inv && inv.status === 'accepted') return inv.id;
    await sleep(POLL_INTERVAL_MS);
  }
  throw new Error(`Timeout waiting for ${prefix}-${number} to reach accepted`);
}

async function waitForFileMoved(
  originalPath: string,
  fileName: string,
  timeoutMs: number,
  bucket: 'processed' | 'failed',
): Promise<string> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (existsSync(originalPath)) {
      await sleep(POLL_INTERVAL_MS);
      continue;
    }
    const bucketDir = join(TEMP_WATCH_DIR, bucket);
    if (existsSync(bucketDir)) {
      const found = await findFile(bucketDir, fileName);
      if (found) return found;
    }
    await sleep(POLL_INTERVAL_MS);
  }
  throw new Error(`Timeout waiting for ${fileName} to land in ${bucket}/`);
}

async function findFile(dir: string, name: string): Promise<string | null> {
  const entries = await readdir(dir, { withFileTypes: true });
  for (const e of entries) {
    const p = join(dir, e.name);
    if (e.isDirectory()) {
      const inner = await findFile(p, name);
      if (inner) return inner;
    } else if (e.name === name) {
      return p;
    }
  }
  return null;
}

async function waitForEvent(server: Server, type: string, timeoutMs: number): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const res = await authed(supertest(server).get(`/cp/v1/events?type=${encodeURIComponent(type)}`));
    if (res.status === 200) {
      const items = (res.body as { items: Array<{ type: string }> }).items;
      if (items.some((e) => e.type === type)) return;
    }
    await sleep(POLL_INTERVAL_MS);
  }
  throw new Error(`Timeout waiting for event type ${type}`);
}

function authed(req: supertest.Test): supertest.Test {
  return req.set('X-Control-Plane-Key', API_KEY);
}

async function truncate(prisma: PrismaService): Promise<void> {
  await prisma.$executeRawUnsafe(
    'TRUNCATE TABLE "InvoiceStatusHistory", "Invoice", "Event", "IdempotencyKey" RESTART IDENTITY CASCADE',
  );
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
