import { Injectable } from '@nestjs/common';
import { createHash } from 'node:crypto';
import {
  DianClient,
  UblBuilder,
  XadesSigner,
  CufeGenerator,
  PdfRenderer,
  type DianSubmitResult,
} from '@scalia/dian-core';
import type { CanonicalInvoice } from '../canonical.js';

export type { DianSubmitResult };

export interface SignedDocument {
  signedXml: string;
  cufe: string;
}

export interface DianAdapter {
  sign(canonical: CanonicalInvoice): Promise<SignedDocument>;
  submit(signed: SignedDocument): Promise<DianSubmitResult>;
  renderPdf(signedXml: string, response: DianSubmitResult): Promise<Uint8Array>;
  reachable(): Promise<boolean>;
}

export const DIAN_ADAPTER = Symbol.for('DianAdapter');

const STUB_PNG = Buffer.from(
  '89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d49444154789c63000100000005000100' +
    '0d0a2db40000000049454e44ae426082',
  'hex',
);

@Injectable()
export class StubDianAdapter implements DianAdapter {
  async sign(canonical: CanonicalInvoice): Promise<SignedDocument> {
    const payload = JSON.stringify({ canonical, ts: Date.now() });
    const cufe = createHash('sha384').update(payload).digest('hex').slice(0, 96);
    const signedXml =
      `<?xml version="1.0" encoding="UTF-8"?>\n` +
      `<stub-signed-document><cufe>${cufe}</cufe>` +
      `<prefix>${canonical.prefix}</prefix>` +
      `<number>${canonical.number}</number></stub-signed-document>`;
    return { signedXml, cufe };
  }

  async submit(signed: SignedDocument): Promise<DianSubmitResult> {
    return {
      cufe: signed.cufe,
      status: 'accepted',
      dianResponseRaw: '<stub-response status="accepted" />',
      dianMessages: [],
    };
  }

  async renderPdf(): Promise<Uint8Array> {
    return STUB_PNG;
  }

  async reachable(): Promise<boolean> {
    return true;
  }
}

@Injectable()
export class RealDianAdapter implements DianAdapter {
  private readonly client: DianClient;
  private readonly builder = new UblBuilder();
  private readonly signer: XadesSigner;
  private readonly cufeGen = new CufeGenerator();
  private readonly pdf = new PdfRenderer();
  private readonly software: { id: string; pin: string };

  constructor() {
    const cert = {
      p12Path: requireEnv('DIAN_CERT_PATH'),
      password: requireEnv('DIAN_CERT_PASSWORD'),
    };
    this.software = {
      id: requireEnv('DIAN_SOFTWARE_ID'),
      pin: requireEnv('DIAN_SOFTWARE_PIN'),
    };
    const mode = process.env.DIAN_MODE === 'produccion' ? 'produccion' : 'habilitacion';
    this.client = new DianClient({
      certificate: cert,
      environment: mode,
      software: this.software,
      ...(process.env.DIAN_TEST_SET_ID ? { testSetId: process.env.DIAN_TEST_SET_ID } : {}),
    });
    this.signer = new XadesSigner(cert);
  }

  async sign(canonical: CanonicalInvoice): Promise<SignedDocument> {
    const xml =
      canonical.kind === 'credit_note'
        ? this.builder.buildCreditNote(canonical)
        : canonical.kind === 'debit_note'
          ? this.builder.buildDebitNote(canonical)
          : this.builder.buildInvoice(canonical);
    const cufe = this.cufeGen.compute(canonical, this.software);
    const signedXml = await this.signer.sign(xml);
    return { signedXml, cufe };
  }

  async submit(signed: SignedDocument): Promise<DianSubmitResult> {
    const isHabilitacion = process.env.DIAN_MODE !== 'produccion';
    return isHabilitacion && process.env.DIAN_TEST_SET_ID
      ? this.client.sendTestSetAsync(signed.signedXml)
      : this.client.sendBillSync(signed.signedXml);
  }

  async renderPdf(signedXml: string, response: DianSubmitResult): Promise<Uint8Array> {
    return this.pdf.render(signedXml, response);
  }

  async reachable(): Promise<boolean> {
    try {
      await this.client.getStatus('reachability-probe');
      return true;
    } catch {
      return false;
    }
  }
}

function requireEnv(name: string): string {
  const v = process.env[name];
  if (!v || v.length === 0) {
    throw new Error(
      `RealDianAdapter requires env var ${name}. Set DIAN_CORE_STUB=true to use the stub adapter instead.`,
    );
  }
  return v;
}
