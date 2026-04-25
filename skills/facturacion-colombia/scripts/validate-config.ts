import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { parse as parseYaml } from 'yaml';
import { z } from 'zod';
import { ADAPTERS, SUPPORTED_ADAPTER_NAMES } from './adapters.js';

// ---------------------------------------------------------------------------
// Top-level zod schema for client.yaml.
//
// Fields the generator actively consumes are validated strictly; informational
// fields are allowed loosely (optional + passthrough on objects). This keeps
// the schema honest about what's load-bearing without making client.yaml
// rigid for fields the chassis ignores at v1.
// ---------------------------------------------------------------------------

const NitSchema = z
  .string()
  .regex(/^\d{6,12}-\d$/, 'NIT must be in the form "<6–12 digits>-<DV>" (e.g., "900123456-7").');

const ClientSectionSchema = z
  .object({
    nit: NitSchema,
    razon_social: z.string().min(1),
    tipo: z.enum(['persona_juridica', 'persona_natural']).optional(),
    regimen: z.enum(['responsable_iva', 'no_responsable_iva']).optional(),
  })
  .passthrough();

const CertificadoSchema = z
  .object({
    archivo: z.string().min(1),
  })
  .passthrough();

const DianSectionSchema = z
  .object({
    certificado: CertificadoSchema.optional(),
  })
  .passthrough();

const OrigenFacturasSchema = z
  .object({
    adapter: z.enum(SUPPORTED_ADAPTER_NAMES as [string, ...string[]], {
      errorMap: () => ({
        message: `Unsupported adapter. Supported: ${SUPPORTED_ADAPTER_NAMES.join(', ')}.`,
      }),
    }),
  })
  .passthrough();

const DeploymentSchema = z
  .object({
    domain: z
      .string()
      .min(1)
      .regex(
        /^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$/i,
        'deployment.domain must be a valid hostname (e.g., "factura.ejemplo.com").',
      ),
    proxy: z.enum(['caddy']).default('caddy'),
    docker: z.boolean().default(true),
  })
  .passthrough();

const DianCoreSchema = z
  .object({
    version: z
      .string()
      .regex(
        /^\d+\.\d+\.\d+(-[A-Za-z0-9.-]+)?$/,
        'dian_core.version must be a semver string (e.g., "0.1.0", "2.1.0-beta.1").',
      ),
  })
  .passthrough();

export const ClientConfigSchema = z
  .object({
    client: ClientSectionSchema,
    dian: DianSectionSchema.optional(),
    origen_facturas: OrigenFacturasSchema,
    deployment: DeploymentSchema,
    dian_core: DianCoreSchema,
  })
  .passthrough();

export type ClientConfig = z.infer<typeof ClientConfigSchema>;

// ---------------------------------------------------------------------------
// NIT verification-digit check (DIAN modulus-11).
// ---------------------------------------------------------------------------

const NIT_WEIGHTS = [3, 7, 13, 17, 19, 23, 29, 37, 41, 43, 47, 53, 59, 67, 71];

export function computeNitDv(digitsOnly: string): number {
  let sum = 0;
  for (let i = 0; i < digitsOnly.length; i++) {
    const digit = Number(digitsOnly[digitsOnly.length - 1 - i]);
    const weight = NIT_WEIGHTS[i];
    if (weight === undefined) {
      throw new Error('NIT exceeds the 15-digit limit supported by the DIAN DV algorithm.');
    }
    sum += digit * weight;
  }
  const mod = sum % 11;
  return mod < 2 ? mod : 11 - mod;
}

export function verifyNitDv(nit: string): { valid: true } | { valid: false; expected: number } {
  const [body, dvRaw] = nit.split('-');
  if (!body || dvRaw === undefined) return { valid: false, expected: NaN };
  const expected = computeNitDv(body);
  return Number(dvRaw) === expected ? { valid: true } : { valid: false, expected };
}

// ---------------------------------------------------------------------------
// Secrets-in-YAML scan (heuristic).
//
// Refuses obvious inline secrets so they can't leak into git history alongside
// the client.yaml. Allows the documented `*_env:` indirection (where the YAML
// names an env var rather than carrying the value).
// ---------------------------------------------------------------------------

const SECRET_KEY_PATTERN = /^(?<indent>\s*)(?<key>[A-Za-z_][A-Za-z0-9_]*)\s*:\s*(?<val>.+)$/;
const SECRETLIKE_KEY = /(password|secret|token|api_key)$/i;

