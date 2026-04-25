import { z } from 'zod';

const ColumnLetterSchema = z
  .string()
  .regex(/^[A-Z]+$/, 'Column letters must be uppercase A–Z (e.g. "A", "AB").');

export const ColumnMapSchema = z.object({
  prefix: ColumnLetterSchema,
  number: ColumnLetterSchema,
  issued_at: ColumnLetterSchema,
  customer_nit: ColumnLetterSchema,
  customer_razon_social: ColumnLetterSchema,
  issuer_nit: ColumnLetterSchema.optional(),
  issuer_razon_social: ColumnLetterSchema.optional(),
  kind: ColumnLetterSchema.optional(),
  line_description: ColumnLetterSchema,
  line_quantity: ColumnLetterSchema,
  line_unit_price_cop: ColumnLetterSchema,
  line_iva_percent: ColumnLetterSchema.optional(),
});

export type ColumnMap = z.infer<typeof ColumnMapSchema>;

export const DEFAULT_COLUMN_MAP: ColumnMap = {
  prefix: 'A',
  number: 'B',
  issued_at: 'C',
  customer_nit: 'D',
  customer_razon_social: 'E',
  issuer_nit: 'F',
  issuer_razon_social: 'G',
  kind: 'H',
  line_description: 'I',
  line_quantity: 'J',
  line_unit_price_cop: 'K',
  line_iva_percent: 'L',
};

export const EnvSchema = z.object({
  EXCEL_WATCHER_DIR: z.string().min(1),
  EXCEL_WATCHER_POLL_MS: z.coerce.number().int().positive().default(30_000),
  EXCEL_WATCHER_STABLE_POLLS: z.coerce.number().int().positive().default(2),
  EXCEL_WATCHER_COLUMN_MAP: z.string().optional(),
  EXCEL_WATCHER_HEADER_ROW: z.coerce.number().int().nonnegative().default(1),
  EXCEL_WATCHER_DATA_START_ROW: z.coerce.number().int().positive().default(2),
  EXCEL_WATCHER_SHEET: z.string().optional(),
  EXCEL_WATCHER_ISSUER_NIT: z.string().optional(),
  EXCEL_WATCHER_ISSUER_RAZON_SOCIAL: z.string().optional(),
  EXCEL_WATCHER_DEFAULT_KIND: z.enum(['invoice', 'credit_note', 'debit_note']).optional(),
});

export interface ExcelWatcherConfig {
  dir: string;
  pollMs: number;
  stablePolls: number;
  columnMap: ColumnMap;
  headerRow: number;
  dataStartRow: number;
  sheet?: string;
  defaultIssuerNit?: string;
  defaultIssuerRazonSocial?: string;
  defaultKind: 'invoice' | 'credit_note' | 'debit_note';
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): ExcelWatcherConfig {
  const parsed = EnvSchema.safeParse(env);
  if (!parsed.success) {
    const detail = parsed.error.issues
      .map((i) => `  ${i.path.join('.')}: ${i.message}`)
      .join('\n');
    throw new Error(`Invalid excel-watcher environment:\n${detail}`);
  }

  let columnMap: ColumnMap = DEFAULT_COLUMN_MAP;
  if (parsed.data.EXCEL_WATCHER_COLUMN_MAP) {
    let raw: unknown;
    try {
      raw = JSON.parse(parsed.data.EXCEL_WATCHER_COLUMN_MAP);
    } catch (e) {
      throw new Error(
        `EXCEL_WATCHER_COLUMN_MAP is not valid JSON: ${e instanceof Error ? e.message : String(e)}`,
      );
    }
    const map = ColumnMapSchema.safeParse(raw);
    if (!map.success) {
      const detail = map.error.issues
        .map((i) => `  ${i.path.join('.')}: ${i.message}`)
        .join('\n');
      throw new Error(`EXCEL_WATCHER_COLUMN_MAP failed validation:\n${detail}`);
    }
    columnMap = map.data;
  }

  if (!columnMap.issuer_nit && !parsed.data.EXCEL_WATCHER_ISSUER_NIT) {
    throw new Error(
      'excel-watcher: column_map.issuer_nit is omitted, so EXCEL_WATCHER_ISSUER_NIT must be set.',
    );
  }
  if (!columnMap.issuer_razon_social && !parsed.data.EXCEL_WATCHER_ISSUER_RAZON_SOCIAL) {
    throw new Error(
      'excel-watcher: column_map.issuer_razon_social is omitted, so EXCEL_WATCHER_ISSUER_RAZON_SOCIAL must be set.',
    );
  }

  return {
    dir: parsed.data.EXCEL_WATCHER_DIR,
    pollMs: parsed.data.EXCEL_WATCHER_POLL_MS,
    stablePolls: parsed.data.EXCEL_WATCHER_STABLE_POLLS,
    columnMap,
    headerRow: parsed.data.EXCEL_WATCHER_HEADER_ROW,
    dataStartRow: parsed.data.EXCEL_WATCHER_DATA_START_ROW,
    ...(parsed.data.EXCEL_WATCHER_SHEET ? { sheet: parsed.data.EXCEL_WATCHER_SHEET } : {}),
    ...(parsed.data.EXCEL_WATCHER_ISSUER_NIT
      ? { defaultIssuerNit: parsed.data.EXCEL_WATCHER_ISSUER_NIT }
      : {}),
    ...(parsed.data.EXCEL_WATCHER_ISSUER_RAZON_SOCIAL
      ? { defaultIssuerRazonSocial: parsed.data.EXCEL_WATCHER_ISSUER_RAZON_SOCIAL }
      : {}),
    defaultKind: parsed.data.EXCEL_WATCHER_DEFAULT_KIND ?? 'invoice',
  };
}

