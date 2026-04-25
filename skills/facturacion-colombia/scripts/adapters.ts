import type { z } from 'zod';
import {
  YamlConfigSchema as ExcelWatcherYamlConfigSchema,
  yamlConfigToEnv as excelWatcherYamlToEnv,
} from '../templates/adapters/excel-watcher/src/excel-watcher.config.js';

export interface AdapterRegistryEntry {
  /** Path (relative to the skill root) to the adapter directory whose `src/` and `README.md` get copied. */
  sourceDir: string;
  /** YAML key inside `origen_facturas` that holds this adapter's sub-block. */
  yamlBlockKey: string;
  /** Class name exported by the adapter's NestJS module file. */
  moduleClassName: string;
  /** Filename of the module within the adapter's `src/` directory. */
  moduleFileName: string;
  /** Runtime npm dependencies the per-client `package.json` must declare. */
  runtimeDeps: Record<string, string>;
  /** Zod schema validating the YAML sub-block. */
  yamlSchema: z.ZodTypeAny;
  /** Projects the parsed YAML sub-block into env-var key/value pairs. */
  yamlToEnv: (yaml: unknown) => Record<string, string>;
}

export const ADAPTERS: Record<string, AdapterRegistryEntry> = {
  'excel-watcher': {
    sourceDir: 'templates/adapters/excel-watcher',
    yamlBlockKey: 'excel_watcher',
    moduleClassName: 'ExcelWatcherModule',
    moduleFileName: 'excel-watcher.module.js',
    runtimeDeps: {
      chokidar: '^3.6.0',
      exceljs: '^4.4.0',
    },
    yamlSchema: ExcelWatcherYamlConfigSchema,
    yamlToEnv: (yaml) =>
      excelWatcherYamlToEnv(ExcelWatcherYamlConfigSchema.parse(yaml)),
  },
};

export const SUPPORTED_ADAPTER_NAMES = Object.keys(ADAPTERS);
