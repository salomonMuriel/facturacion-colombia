import ExcelJS from 'exceljs';
import type {
  CanonicalInvoice,
  DocumentKind,
} from '@scalia/facturacion-instance/adapter-sdk';
import type { ColumnMap, ExcelWatcherConfig } from './excel-watcher.config.js';

export class ExcelParseError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ExcelParseError';
  }
}

export interface ParsedInvoice {
  canonical?: CanonicalInvoice;
  error?: {
    prefix: string;
    number: number | null;
    reason: string;
    sourceRows: number[];
  };
}

interface RawRow {
  rowNumber: number;
  prefix: string;
  number: number;
  issued_at: string;
  customer_nit: string;
  customer_razon_social: string;
  issuer_nit?: string;
  issuer_razon_social?: string;
  kind?: DocumentKind;
  line_description: string;
  line_quantity: number;
  line_unit_price_cop: number;
  line_iva_percent: number;
}

const KIND_VALUES = new Set<DocumentKind>(['invoice', 'credit_note', 'debit_note']);

export async function parseFile(
  filePath: string,
  config: ExcelWatcherConfig,
): Promise<ParsedInvoice[]> {
  const workbook = new ExcelJS.Workbook();
  try {
    await workbook.xlsx.readFile(filePath);
  } catch (err) {
    throw new ExcelParseError(
      `Could not read XLSX file: ${err instanceof Error ? err.message : String(err)}`,
    );
  }

  const sheet = config.sheet
    ? workbook.getWorksheet(config.sheet)
    : workbook.worksheets[0];
  if (!sheet) {
    throw new ExcelParseError(
      `Sheet '${config.sheet ?? '(first)'}' not found in workbook (sheets: ${workbook.worksheets.map((w) => w.name).join(', ')}).`,
    );
  }

  const rawRows: RawRow[] = [];
  const rowErrors: ParsedInvoice[] = [];

  const lastRow = sheet.actualRowCount;
  for (let rowIdx = config.dataStartRow; rowIdx <= lastRow; rowIdx++) {
    const excelRow = sheet.getRow(rowIdx);
    if (!hasAnyValue(excelRow, config.columnMap)) continue;

    const result = extractRow(excelRow, rowIdx, config);
    if ('error' in result) {
      rowErrors.push({
        error: {
          prefix: result.error.prefix,
          number: result.error.number,
          reason: result.error.reason,
          sourceRows: [rowIdx],
        },
      });
    } else {
      rawRows.push(result.row);
    }
  }

  const groups = new Map<string, RawRow[]>();
  const groupOrder: string[] = [];
  for (const row of rawRows) {
    const key = `${row.prefix}::${row.number}`;
    if (!groups.has(key)) {
      groups.set(key, []);
      groupOrder.push(key);
    }
    groups.get(key)!.push(row);
  }

  const invoices: ParsedInvoice[] = [];
  for (const key of groupOrder) {
    const rows = groups.get(key)!;
    invoices.push(buildInvoice(rows, config));
  }

  return [...invoices, ...rowErrors];
}

function hasAnyValue(row: ExcelJS.Row, map: ColumnMap): boolean {
  for (const col of Object.values(map)) {
    if (!col) continue;
    const v = row.getCell(col).value;
    if (v !== null && v !== undefined && v !== '') return true;
  }
  return false;
}

function extractRow(
  row: ExcelJS.Row,
  rowNumber: number,
  config: ExcelWatcherConfig,
):
  | { row: RawRow }
  | { error: { prefix: string; number: number | null; reason: string } } {
  const map = config.columnMap;

  const prefix = readString(row, map.prefix);
  const numberRaw = readNumber(row, map.number);
  const issuedAt = readDate(row, map.issued_at);
  const customerNit = readString(row, map.customer_nit);
  const customerRazonSocial = readString(row, map.customer_razon_social);
  const issuerNit = map.issuer_nit
    ? readOptionalString(row, map.issuer_nit) ?? config.defaultIssuerNit
    : config.defaultIssuerNit;
  const issuerRazonSocial = map.issuer_razon_social
    ? readOptionalString(row, map.issuer_razon_social) ?? config.defaultIssuerRazonSocial
    : config.defaultIssuerRazonSocial;
  const kindRaw = map.kind ? readOptionalString(row, map.kind) : undefined;
  const lineDescription = readString(row, map.line_description);
  const lineQuantity = readNumber(row, map.line_quantity);
  const lineUnitPrice = readNumber(row, map.line_unit_price_cop);
  const lineIva = map.line_iva_percent
    ? readOptionalNumber(row, map.line_iva_percent) ?? 0
    : 0;

  const errors: string[] = [];
  if (!prefix) errors.push(`row ${rowNumber}: prefix is empty (column ${map.prefix})`);
  if (numberRaw === null) errors.push(`row ${rowNumber}: number is empty or non-numeric (column ${map.number})`);
  if (!issuedAt) errors.push(`row ${rowNumber}: issued_at is empty or unparseable (column ${map.issued_at})`);
  if (!customerNit) errors.push(`row ${rowNumber}: customer_nit is empty (column ${map.customer_nit})`);
  if (!customerRazonSocial) errors.push(`row ${rowNumber}: customer_razon_social is empty (column ${map.customer_razon_social})`);
  if (!issuerNit) errors.push(`row ${rowNumber}: issuer_nit could not be resolved (no column mapping or env default)`);
  if (!issuerRazonSocial) errors.push(`row ${rowNumber}: issuer_razon_social could not be resolved`);
  if (!lineDescription) errors.push(`row ${rowNumber}: line_description is empty (column ${map.line_description})`);
  if (lineQuantity === null) errors.push(`row ${rowNumber}: line_quantity is empty or non-numeric (column ${map.line_quantity})`);
  if (lineUnitPrice === null) errors.push(`row ${rowNumber}: line_unit_price_cop is empty or non-numeric (column ${map.line_unit_price_cop})`);

  let kind: DocumentKind | undefined;
  if (kindRaw) {
    if (!KIND_VALUES.has(kindRaw as DocumentKind)) {
      errors.push(`row ${rowNumber}: kind '${kindRaw}' is not one of invoice|credit_note|debit_note (column ${map.kind})`);
    } else {
      kind = kindRaw as DocumentKind;
    }
  }

  if (errors.length > 0) {
    return {
      error: {
        prefix: prefix ?? '',
        number: numberRaw,
        reason: errors.join('; '),
      },
    };
  }

  return {
    row: {
      rowNumber,
      prefix: prefix!,
      number: numberRaw!,
      issued_at: issuedAt!,
      customer_nit: customerNit!,
      customer_razon_social: customerRazonSocial!,
      issuer_nit: issuerNit!,
      issuer_razon_social: issuerRazonSocial!,
      ...(kind ? { kind } : {}),
      line_description: lineDescription!,
      line_quantity: lineQuantity!,
      line_unit_price_cop: lineUnitPrice!,
      line_iva_percent: lineIva,
    },
  };
}

