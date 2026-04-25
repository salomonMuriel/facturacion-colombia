import {
  Inject,
  Injectable,
  Logger,
  NotFoundException,
  OnApplicationBootstrap,
} from '@nestjs/common';
import { Prisma, type Invoice, type InvoiceStatus } from '@prisma/client';
import { PrismaService } from '../prisma.service.js';
import { EventsService } from '../events.service.js';
import {
  QUEUE_INVOICE_SIGN,
  QUEUE_INVOICE_SUBMIT,
  QueueService,
  type InvoiceJobData,
} from '../queue.service.js';
import {
  DIAN_ADAPTER,
  type DianAdapter,
} from '../dian/dian.adapter.js';
import {
  CanonicalInvoiceSchema,
  type CanonicalInvoice,
} from '../canonical.js';
import { InvoiceNotRetryableError } from '../common/problem.filter.js';
import { canTransition, retryableStatuses } from './invoice-state.js';

@Injectable()
export class InvoiceService implements OnApplicationBootstrap {
  private readonly logger = new Logger(InvoiceService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly queue: QueueService,
    private readonly events: EventsService,
    @Inject(DIAN_ADAPTER) private readonly dian: DianAdapter,
  ) {}

  async onApplicationBootstrap() {
    await this.queue.work(QUEUE_INVOICE_SIGN, async (data) => this.handleSign(data));
    await this.queue.work(QUEUE_INVOICE_SUBMIT, async (data) => this.handleSubmit(data));
  }

  async ingest(input: CanonicalInvoice): Promise<{ id: string }> {
    const canonical = CanonicalInvoiceSchema.parse(input);
    const created = await this.prisma.$transaction(async (tx) => {
      const inv = await tx.invoice.create({
        data: {
          kind: canonical.kind,
          prefix: canonical.prefix,
          number: canonical.number,
          issued_at: new Date(canonical.issued_at),
          status: 'draft',
          customer_nit: canonical.customer.nit,
          total_cop: new Prisma.Decimal(canonical.totals.total_cop),
          canonical: canonical as unknown as Prisma.InputJsonValue,
        },
      });
      await tx.invoiceStatusHistory.create({
        data: { invoice_id: inv.id, status: 'draft' },
      });
      return inv;
    });
    await this.queue.send(QUEUE_INVOICE_SIGN, { invoiceId: created.id });
    return { id: created.id };
  }

  async retry(id: string, idempotencyKey?: string): Promise<Invoice> {
    if (idempotencyKey) {
      const cached = await this.prisma.idempotencyKey.findUnique({
        where: { scope_key: { scope: `invoice.retry:${id}`, key: idempotencyKey } },
      });
      if (cached && cached.expires_at > new Date()) {
        return cached.response as unknown as Invoice;
      }
      await this.reapExpiredIdempotency();
    }

    const invoice = await this.requireInvoice(id);
    if (invoice.status === 'accepted') {
      return this.cacheRetryResult(id, idempotencyKey, invoice);
    }
    if (!retryableStatuses.has(invoice.status)) {
      throw new InvoiceNotRetryableError(invoice.status);
    }
    await this.queue.send(QUEUE_INVOICE_SUBMIT, { invoiceId: id });
    return this.cacheRetryResult(id, idempotencyKey, invoice);
  }

  async transition(id: string, to: InvoiceStatus, detail?: string): Promise<Invoice> {
    return this.prisma.$transaction(async (tx) => {
      const current = await tx.invoice.findUnique({ where: { id } });
      if (!current) throw new NotFoundException(`Invoice ${id}`);
      if (!canTransition[current.status].includes(to)) {
        throw new Error(
          `Illegal transition ${current.status} → ${to} for invoice ${id}`,
        );
      }
      const updated = await tx.invoice.update({ where: { id }, data: { status: to } });
      await tx.invoiceStatusHistory.create({
        data: { invoice_id: id, status: to, detail: detail ?? null },
      });
      return updated;
    });
  }

