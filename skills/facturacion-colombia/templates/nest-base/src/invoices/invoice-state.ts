import { InvoiceStatus } from '@prisma/client';

export const canTransition: Record<InvoiceStatus, InvoiceStatus[]> = {
  draft: ['signed'],
  signed: ['submitted', 'contingency'],
  submitted: ['accepted', 'rejected', 'submitted'],
  accepted: [],
  rejected: ['submitted'],
  contingency: ['submitted', 'accepted', 'rejected'],
};

export function isAllowedTransition(from: InvoiceStatus, to: InvoiceStatus): boolean {
  return canTransition[from].includes(to);
}

export const retryableStatuses: ReadonlySet<InvoiceStatus> = new Set([
  'rejected',
  'submitted',
]);
