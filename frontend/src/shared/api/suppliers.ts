import { authFetch } from './client';
import type { components } from './types';

export type SupplierResponse = components['schemas']['SupplierResponse'];
export type CreateSupplierRequest = components['schemas']['CreateSupplierRequest'];

/** 12-pharmacist.md §7.2: "Supplier | Managed list, not free text" — the restock form's picker. */
export function fetchSuppliers(accessToken: string): Promise<SupplierResponse[]> {
  return authFetch('/api/suppliers', accessToken);
}

/** Save a supplier for the current or a future stock receipt. */
export function createSupplier(body: CreateSupplierRequest, accessToken: string): Promise<SupplierResponse> {
  return authFetch('/api/suppliers', accessToken, { method: 'POST', body: JSON.stringify(body) });
}
