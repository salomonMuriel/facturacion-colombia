import {
  BadRequestException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { createHmac, randomUUID } from 'node:crypto';
import { Prisma, type Invoice as PrismaInvoice, type InvoiceStatus } from '@prisma/client';
import { z } from 'zod';
import { DIAN_CORE_VERSION } from '@scalia/dian-core';
import { PrismaService } from '../prisma.service.js';
import { InvoiceService } from '../invoices/invoice.service.js';
import { DIAN_ADAPTER, type DianAdapter } from '../dian/dian.adapter.js';
import { loadEnv } from '../env.js';
import {
  clampLimit,
  decodeCursor,
  encodeCursor,
  InvalidLimitError,
  DEFAULT_LIMIT,
} from './pagination.js';

const SKILL_NAME = 'facturacion-colombia';

const InvoiceListQuerySchema = z.object({
  cursor: z.string().optional(),
  limit: z.unknown().optional(),
  status: z
    .union([z.string(), z.array(z.string())])
    .optional()
    .transform((v) => (v === undefined ? undefined : Array.isArray(v) ? v : [v])),
  from: z.string().datetime().optional(),
  to: z.string().datetime().optional(),
});

const EventListQuerySchema = z.object({
  cursor: z.string().optional(),
  limit: z.unknown().optional(),
  type: z
    .union([z.string(), z.array(z.string())])
    .optional()
    .transform((v) => (v === undefined ? undefined : Array.isArray(v) ? v : [v])),
  since: z.string().datetime().optional(),
});

const WebhookTestSchema = z.object({
  url: z.string().url(),
  secret: z.string().max(256).optional(),
});

@Injectable()
export class ControlPlaneService {
  private readonly env = loadEnv();
  private readonly deployedAt = new Date().toISOString();

  constructor(
    private readonly prisma: PrismaService,
    private readonly invoices: InvoiceService,
    @Inject(DIAN_ADAPTER) private readonly dian: DianAdapter,
  ) {}

  async getHealth() {
    const [dbOk, dianOk] = await Promise.all([
      this.prisma.$queryRawUnsafe<Array<{ '?column?': number }>>('SELECT 1')
        .then(() => true)
        .catch(() => false),
      this.dian.reachable().catch(() => false),
    ]);
    const certValid = this.env.DIAN_CORE_STUB ? true : null;
    const status: 'ok' | 'degraded' | 'down' = !dbOk ? 'down' : dianOk ? 'ok' : 'degraded';
    return {
      status,
      checks: {
        db: dbOk,
        dian_reachable: dianOk,
        cert_valid: certValid ?? false,
      },
    };
  }

  getInfo() {
    return {
      instance_id: this.env.INSTANCE_ID,
      client_nit: this.env.CLIENT_NIT,
      skill_version: this.env.SKILL_VERSION,
      dian_core_version: DIAN_CORE_VERSION,
      deployed_at: this.deployedAt,
      adapter: this.env.ADAPTER,
      mode: this.env.DIAN_MODE,
      installed_skills: [SKILL_NAME],
    };
  }

  async listInvoices(rawQuery: Record<string, unknown>) {
    const query = this.parseQuery(InvoiceListQuerySchema, rawQuery);
    const limit = this.boundLimit(query.limit);

    const where: Prisma.InvoiceWhereInput = {};
    if (query.status?.length) {
      where.status = { in: query.status as InvoiceStatus[] };
    }
    if (query.from || query.to) {
      where.issued_at = {};
      if (query.from) (where.issued_at as Prisma.DateTimeFilter).gte = new Date(query.from);
      if (query.to) (where.issued_at as Prisma.DateTimeFilter).lt = new Date(query.to);
    }
    if (query.cursor) {
      const c = decodeCursor(query.cursor);
      if (!c) throw new BadRequestException('Invalid cursor.');
      const issuedAt = new Date(c.sort_key);
      where.AND = [
        ...(Array.isArray(where.AND) ? where.AND : []),
        {
          OR: [
            { issued_at: { lt: issuedAt } },
            { issued_at: issuedAt, id: { lt: c.id } },
          ],
        },
      ];
    }

    const rows = await this.prisma.invoice.findMany({
      where,
      orderBy: [{ issued_at: 'desc' }, { id: 'desc' }],
      take: limit + 1,
    });
    const hasMore = rows.length > limit;
    const page = hasMore ? rows.slice(0, limit) : rows;
    const last = page[page.length - 1];
    const next_cursor = hasMore && last
      ? encodeCursor({ sort_key: last.issued_at.toISOString(), id: last.id })
      : null;

    return {
      items: page.map((r) => this.toInvoiceSummary(r)),
      next_cursor,
    };
  }

  async getInvoice(id: string) {
    const inv = await this.prisma.invoice.findUnique({
      where: { id },
      include: { status_history: { orderBy: { at: 'asc' } } },
    });
    if (!inv) throw new NotFoundException(`Invoice ${id}`);
    return {
      ...this.toInvoiceSummary(inv),
      canonical: inv.canonical,
      ...(inv.signed_xml
        ? { signed_xml_base64: Buffer.from(inv.signed_xml).toString('base64') }
        : {}),
      ...(inv.pdf ? { pdf_base64: Buffer.from(inv.pdf).toString('base64') } : {}),
      ...(inv.dian_response ? { dian_response: inv.dian_response } : {}),
      status_history: inv.status_history.map((h) => ({
        status: h.status,
        at: h.at.toISOString(),
        ...(h.detail ? { detail: h.detail } : {}),
      })),
    };
  }

  async retryInvoice(id: string, idempotencyKey?: string) {
    const updated = await this.invoices.retry(id, idempotencyKey);
    return this.getInvoice(updated.id);
  }

  async getQueueSnapshot() {
    const grouped = await this.prisma.invoice.groupBy({
      by: ['status'],
      _count: { _all: true },
      _min: { issued_at: true },
    });
    const counts = {
      pending: 0,
      signing: 0,
      submitting: 0,
      failed: 0,
      contingency: 0,
    };
    let oldest: Date | null = null;
    for (const g of grouped) {
      switch (g.status) {
        case 'draft':
          counts.pending = g._count._all;
          break;
        case 'signed':
          counts.submitting += g._count._all;
          break;
        case 'submitted':
          counts.submitting += g._count._all;
          break;
        case 'rejected':
          counts.failed = g._count._all;
          break;
        case 'contingency':
          counts.contingency = g._count._all;
          break;
        default:
          break;
      }
      if (g.status !== 'accepted' && g._min.issued_at) {
        if (!oldest || g._min.issued_at < oldest) oldest = g._min.issued_at;
      }
    }
    return {
      counts,
      oldest_pending_seconds: oldest
        ? Math.max(0, Math.floor((Date.now() - oldest.getTime()) / 1000))
        : null,
    };
  }

  async listEvents(rawQuery: Record<string, unknown>) {
    const query = this.parseQuery(EventListQuerySchema, rawQuery);
    const limit = this.boundLimit(query.limit);

    const where: Prisma.EventWhereInput = {};
    if (query.type?.length) where.type = { in: query.type };
    if (query.since) where.occurred_at = { gte: new Date(query.since) };
    if (query.cursor) {
      const c = decodeCursor(query.cursor);
      if (!c) throw new BadRequestException('Invalid cursor.');
      const occurredAt = new Date(c.sort_key);
      where.AND = [
        ...(Array.isArray(where.AND) ? where.AND : []),
        {
          OR: [
            { occurred_at: { lt: occurredAt } },
            { occurred_at: occurredAt, id: { lt: c.id } },
          ],
        },
      ];
    }

    const rows = await this.prisma.event.findMany({
      where,
      orderBy: [{ occurred_at: 'desc' }, { id: 'desc' }],
      take: limit + 1,
    });
    const hasMore = rows.length > limit;
    const page = hasMore ? rows.slice(0, limit) : rows;
    const last = page[page.length - 1];
    const next_cursor = hasMore && last
      ? encodeCursor({ sort_key: last.occurred_at.toISOString(), id: last.id })
      : null;

    return {
      items: page.map((r) => ({
        id: r.id,
        type: r.type,
        occurred_at: r.occurred_at.toISOString(),
        instance_id: r.instance_id,
        payload: r.payload,
      })),
      next_cursor,
    };
  }

  async testWebhook(rawBody: unknown) {
    const body = WebhookTestSchema.parse(rawBody);
    const payload = {
      id: randomUUID(),
      type: 'webhook.test' as const,
      occurred_at: new Date().toISOString(),
      instance_id: this.env.INSTANCE_ID,
      payload: {
        requested_at: new Date().toISOString(),
        message: 'This is a test delivery from the Scalia control plane.',
      },
    };
    const json = JSON.stringify(payload);
    const headers: Record<string, string> = { 'content-type': 'application/json' };
    if (body.secret) {
      headers['x-scalia-signature'] = createHmac('sha256', body.secret).update(json).digest('hex');
    }
    const startedAt = Date.now();
    try {
      const res = await fetch(body.url, {
        method: 'POST',
        headers,
        body: json,
        signal: AbortSignal.timeout(10_000),
      });
      const latency = Date.now() - startedAt;
      return {
        delivered: res.status >= 200 && res.status < 300,
        status_code: res.status,
        attempted_at: new Date(startedAt).toISOString(),
        latency_ms: latency,
      };
    } catch (err) {
      return {
        delivered: false,
        status_code: 0,
        attempted_at: new Date(startedAt).toISOString(),
        latency_ms: Date.now() - startedAt,
        error: err instanceof Error ? err.message : String(err),
      };
    }
  }

  private toInvoiceSummary(r: PrismaInvoice) {
    return {
      id: r.id,
      kind: r.kind,
      prefix: r.prefix,
      number: r.number,
      issued_at: r.issued_at.toISOString(),
      status: r.status,
      ...(r.cufe ? { cufe: r.cufe } : {}),
      customer_nit: r.customer_nit,
      total_cop: Number(r.total_cop),
    };
  }

  private parseQuery<T extends z.ZodTypeAny>(schema: T, raw: Record<string, unknown>): z.infer<T> {
    const parsed = schema.safeParse(raw);
    if (!parsed.success) throw parsed.error;
    return parsed.data;
  }

  private boundLimit(raw: unknown): number {
    try {
      return clampLimit(raw);
    } catch (e) {
      if (e instanceof InvalidLimitError) {
        throw new BadRequestException({
          message: e.message,
          errors: [{ field: 'limit', code: 'out_of_range', message: e.message }],
        });
      }
      throw e;
    }
  }
}
