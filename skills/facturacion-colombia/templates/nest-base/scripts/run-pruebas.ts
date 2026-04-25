import 'dotenv/config';
import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { readdir, readFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { AppModule } from '../src/app.module.js';
import { InvoiceService } from '../src/invoices/invoice.service.js';
import { PrismaService } from '../src/prisma.service.js';
import { CanonicalInvoiceSchema } from '../src/canonical.js';
import { loadEnv } from '../src/env.js';

interface Scenario {
  name: string;
  canonical: unknown;
  expect_status?: 'accepted' | 'rejected' | 'contingency';
}

async function main() {
  const env = loadEnv();
  const dir = env.PRUEBAS_DIR;

  if (!existsSync(dir)) {
    console.log(`No scenarios directory at ${dir}; nothing to run.`);
    process.exit(0);
  }

  const files = (await readdir(dir)).filter((f) => f.endsWith('.json')).sort();
  if (files.length === 0) {
    console.log(`No scenarios in ${dir}; nothing to run.`);
    process.exit(0);
  }

  const app = await NestFactory.createApplicationContext(AppModule, { bufferLogs: true });
  const invoices = app.get(InvoiceService);
  const prisma = app.get(PrismaService);

  const results: Array<{ name: string; ok: boolean; detail?: string }> = [];
  for (const file of files) {
    const path = join(dir, file);
    const raw = JSON.parse(await readFile(path, 'utf8')) as Scenario;
    const expected = raw.expect_status ?? 'accepted';
    try {
      const canonical = CanonicalInvoiceSchema.parse(raw.canonical);
      const { id } = await invoices.ingest(canonical);
      const final = await waitForTerminal(prisma, id, 30_000);
      const ok = final === expected;
      results.push({ name: raw.name, ok, detail: ok ? undefined : `got ${final}, expected ${expected}` });
    } catch (err) {
      results.push({ name: raw.name, ok: false, detail: err instanceof Error ? err.message : String(err) });
    }
  }

  await app.close();

  const passed = results.filter((r) => r.ok).length;
  const failed = results.length - passed;
  console.log(`\n=== Pruebas results ===`);
  for (const r of results) {
    console.log(`  ${r.ok ? 'PASS' : 'FAIL'}  ${r.name}${r.detail ? ` — ${r.detail}` : ''}`);
  }
  console.log(`\n${passed} passed, ${failed} failed`);
  process.exit(failed === 0 ? 0 : 1);
}

async function waitForTerminal(prisma: PrismaService, id: string, timeoutMs: number): Promise<string> {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    const inv = await prisma.invoice.findUnique({ where: { id } });
    if (inv && (inv.status === 'accepted' || inv.status === 'rejected' || inv.status === 'contingency')) {
      return inv.status;
    }
    await sleep(250);
  }
  throw new Error(`timeout waiting for invoice ${id} to reach terminal state`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