export function scanForInlineSecrets(yamlText: string): string[] {
  const findings: string[] = [];
  const lines = yamlText.split('\n');
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (line === undefined) continue;
    const stripped = line.replace(/#.*$/, '');
    const m = SECRET_KEY_PATTERN.exec(stripped);
    if (!m?.groups) continue;
    const key = m.groups.key ?? '';
    const value = (m.groups.val ?? '').trim().replace(/^["']|["']$/g, '');
    if (!SECRETLIKE_KEY.test(key)) continue;
    if (!value || value === 'null' || value === '~') continue;
    findings.push(
      `Line ${i + 1}: "${key}" looks like an inline secret. Use "${key}_env: <ENV_VAR_NAME>" and put the value in .env instead.`,
    );
  }
  return findings;
}

// ---------------------------------------------------------------------------
// Top-level entry: parse, validate, delegate per-adapter, surface all issues.
// ---------------------------------------------------------------------------

export interface ValidationResult {
  parsed: ClientConfig;
  adapterYaml: unknown;
  adapterName: string;
}

export class ConfigValidationError extends Error {
  constructor(public issues: string[]) {
    super(`client.yaml validation failed:\n${issues.map((i) => `  - ${i}`).join('\n')}`);
    this.name = 'ConfigValidationError';
  }
}

export function validateClientConfig(yamlText: string): ValidationResult {
  const issues: string[] = [];

  let raw: unknown;
  try {
    raw = parseYaml(yamlText);
  } catch (e) {
    throw new ConfigValidationError([`YAML parse error: ${e instanceof Error ? e.message : String(e)}`]);
  }

  issues.push(...scanForInlineSecrets(yamlText));

  const topLevel = ClientConfigSchema.safeParse(raw);
  if (!topLevel.success) {
    for (const i of topLevel.error.issues) {
      issues.push(`${i.path.join('.') || '<root>'}: ${i.message}`);
    }
    throw new ConfigValidationError(issues);
  }
  const parsed = topLevel.data;

  const dv = verifyNitDv(parsed.client.nit);
  if (!dv.valid) {
    issues.push(
      `client.nit: verification digit is invalid (got "${parsed.client.nit.split('-')[1]}", expected "${dv.expected}").`,
    );
  }

  const adapterName = parsed.origen_facturas.adapter;
  const adapter = ADAPTERS[adapterName];
  if (!adapter) {
    // Should be caught by schema enum; defensive.
    issues.push(`origen_facturas.adapter: unsupported "${adapterName}".`);
    throw new ConfigValidationError(issues);
  }

  const adapterBlock = (parsed.origen_facturas as Record<string, unknown>)[adapter.yamlBlockKey];
  if (adapterBlock === undefined) {
    issues.push(
      `origen_facturas.${adapter.yamlBlockKey}: required sub-block missing for adapter "${adapterName}".`,
    );
    throw new ConfigValidationError(issues);
  }

  const adapterParsed = adapter.yamlSchema.safeParse(adapterBlock);
  if (!adapterParsed.success) {
    for (const i of adapterParsed.error.issues) {
      issues.push(`origen_facturas.${adapter.yamlBlockKey}.${i.path.join('.')}: ${i.message}`);
    }
  }

  if (issues.length > 0) throw new ConfigValidationError(issues);

  return {
    parsed,
    adapterYaml: adapterParsed.success ? adapterParsed.data : adapterBlock,
    adapterName,
  };
}

// ---------------------------------------------------------------------------
// CLI: `node validate-config.ts <client.yaml>` — exits 0 on success, 1 on failure.
// ---------------------------------------------------------------------------

const isDirectInvoke =
  import.meta.url === `file://${process.argv[1]}` ||
  (process.argv[1] !== undefined && import.meta.url.endsWith(process.argv[1]));

if (isDirectInvoke) {
  const yamlPath = process.argv[2];
  if (!yamlPath) {
    console.error('usage: validate-config <client.yaml>');
    process.exit(2);
  }
  const text = readFileSync(resolve(process.env.INIT_CWD ?? process.cwd(), yamlPath), 'utf8');
  try {
    const { parsed, adapterName } = validateClientConfig(text);
    console.log(`OK: client.yaml is valid (client=${parsed.client.nit}, adapter=${adapterName}).`);
    process.exit(0);
  } catch (e) {
    if (e instanceof ConfigValidationError) {
      console.error(e.message);
      process.exit(1);
    }
    throw e;
  }
}
