import {
  cpSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomBytes, randomUUID } from 'node:crypto';
import Handlebars from 'handlebars';
import { ADAPTERS, SUPPORTED_ADAPTER_NAMES } from './adapters.js';
import { ConfigValidationError, validateClientConfig } from './validate-config.js';

const SCRIPT_DIR = dirname(fileURLToPath(import.meta.url));
const SKILL_ROOT = resolve(SCRIPT_DIR, '..');
const REPO_ROOT = resolve(SKILL_ROOT, '../..');

const NEST_BASE = join(SKILL_ROOT, 'templates/nest-base');
const DEPLOYMENT_DIR = join(SKILL_ROOT, 'templates/deployment');
const DIAN_CORE_DIR = join(REPO_ROOT, 'packages/dian-core');

// File/dir basenames stripped while copying nest-base into the per-client repo.
// `README.md` is excluded because the per-client repo's README is rendered from
// `templates/runbook.template.md` (the day-2 operational runbook); the chassis
// README is a chassis-author document and not useful to operators.
const NEST_BASE_SKIP = new Set([
  'node_modules',
  'dist',
  '.env',
  '.env.example',
  'test',
  'package-lock.json',
  '.swc',
  'README.md',
]);

// File/dir basenames stripped while vendoring dian-core.
const DIAN_CORE_SKIP = new Set(['node_modules', 'dist', 'test', 'package-lock.json']);

function copyTreeFiltered(src: string, dst: string, skip: Set<string>): void {
  mkdirSync(dst, { recursive: true });
  for (const entry of readdirSync(src, { withFileTypes: true })) {
    if (skip.has(entry.name)) continue;
    const from = join(src, entry.name);
    const to = join(dst, entry.name);
    if (entry.isDirectory()) {
      copyTreeFiltered(from, to, skip);
    } else if (entry.isFile() || entry.isSymbolicLink()) {
      cpSync(from, to);
    }
  }
}

function ensureEmptyDir(dir: string, force: boolean): void {
  if (!existsSync(dir)) {
    mkdirSync(dir, { recursive: true });
    return;
  }
  const entries = readdirSync(dir);
  if (entries.length === 0) return;
  if (!force) {
    throw new Error(
      `Output directory "${dir}" is not empty. Pass --force to overwrite (will delete its contents).`,
    );
  }
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
}

function renderAdapterModule(importPath: string, className: string): string {
  return `import { Module } from '@nestjs/common';
import { ${className} } from '${importPath}';

@Module({
  imports: [${className}],
  exports: [${className}],
})
export class AdapterModule {}
`;
}

function renderPerClientPackageJson(opts: {
  chassisPkg: Record<string, unknown>;
  runtimeDepsToAdd: Record<string, string>;
  dianCoreVersion: string;
  description: string;
}): string {
  const pkg: Record<string, unknown> = JSON.parse(JSON.stringify(opts.chassisPkg));
  pkg.description = opts.description;
  const deps = { ...((pkg.dependencies as Record<string, string>) ?? {}) };
  deps['@scalia/dian-core'] = 'file:./vendor/dian-core';
  for (const [name, version] of Object.entries(opts.runtimeDepsToAdd)) {
    deps[name] = version;
  }
  pkg.dependencies = sortObjectKeys(deps);
  return JSON.stringify(pkg, null, 2) + '\n';
}

function sortObjectKeys<T extends Record<string, unknown>>(obj: T): T {
  return Object.fromEntries(
    Object.entries(obj).sort(([a], [b]) => a.localeCompare(b)),
  ) as T;
}

function renderEnvFile(map: Record<string, string>, comments: Record<string, string>): string {
  const lines: string[] = [];
  for (const key of Object.keys(map)) {
    const comment = comments[key];
    if (comment) lines.push(`# ${comment}`);
    lines.push(`${key}=${map[key]}`);
    lines.push('');
  }
  return lines.join('\n');
}

interface ParsedArgs {
  yamlPath: string;
  outDir: string;
  force: boolean;
}

function parseArgs(argv: string[]): ParsedArgs {
  const positional: string[] = [];
  let force = false;
  for (const a of argv) {
    if (a === '--force' || a === '-f') force = true;
    else if (a.startsWith('-')) throw new Error(`Unknown flag: ${a}`);
    else positional.push(a);
  }
  if (positional.length !== 2) {
    throw new Error('usage: generate <client.yaml> <out-dir> [--force]');
  }
  return { yamlPath: resolve(positional[0]!), outDir: resolve(positional[1]!), force };
}

export interface GenerateResult {
  outDir: string;
  controlPlaneApiKey: string;
  postgresPassword: string;
  instanceId: string;
}

