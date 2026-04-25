// Public SDK surface for adapters that live inside per-client repos.
// Adapters import from `@scalia/facturacion-instance/adapter-sdk`; the import
// resolves via npm-workspace symlink during template development and via
// Node's package self-reference once an adapter is copied into the chassis.

export {
  CanonicalInvoiceSchema,
  DocumentKindSchema,
  type CanonicalInvoice,
  type DocumentKind,
} from './canonical.js';
export type { Adapter } from './adapter.js';
export { InvoiceService } from './invoices/invoice.service.js';
export { InvoiceModule } from './invoices/invoice.module.js';
export { EventsService, type KnownEventType } from './events.service.js';
