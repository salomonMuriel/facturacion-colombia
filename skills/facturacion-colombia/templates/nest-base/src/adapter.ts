import type { CanonicalInvoice } from './canonical.js';

export interface Adapter {
  readonly name: string;
  start(): Promise<void>;
  stop(): Promise<void>;
}

export interface CanonicalEmitter {
  emit(canonical: CanonicalInvoice): Promise<{ id: string }>;
}