function buildInvoice(rows: RawRow[], config: ExcelWatcherConfig): ParsedInvoice {
  const head = rows[0]!;
  const sourceRows = rows.map((r) => r.rowNumber);

  for (const r of rows.slice(1)) {
    const mismatches: string[] = [];
    if (r.issued_at !== head.issued_at) mismatches.push('issued_at');
    if (r.customer_nit !== head.customer_nit) mismatches.push('customer_nit');
    if (r.customer_razon_social !== head.customer_razon_social) mismatches.push('customer_razon_social');
    if (r.issuer_nit !== head.issuer_nit) mismatches.push('issuer_nit');
    if (r.issuer_razon_social !== head.issuer_razon_social) mismatches.push('issuer_razon_social');
    if ((r.kind ?? config.defaultKind) !== (head.kind ?? config.defaultKind)) mismatches.push('kind');
    if (mismatches.length > 0) {
      return {
        error: {
          prefix: head.prefix,
          number: head.number,
          reason: `multi-line invoice header mismatch on rows ${sourceRows.join(',')}: ${mismatches.join(', ')} differ from row ${head.rowNumber}`,
          sourceRows,
        },
      };
    }
  }

  const lines = rows.map((r) => ({
    description: r.line_description,
    quantity: r.line_quantity,
    unit_price_cop: r.line_unit_price_cop,
    iva_percent: r.line_iva_percent,
  }));

  const subtotal = round2(lines.reduce((s, l) => s + l.quantity * l.unit_price_cop, 0));
  const iva = round2(
    lines.reduce(
      (s, l) => s + (l.quantity * l.unit_price_cop * l.iva_percent) / 100,
      0,
    ),
  );
  const total = round2(subtotal + iva);

  const canonical: CanonicalInvoice = {
    kind: head.kind ?? config.defaultKind,
    prefix: head.prefix,
    number: head.number,
    issued_at: head.issued_at,
    issuer: { nit: head.issuer_nit!, razon_social: head.issuer_razon_social! },
    customer: { nit: head.customer_nit, razon_social: head.customer_razon_social },
    lines,
    totals: { subtotal_cop: subtotal, iva_cop: iva, total_cop: total },
  };

  return { canonical };
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

function readString(row: ExcelJS.Row, col: string): string | null {
  const v = readOptionalString(row, col);
  return v && v.length > 0 ? v : null;
}

function readOptionalString(row: ExcelJS.Row, col: string): string | undefined {
  const v = row.getCell(col).value;
  if (v === null || v === undefined) return undefined;
  if (typeof v === 'string') return v.trim();
  if (typeof v === 'number' || typeof v === 'boolean') return String(v);
  if (v instanceof Date) return v.toISOString();
  if (typeof v === 'object' && 'text' in v && typeof v.text === 'string') return v.text.trim();
  if (typeof v === 'object' && 'result' in v) {
    const r = (v as { result?: unknown }).result;
    if (typeof r === 'string') return r.trim();
    if (typeof r === 'number') return String(r);
  }
  return String(v).trim();
}

function readNumber(row: ExcelJS.Row, col: string): number | null {
  const v = readOptionalNumber(row, col);
  return v === undefined ? null : v;
}

function readOptionalNumber(row: ExcelJS.Row, col: string): number | undefined {
  const v = row.getCell(col).value;
  if (v === null || v === undefined || v === '') return undefined;
  if (typeof v === 'number') return v;
  if (typeof v === 'string') {
    const n = Number(v.replace(/,/g, '').trim());
    return Number.isFinite(n) ? n : undefined;
  }
  if (typeof v === 'object' && 'result' in v) {
    const r = (v as { result?: unknown }).result;
    if (typeof r === 'number') return r;
  }
  return undefined;
}

function readDate(row: ExcelJS.Row, col: string): string | null {
  const v = row.getCell(col).value;
  if (v === null || v === undefined || v === '') return null;
  if (v instanceof Date) return v.toISOString();
  if (typeof v === 'string') {
    const d = new Date(v);
    return Number.isNaN(d.getTime()) ? null : d.toISOString();
  }
  if (typeof v === 'number') {
    // Excel serial date: days since 1899-12-30 (Excel treats 1900 as a leap year).
    const epoch = Date.UTC(1899, 11, 30);
    const ms = epoch + v * 86_400_000;
    const d = new Date(ms);
    return Number.isNaN(d.getTime()) ? null : d.toISOString();
  }
  return null;
}