  private async handleSign({ invoiceId }: InvoiceJobData): Promise<void> {
    const invoice = await this.requireInvoice(invoiceId);
    if (invoice.status !== 'draft') {
      this.logger.warn({ invoiceId, status: invoice.status }, 'sign skipped: not draft');
      return;
    }
    const canonical = invoice.canonical as unknown as CanonicalInvoice;
    const signed = await this.dian.sign(canonical);
    await this.prisma.$transaction(async (tx) => {
      await tx.invoice.update({
        where: { id: invoiceId },
        data: {
          status: 'signed',
          cufe: signed.cufe,
          signed_xml: Buffer.from(signed.signedXml, 'utf8'),
        },
      });
      await tx.invoiceStatusHistory.create({
        data: { invoice_id: invoiceId, status: 'signed' },
      });
    });
    await this.queue.send(QUEUE_INVOICE_SUBMIT, { invoiceId });
  }

  private async handleSubmit({ invoiceId }: InvoiceJobData): Promise<void> {
    const invoice = await this.requireInvoice(invoiceId);
    if (!invoice.signed_xml || !invoice.cufe) {
      this.logger.warn({ invoiceId }, 'submit skipped: missing signed XML or CUFE');
      return;
    }
    if (invoice.status === 'accepted') return;

    const signed = {
      signedXml: Buffer.from(invoice.signed_xml).toString('utf8'),
      cufe: invoice.cufe,
    };
    const result = await this.dian.submit(signed);
    const newStatus: InvoiceStatus =
      result.status === 'accepted' ? 'accepted' : result.status === 'rejected' ? 'rejected' : 'submitted';

    let pdfBytes: Uint8Array | null = null;
    if (newStatus === 'accepted') {
      pdfBytes = await this.dian.renderPdf(signed.signedXml, result);
    }

    await this.prisma.$transaction(async (tx) => {
      await tx.invoice.update({
        where: { id: invoiceId },
        data: {
          status: newStatus,
          dian_response: result as unknown as Prisma.InputJsonValue,
          ...(pdfBytes ? { pdf: Buffer.from(pdfBytes) } : {}),
        },
      });
      await tx.invoiceStatusHistory.create({
        data: {
          invoice_id: invoiceId,
          status: newStatus,
          detail: result.dianMessages[0]?.description ?? null,
        },
      });
    });

    if (newStatus === 'accepted') {
      await this.events.emit('invoice.accepted', {
        invoice_id: invoiceId,
        cufe: signed.cufe,
        prefix: invoice.prefix,
        number: invoice.number,
        accepted_at: new Date().toISOString(),
      });
    } else if (newStatus === 'rejected') {
      await this.events.emit('invoice.rejected', {
        invoice_id: invoiceId,
        reason_code: result.dianMessages[0]?.code ?? 'unknown',
        reason_message: result.dianMessages[0]?.description ?? 'Rejected by DIAN',
        rejected_at: new Date().toISOString(),
      });
    }
  }

  private async requireInvoice(id: string): Promise<Invoice> {
    const inv = await this.prisma.invoice.findUnique({ where: { id } });
    if (!inv) throw new NotFoundException(`Invoice ${id}`);
    return inv;
  }

  private async cacheRetryResult(
    id: string,
    idempotencyKey: string | undefined,
    invoice: Invoice,
  ): Promise<Invoice> {
    if (!idempotencyKey) return invoice;
    const expires = new Date(Date.now() + 24 * 60 * 60 * 1000);
    await this.prisma.idempotencyKey.upsert({
      where: { scope_key: { scope: `invoice.retry:${id}`, key: idempotencyKey } },
      update: { response: invoice as unknown as Prisma.InputJsonValue, expires_at: expires },
      create: {
        scope: `invoice.retry:${id}`,
        key: idempotencyKey,
        response: invoice as unknown as Prisma.InputJsonValue,
        expires_at: expires,
      },
    });
    return invoice;
  }

  private async reapExpiredIdempotency(): Promise<void> {
    await this.prisma.idempotencyKey.deleteMany({
      where: { expires_at: { lt: new Date() } },
    });
  }
}
