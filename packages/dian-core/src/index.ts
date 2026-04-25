/**
 * @scalia/dian-core — STUB
 *
 * This file is a placeholder. Real implementations land later, on a separate
 * timeline from the facturacion-colombia skill. The skill's templates compile
 * against these interfaces; nothing here actually talks to DIAN.
 *
 * The public surface intentionally mirrors `dian-sdk-node` (lopezsoft/ubl21dian)
 * closely. If our own build hits an unexpected blocker, the skill can
 * temporarily depend on dian-sdk-node without changing the templates.
 *
 * Build references and architectural notes:
 *   skills/facturacion-colombia/reference/dian-core-references.md
 */

const NOT_IMPLEMENTED =
  '@scalia/dian-core: not implemented in skill scope; this is a stub for skill template typechecking';

// ---------------------------------------------------------------------------
// Configuration
// ---------------------------------------------------------------------------

export interface CertificateConfig {
  /** Path to the .p12 / .pfx file on disk. */
  p12Path: string;
  /** Decryption password. Sourced from .env, never persisted in client.yaml. */
  password: string;
}

export interface SoftwareIdentifier {
  /** Software ID assigned by DIAN at habilitación. */
  id: string;
  /** Software PIN assigned by DIAN at habilitación. */
  pin: string;
}

export interface DianClientConfig {
  certificate: CertificateConfig;
  environment: 'habilitacion' | 'produccion';
  software: SoftwareIdentifier;
  /** Set de pruebas test-set ID; present only when environment=habilitacion. */
  testSetId?: string;
}

// ---------------------------------------------------------------------------
// Canonical input shapes (skill templates produce these)
//
// These interfaces are intentionally sparse at the stub stage. Real schemas
// per Anexo Técnico 1.9 land alongside the dian-core implementation.
// ---------------------------------------------------------------------------

export interface UblInvoiceInput {
  /** Document key fields (issuer, customer, lines, taxes, totals, etc.). */
  [field: string]: unknown;
}

export interface UblCreditNoteInput {
  [field: string]: unknown;
}

export interface UblDebitNoteInput {
  [field: string]: unknown;
}

// ---------------------------------------------------------------------------
// DIAN response shapes
// ---------------------------------------------------------------------------

export type DianStatus = 'accepted' | 'rejected' | 'in_process';

export interface DianMessage {
  code: string;
  description: string;
}

export interface DianSubmitResult {
  cufe: string;
  status: DianStatus;
  /** Returned by Async submissions; absent for Sync. */
  trackId?: string;
  /** Full XML response from DIAN, untouched. */
  dianResponseRaw: string;
  dianMessages: DianMessage[];
}

export interface DianStatusResult {
  trackId: string;
  status: DianStatus;
  cufe?: string;
  dianResponseRaw: string;
  dianMessages: DianMessage[];
}

// ---------------------------------------------------------------------------
// Facade — DIAN operations
// ---------------------------------------------------------------------------

export class DianClient {
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  constructor(private readonly config: DianClientConfig) {}

  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  async sendBillSync(_signedXml: string): Promise<DianSubmitResult> {
    throw new Error(NOT_IMPLEMENTED);
  }

  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  async sendBillAsync(_signedXml: string): Promise<DianSubmitResult> {
    throw new Error(NOT_IMPLEMENTED);
  }

  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  async getStatus(_trackId: string): Promise<DianStatusResult> {
    throw new Error(NOT_IMPLEMENTED);
  }

  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  async sendTestSetAsync(_signedXml: string): Promise<DianSubmitResult> {
    throw new Error(NOT_IMPLEMENTED);
  }
}

// ---------------------------------------------------------------------------
// UBL 2.1 builder
// ---------------------------------------------------------------------------

export class UblBuilder {
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  buildInvoice(_input: UblInvoiceInput): string {
    throw new Error(NOT_IMPLEMENTED);
  }

  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  buildCreditNote(_input: UblCreditNoteInput): string {
    throw new Error(NOT_IMPLEMENTED);
  }

  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  buildDebitNote(_input: UblDebitNoteInput): string {
    throw new Error(NOT_IMPLEMENTED);
  }
}

// ---------------------------------------------------------------------------
// XAdES-EPES signer
//
// Implementation note (not part of the public contract): real signing will
// likely use a Java helper subprocess. The interface deliberately hides this
// so dian-core can change strategy without breaking consumers.
// ---------------------------------------------------------------------------

export class XadesSigner {
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  constructor(private readonly certificate: CertificateConfig) {}

  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  async sign(_xml: string): Promise<string> {
    throw new Error(NOT_IMPLEMENTED);
  }
}

// ---------------------------------------------------------------------------
// Separable concerns
// ---------------------------------------------------------------------------

export class CufeGenerator {
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  compute(_input: UblInvoiceInput, _software: SoftwareIdentifier): string {
    throw new Error(NOT_IMPLEMENTED);
  }

  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  verify(_input: UblInvoiceInput, _dianResponse: DianSubmitResult): boolean {
    throw new Error(NOT_IMPLEMENTED);
  }
}

export class PdfRenderer {
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  async render(_signedXml: string, _dianResponse: DianSubmitResult): Promise<Uint8Array> {
    throw new Error(NOT_IMPLEMENTED);
  }
}

// ---------------------------------------------------------------------------
// Package metadata
// ---------------------------------------------------------------------------

export const DIAN_CORE_VERSION = '0.0.0';
export const ANEXO_TECNICO_VERSION = '1.9' as const;
