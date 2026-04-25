// Side-effect module — must be statically imported FIRST in e2e-spec.ts so that
// process.env is fully populated before the chassis AppModule's top-level
// `loadEnv()` runs.

import { config as loadDotenv } from 'dotenv';
import { randomUUID } from 'node:crypto';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
export const CHASSIS_DIR = resolve(here, '../../../nest-base');

loadDotenv({ path: join(CHASSIS_DIR, '.env') });

if (!process.env.DATABASE_URL) {
  throw new Error(
    'DATABASE_URL is not set. Provide a Postgres URL via the chassis .env or the environment.',
  );
}

if (!process.env.INSTANCE_ID || !/^[0-9a-f-]{36}$/i.test(process.env.INSTANCE_ID)) {
  process.env.INSTANCE_ID = randomUUID();
}
process.env.CLIENT_NIT ??= '900000000-0';
process.env.SKILL_VERSION ??= '0.0.0-test';
process.env.CONTROL_PLANE_API_KEY = 'test-control-plane-key-excel';
process.env.DIAN_CORE_STUB = 'true';
process.env.LOG_LEVEL = process.env.LOG_LEVEL ?? 'warn';

export const TEMP_WATCH_DIR = mkdtempSync(join(tmpdir(), 'excel-watcher-e2e-'));
process.env.EXCEL_WATCHER_DIR = TEMP_WATCH_DIR;
process.env.EXCEL_WATCHER_POLL_MS = '100';
process.env.EXCEL_WATCHER_STABLE_POLLS = '1';
