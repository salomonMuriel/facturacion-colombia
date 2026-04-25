import { z } from 'zod';

const EnvSchema = z.object({
  INSTANCE_ID: z.string().uuid(),
  CLIENT_NIT: z.string().min(1),
  SKILL_VERSION: z.string().min(1),
  CONTROL_PLANE_API_KEY: z.string().min(8),
  PORT: z.coerce.number().int().positive().default(3000),
  DATABASE_URL: z.string().url(),
  DIAN_MODE: z.enum(['pruebas', 'produccion']).default('pruebas'),
  DIAN_CORE_STUB: z
    .enum(['true', 'false'])
    .default('true')
    .transform((v) => v === 'true'),
  PRUEBAS_DIR: z.string().default('./pruebas-scenarios'),
  LOG_LEVEL: z
    .enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace'])
    .default('info'),
  ADAPTER: z.string().default('stub'),
});

export type Env = z.infer<typeof EnvSchema>;

let cached: Env | null = null;

export function loadEnv(): Env {
  if (cached) return cached;
  const parsed = EnvSchema.safeParse(process.env);
  if (!parsed.success) {
    const issues = parsed.error.issues
      .map((i) => `  ${i.path.join('.')}: ${i.message}`)
      .join('\n');
    throw new Error(`Invalid environment configuration:\n${issues}`);
  }
  cached = parsed.data;
  return cached;
}
