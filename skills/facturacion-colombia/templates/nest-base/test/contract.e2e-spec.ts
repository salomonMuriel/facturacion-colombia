import 'dotenv/config';
import 'reflect-metadata';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import type { Server } from 'node:http';
import { NestFactory } from '@nestjs/core';
import SwaggerParser from '@apidevtools/swagger-parser';
import AjvImport, { type ValidateFunction } from 'ajv';
import addFormatsImport from 'ajv-formats';
import supertest, { type Response } from 'supertest';
import { AppModule } from '../src/app.module.js';
import { PrismaService } from '../src/prisma.service.js';
import { InvoiceService } from '../src/invoices/invoice.service.js';
import { loadEnv } from '../src/env.js';
import type { CanonicalInvoice } from '../src/canonical.js';

// Ajv 8 ships dual CJS/ESM exports; under NodeNext the default import is callable
// at runtime but TypeScript sees a namespace. Cast through unknown to a usable shape.
type AjvInstance = {
  compile(schema: object): ValidateFunction;
  errorsText(errors?: unknown[] | null): string;
};
type AjvCtor = new (opts?: Record<string, unknown>) => AjvInstance;
type AddFormatsFn = (ajv: AjvInstance, opts?: unknown) => AjvInstance;
const Ajv = AjvImport as unknown as AjvCtor;
const addFormats = addFormatsImport as unknown as AddFormatsFn;

const __dirname = dirname(fileURLToPath(import.meta.url));
const SPEC_PATH = resolve(
  __dirname,
  '../../../reference/control-plane-contract.openapi.yaml',
);

const SAMPLE_CANONICAL: CanonicalInvoice = {
  kind: 'invoice',
  prefix: 'TEST',
  number: 1,
  issued_at: new Date().toISOString(),
  issuer: { nit: '900000000-0', razon_social: 'Test Issuer S.A.S.' },
  customer: { nit: '111111111-1', razon_social: 'Test Customer Ltda.' },
  lines: [{ description: 'item', quantity: 1, unit_price_cop: 100, iva_percent: 19 }],
  totals: { subtotal_cop: 100, iva_cop: 19, total_cop: 119 },
};

interface DerefSpec {
  paths: Record<string, Record<string, OperationObject>>;
}
interface OperationObject {
  responses: Record<string, ResponseObject>;
}
interface ResponseObject {
  content?: Record<string, { schema: object }>;
}

const ajv = addFormats(new Ajv({ strict: false, allErrors: true }));
const validators = new Map<string, ValidateFunction>();

let spec: DerefSpec;

async function main() {
  const env = loadEnv();
  assert.equal(env.DIAN_CORE_STUB, true, 'tests must run with DIAN_CORE_STUB=true');

  spec = (await SwaggerParser.dereference(SPEC_PATH)) as unknown as DerefSpec;

  const app = await NestFactory.create(AppModule, { logger: false });
  await app.init();
  const server = app.getHttpServer() as Server;
  const prisma = app.get(PrismaService);
  await truncate(prisma);

  try {
    await testAuthMissing(server);
    await testAuthWrong(server);
    await testHealth(server);
    await testInfo(server);
    await testEmptyInvoiceList(server);
    await testEmptyEvents(server);
    await testQueueEmpty(server);
    await testInvalidLimit(server);
    const acceptedId = await testFullPipeline(app.get(InvoiceService), prisma, server);
    await testRetryAccepted(server, acceptedId);
    await testRetryNonRetryable(prisma, server);
    await testNotFound(server);
    console.log('\nAll contract checks passed.\n');
  } finally {
    await app.close();
  }
}

function validateResponse(path: string, method: string, status: string, body: unknown) {
  const key = `${method.toUpperCase()} ${path} ${status}`;
  const cached = validators.get(key);
  let validator: ValidateFunction;
  if (cached) {
    validator = cached;
  } else {
    const schema = spec.paths[path]?.[method]?.responses[status]?.content?.['application/json']?.schema;
    if (!schema) throw new Error(`No schema for ${key}`);
    validator = ajv.compile(schema) as ValidateFunction;
    validators.set(key, validator);
  }
  if (!validator(body)) {
    throw new Error(`${key}: ${ajv.errorsText(validator.errors)}`);
  }
}

function authed(req: supertest.Test): supertest.Test {
  return req.set('X-Control-Plane-Key', loadEnv().CONTROL_PLANE_API_KEY);
}

function assertHeaders(res: Response) {
  assert.match(res.headers['x-request-id'] ?? '', /.+/);
  assert.match(res.headers['x-instance-id'] ?? '', /.+/);
}

async function truncate(prisma: PrismaService) {
  await prisma.$executeRawUnsafe(
    'TRUNCATE TABLE "InvoiceStatusHistory", "Invoice", "Event", "IdempotencyKey" RESTART IDENTITY CASCADE',
  );
}

async function testAuthMissing(server: Server) {
  const res = await supertest(server).get('/cp/v1/health');
  assert.equal(res.status, 401);
  assert.equal((res.body as { code: string }).code, 'unauthorized');
  assert.ok(res.headers['content-type']?.startsWith('application/problem+json'));
}

