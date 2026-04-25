import { mkdir, rename, writeFile } from 'node:fs/promises';
import { basename, join } from 'node:path';

export const PROCESSED_DIR = 'processed';
export const FAILED_DIR = 'failed';

function todayUtc(): string {
  return new Date().toISOString().slice(0, 10);
}

export async function moveToProcessed(filePath: string, baseDir: string): Promise<string> {
  const target = join(baseDir, PROCESSED_DIR, todayUtc());
  await mkdir(target, { recursive: true });
  const dest = join(target, basename(filePath));
  await rename(filePath, dest);
  return dest;
}

export async function moveToFailed(
  filePath: string,
  baseDir: string,
  errorDetail: string,
): Promise<string> {
  const target = join(baseDir, FAILED_DIR);
  await mkdir(target, { recursive: true });
  const dest = join(target, basename(filePath));
  await rename(filePath, dest);
  await writeFile(
    `${dest}.error.json`,
    JSON.stringify(
      {
        original_name: basename(filePath),
        failed_at: new Date().toISOString(),
        reason: errorDetail,
      },
      null,
      2,
    ),
    'utf8',
  );
  return dest;
}