export function generate(opts: ParsedArgs): GenerateResult {
  // 1. Validate.
  const yamlText = readFileSync(opts.yamlPath, 'utf8');
  const { parsed, adapterYaml, adapterName } = validateClientConfig(yamlText);
  const adapter = ADAPTERS[adapterName]!;

  // 2. Prepare output directory.
  ensureEmptyDir(opts.outDir, opts.force);

  // 3. Generate per-instance secrets/identifiers.
  const instanceId = randomUUID();
  const controlPlaneApiKey = randomBytes(36).toString('base64url');
  const postgresPassword = randomBytes(18).toString('base64url');

  const skillVersion = readSkillVersion();

  // 4. Copy chassis tree.
  copyTreeFiltered(NEST_BASE, opts.outDir, NEST_BASE_SKIP);

  // 5. Copy adapter src + README into src/adapter/<name>/.
  const adapterSrcSrc = join(SKILL_ROOT, adapter.sourceDir, 'src');
  const adapterDstDir = join(opts.outDir, 'src/adapter', adapterName);
  copyTreeFiltered(adapterSrcSrc, adapterDstDir, new Set());
  const adapterReadme = join(SKILL_ROOT, adapter.sourceDir, 'README.md');
  if (existsSync(adapterReadme)) {
    cpSync(adapterReadme, join(adapterDstDir, 'README.md'));
  }

  // 6. Vendor dian-core, pinning version.
  const vendorDianDir = join(opts.outDir, 'vendor/dian-core');
  copyTreeFiltered(DIAN_CORE_DIR, vendorDianDir, DIAN_CORE_SKIP);
  pinDianCoreVersion(vendorDianDir, parsed.dian_core.version);

  // 7. Overwrite the stub adapter.module.ts with the wired-in version.
  const adapterModuleImport = `./adapter/${adapterName}/${adapter.moduleFileName}`;
  writeFileSync(
    join(opts.outDir, 'src/adapter.module.ts'),
    renderAdapterModule(adapterModuleImport, adapter.moduleClassName),
  );

  // 8. Render per-client package.json (merge runtime deps, repoint dian-core).
  const chassisPkg = JSON.parse(readFileSync(join(NEST_BASE, 'package.json'), 'utf8'));
  writeFileSync(
    join(opts.outDir, 'package.json'),
    renderPerClientPackageJson({
      chassisPkg,
      runtimeDepsToAdd: adapter.runtimeDeps,
      dianCoreVersion: parsed.dian_core.version,
      description: `Per-client invoicing instance for ${parsed.client.razon_social} (NIT ${parsed.client.nit}). Generated by facturacion-colombia.`,
    }),
  );

  // 9. Build env map and render .env + .env.example.
  const adapterEnv = adapter.yamlToEnv(adapterYaml);
  const databaseUrlHost = `postgresql://postgres:${postgresPassword}@localhost:5432/facturacion?schema=public`;
  const envMap: Record<string, string> = {
    INSTANCE_ID: instanceId,
    CLIENT_NIT: parsed.client.nit,
    SKILL_VERSION: skillVersion,
    CONTROL_PLANE_API_KEY: controlPlaneApiKey,
    PORT: '3000',
    POSTGRES_PASSWORD: postgresPassword,
    DATABASE_URL: databaseUrlHost,
    DIAN_MODE: 'pruebas',
    DIAN_CORE_STUB: 'true',
    LOG_LEVEL: 'info',
    ADAPTER: adapterName,
    PRUEBAS_DIR: './pruebas-scenarios',
    ...adapterEnv,
  };

  const envComments: Record<string, string> = {
    INSTANCE_ID: 'UUID for this per-client instance. Stable; do not regenerate without coordinating with the control plane.',
    CLIENT_NIT: 'Issuer NIT (matches client.yaml).',
    SKILL_VERSION: 'facturacion-colombia skill version at generation time.',
    CONTROL_PLANE_API_KEY: 'Bearer secret for /cp/v1/* endpoints. Rotate by re-running the generator and redeploying.',
    PORT: 'HTTP port the chassis binds inside the container.',
    POSTGRES_PASSWORD: 'Used by docker-compose to initialize the postgres service. Keep in sync with DATABASE_URL.',
    DATABASE_URL: 'Postgres connection string. docker-compose overrides the host to "postgres"; this value is for host-mode dev.',
    DIAN_MODE: 'pruebas | produccion. Flip on cutover.',
    DIAN_CORE_STUB: 'true uses StubDianAdapter (canned accepted responses). Flip to false once @scalia/dian-core is implemented.',
    LOG_LEVEL: 'fatal | error | warn | info | debug | trace.',
    ADAPTER: 'Source adapter name (informational; the wiring is in src/adapter.module.ts).',
    PRUEBAS_DIR: 'Where the pruebas runner reads JSON test scenarios from.',
  };

  writeFileSync(join(opts.outDir, '.env'), renderEnvFile(envMap, envComments));

  const exampleMap: Record<string, string> = { ...envMap };
  exampleMap.INSTANCE_ID = '<set-by-generator>';
  exampleMap.CONTROL_PLANE_API_KEY = '<set-by-generator-and-rotated-via-redeploy>';
  exampleMap.POSTGRES_PASSWORD = '<set-by-generator>';
  exampleMap.DATABASE_URL = 'postgresql://postgres:<password>@localhost:5432/facturacion?schema=public';
  writeFileSync(join(opts.outDir, '.env.example'), renderEnvFile(exampleMap, envComments));

  // 10. Render deployment templates + runbook.
  const handlebarsCtx = {
    instance_id: instanceId,
    client: parsed.client,
    deployment: parsed.deployment,
    dian_core: parsed.dian_core,
    adapter: { name: adapterName },
    postgres_password: postgresPassword,
    skill_version: skillVersion,
    generated_at: new Date().toISOString(),
  };

  for (const tmpl of ['docker-compose.yml.template', 'Caddyfile.template']) {
    const src = join(DEPLOYMENT_DIR, tmpl);
    const out = join(opts.outDir, tmpl.replace(/\.template$/, ''));
    const compiled = Handlebars.compile(readFileSync(src, 'utf8'), { noEscape: true });
    writeFileSync(out, compiled(handlebarsCtx));
  }

  // 11. README — rendered from runbook.template.md (day-2 operational guide).
  const runbookSrc = join(SKILL_ROOT, 'templates/runbook.template.md');
  const runbookCompiled = Handlebars.compile(readFileSync(runbookSrc, 'utf8'), { noEscape: true });
  writeFileSync(join(opts.outDir, 'README.md'), runbookCompiled(handlebarsCtx));

  // 12. Drop the chassis's contract-test e2e (it depends on this monorepo's reference yaml path).
  // The per-client repo isn't expected to re-run it; the contract is already verified upstream.
  const contractTestDir = join(opts.outDir, 'test');
  if (existsSync(contractTestDir)) {
    rmSync(contractTestDir, { recursive: true, force: true });
  }

  return { outDir: opts.outDir, controlPlaneApiKey, postgresPassword, instanceId };
}