async function testAuthWrong(server: Server) {
  const res = await supertest(server).get('/cp/v1/health').set('X-Control-Plane-Key', 'nope');
  assert.equal(res.status, 401);
  assert.equal((res.body as { code: string }).code, 'unauthorized');
}

async function testHealth(server: Server) {
  const res = await authed(supertest(server).get('/cp/v1/health'));
  assert.equal(res.status, 200);
  assertHeaders(res);
  validateResponse('/health', 'get', '200', res.body);
  assert.equal((res.body as { checks: { db: boolean } }).checks.db, true);
}

async function testInfo(server: Server) {
  const res = await authed(supertest(server).get('/cp/v1/info'));
  assert.equal(res.status, 200);
  assertHeaders(res);
  validateResponse('/info', 'get', '200', res.body);
  const body = res.body as { installed_skills: string[]; mode: string };
  assert.deepEqual(body.installed_skills, ['facturacion-colombia']);
  assert.equal(body.mode, 'pruebas');
}

async function testEmptyInvoiceList(server: Server) {
  const res = await authed(supertest(server).get('/cp/v1/invoices'));
  assert.equal(res.status, 200);
  validateResponse('/invoices', 'get', '200', res.body);
  assert.deepEqual(res.body, { items: [], next_cursor: null });
}

async function testEmptyEvents(server: Server) {
  const res = await authed(supertest(server).get('/cp/v1/events'));
  assert.equal(res.status, 200);
  validateResponse('/events', 'get', '200', res.body);
}

async function testQueueEmpty(server: Server) {
  const res = await authed(supertest(server).get('/cp/v1/queue'));
  assert.equal(res.status, 200);
  validateResponse('/queue', 'get', '200', res.body);
  assert.equal((res.body as { oldest_pending_seconds: number | null }).oldest_pending_seconds, null);
}

async function testInvalidLimit(server: Server) {
  const res = await authed(supertest(server).get('/cp/v1/invoices?limit=999'));
  assert.equal(res.status, 400);
  const body = res.body as { code: string; errors?: Array<{ field: string }> };
  assert.equal(body.code, 'validation_failed');
  assert.ok(Array.isArray(body.errors));
  assert.equal(body.errors?.[0]?.field, 'limit');
}

async function testFullPipeline(
  invoices: InvoiceService,
  prisma: PrismaService,
  server: Server,
): Promise<string> {
  const { id } = await invoices.ingest(SAMPLE_CANONICAL);
  const status = await waitForTerminal(prisma, id, 30_000);
  assert.equal(status, 'accepted');

  const detail = await authed(supertest(server).get(`/cp/v1/invoices/${id}`));
  assert.equal(detail.status, 200);
  validateResponse('/invoices/{id}', 'get', '200', detail.body);
  const body = detail.body as {
    status: string;
    cufe: string;
    signed_xml_base64: string;
    pdf_base64: string;
    status_history: unknown[];
  };
  assert.equal(body.status, 'accepted');
  assert.ok(body.cufe);
  assert.ok(body.signed_xml_base64);
  assert.ok(body.pdf_base64);
  assert.ok(body.status_history.length >= 3);

  const events = await authed(supertest(server).get('/cp/v1/events'));
  assert.equal(events.status, 200);
  const eventsBody = events.body as { items: Array<{ type: string }> };
  assert.ok(eventsBody.items.some((e) => e.type === 'invoice.accepted'));

  return id;
}

async function testRetryAccepted(server: Server, id: string) {
  const res = await authed(supertest(server).post(`/cp/v1/invoices/${id}/retry`));
  assert.equal(res.status, 202);
  assert.equal((res.body as { status: string }).status, 'accepted');
}

async function testRetryNonRetryable(prisma: PrismaService, server: Server) {
  const draft = await prisma.invoice.create({
    data: {
      kind: 'invoice',
      prefix: 'NRT',
      number: 1,
      issued_at: new Date(),
      status: 'draft',
      customer_nit: '999999999-9',
      total_cop: '100',
      canonical: { kind: 'invoice', prefix: 'NRT', number: 1 } as object,
    },
  });
  await prisma.invoiceStatusHistory.create({ data: { invoice_id: draft.id, status: 'draft' } });
  const res = await authed(supertest(server).post(`/cp/v1/invoices/${draft.id}/retry`));
  assert.equal(res.status, 409);
  assert.equal((res.body as { code: string }).code, 'invoice_not_retryable');
}

async function testNotFound(server: Server) {
  const fakeId = '00000000-0000-4000-8000-000000000000';
  const res = await authed(supertest(server).get(`/cp/v1/invoices/${fakeId}`));
  assert.equal(res.status, 404);
  assert.equal((res.body as { code: string }).code, 'not_found');
}

async function waitForTerminal(prisma: PrismaService, id: string, timeoutMs: number): Promise<string> {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    const inv = await prisma.invoice.findUnique({ where: { id } });
    if (inv && (inv.status === 'accepted' || inv.status === 'rejected' || inv.status === 'contingency')) {
      return inv.status;
    }
    await sleep(150);
  }
  throw new Error(`timeout waiting for invoice ${id}`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
