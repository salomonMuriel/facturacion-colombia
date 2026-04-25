export interface CursorPayload {
  sort_key: string;
  id: string;
}

export function encodeCursor(payload: CursorPayload): string {
  return Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
}

export function decodeCursor(cursor: string): CursorPayload | null {
  try {
    const json = Buffer.from(cursor, 'base64url').toString('utf8');
    const parsed = JSON.parse(json) as Partial<CursorPayload>;
    if (typeof parsed.sort_key === 'string' && typeof parsed.id === 'string') {
      return { sort_key: parsed.sort_key, id: parsed.id };
    }
    return null;
  } catch {
    return null;
  }
}

export const DEFAULT_LIMIT = 50;
export const MAX_LIMIT = 200;

export function clampLimit(raw: unknown): number {
  if (raw === undefined || raw === null || raw === '') return DEFAULT_LIMIT;
  const n = typeof raw === 'number' ? raw : Number(raw);
  if (!Number.isFinite(n) || !Number.isInteger(n) || n < 1 || n > MAX_LIMIT) {
    throw new InvalidLimitError();
  }
  return n;
}

export class InvalidLimitError extends Error {
  constructor() {
    super(`limit must be between 1 and ${MAX_LIMIT}`);
    this.name = 'InvalidLimitError';
  }
}