function pinDianCoreVersion(vendorDir: string, version: string): void {
  const pkgPath = join(vendorDir, 'package.json');
  const pkg = JSON.parse(readFileSync(pkgPath, 'utf8')) as Record<string, unknown>;
  pkg.version = version;
  writeFileSync(pkgPath, JSON.stringify(pkg, null, 2) + '\n');
}

function readSkillVersion(): string {
  const skillPkgPath = join(SKILL_ROOT, 'package.json');
  if (!existsSync(skillPkgPath)) return '0.0.0';
  const pkg = JSON.parse(readFileSync(skillPkgPath, 'utf8')) as { version?: string };
  return pkg.version ?? '0.0.0';
}

function printSummary(result: GenerateResult, parsed: { client: { nit: string; razon_social: string } }, adapterName: string): void {
  const rel = relative(process.cwd(), result.outDir) || result.outDir;
  console.log(`\n✓ Generated per-client repo at ${rel}`);
  console.log(`  Client          ${parsed.client.razon_social} (NIT ${parsed.client.nit})`);
  console.log(`  Adapter         ${adapterName}`);
  console.log(`  Instance ID     ${result.instanceId}`);
  console.log('\nSecrets (also written to .env — DO NOT COMMIT):');
  console.log(`  CONTROL_PLANE_API_KEY   ${result.controlPlaneApiKey}`);
  console.log(`  POSTGRES_PASSWORD       ${result.postgresPassword}`);
  console.log('\nNext steps:');
  console.log(`  cd ${rel}`);
  console.log('  npm install');
  console.log('  npm run prisma:deploy   # needs Postgres at localhost:5432');
  console.log('  npm run dev             # OR: docker compose up');
}

const isDirectInvoke =
  import.meta.url === `file://${process.argv[1]}` ||
  (process.argv[1] !== undefined && import.meta.url.endsWith(process.argv[1]));

if (isDirectInvoke) {
  try {
    const args = parseArgs(process.argv.slice(2));
    const yamlText = readFileSync(args.yamlPath, 'utf8');
    const { parsed, adapterName } = validateClientConfig(yamlText);
    const result = generate(args);
    printSummary(result, parsed, adapterName);
    process.exit(0);
  } catch (e) {
    if (e instanceof ConfigValidationError) {
      console.error(e.message);
      process.exit(1);
    }
    if (e instanceof Error) {
      console.error(`Generation failed: ${e.message}`);
      process.exit(1);
    }
    throw e;
  }
}