// ---- Generate-time YAML schema (consumed by skill generator, not by chassis runtime) ----
//
// Validates the `origen_facturas.excel_watcher` sub-block of a client.yaml.
// `yamlConfigToEnv` projects the parsed YAML into the `EXCEL_WATCHER_*` env
// vars defined by `EnvSchema` above.

export const YamlConfigSchema = z
  .object({
    dir: z
      .string()
      .min(1)
      .refine((v) => v.startsWith('/'), {
        message: 'excel_watcher.dir must be an absolute path (start with "/").',
      }),
    poll_ms: z.number().int().positive().optional(),
    stable_polls: z.number().int().positive().optional(),
    column_map: ColumnMapSchema.optional(),
    header_row: z.number().int().nonnegative().optional(),
    data_start_row: z.number().int().positive().optional(),
    sheet: z.string().min(1).optional(),
    issuer_nit: z.string().min(1).optional(),
    issuer_razon_social: z.string().min(1).optional(),
    default_kind: z.enum(['invoice', 'credit_note', 'debit_note']).optional(),
  })
  .refine(
    (cfg) => (cfg.column_map?.issuer_nit ? true : Boolean(cfg.issuer_nit)),
    {
      message:
        'excel_watcher.issuer_nit is required when column_map.issuer_nit is omitted.',
      path: ['issuer_nit'],
    },
  )
  .refine(
    (cfg) =>
      cfg.column_map?.issuer_razon_social ? true : Boolean(cfg.issuer_razon_social),
    {
      message:
        'excel_watcher.issuer_razon_social is required when column_map.issuer_razon_social is omitted.',
      path: ['issuer_razon_social'],
    },
  );

export type YamlConfig = z.infer<typeof YamlConfigSchema>;

export function yamlConfigToEnv(yaml: YamlConfig): Record<string, string> {
  const env: Record<string, string> = {
    EXCEL_WATCHER_DIR: yaml.dir,
  };
  if (yaml.poll_ms !== undefined) env.EXCEL_WATCHER_POLL_MS = String(yaml.poll_ms);
  if (yaml.stable_polls !== undefined)
    env.EXCEL_WATCHER_STABLE_POLLS = String(yaml.stable_polls);
  if (yaml.column_map) env.EXCEL_WATCHER_COLUMN_MAP = JSON.stringify(yaml.column_map);
  if (yaml.header_row !== undefined)
    env.EXCEL_WATCHER_HEADER_ROW = String(yaml.header_row);
  if (yaml.data_start_row !== undefined)
    env.EXCEL_WATCHER_DATA_START_ROW = String(yaml.data_start_row);
  if (yaml.sheet) env.EXCEL_WATCHER_SHEET = yaml.sheet;
  if (yaml.issuer_nit) env.EXCEL_WATCHER_ISSUER_NIT = yaml.issuer_nit;
  if (yaml.issuer_razon_social)
    env.EXCEL_WATCHER_ISSUER_RAZON_SOCIAL = yaml.issuer_razon_social;
  if (yaml.default_kind) env.EXCEL_WATCHER_DEFAULT_KIND = yaml.default_kind;
  return env;
}
