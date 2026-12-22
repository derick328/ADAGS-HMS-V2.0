import { authFetch } from './client';

export interface MedicineSupplyRule {
  id: string;
  itemId: string;
  itemName: string;
  packagingId: string;
  unit: string;
  factor: number;
  mode: 'PACK_ONLY' | 'PILLS_OR_PACKS';
  status: 'PROPOSED' | 'APPROVED';
  packServiceCode: string | null;
  reason: string;
}

export function fetchMedicineSupplyRule(itemId: string, token: string): Promise<MedicineSupplyRule[]> {
  return authFetch(`/api/medicine-supply-rules/items/${itemId}`, token);
}

export function fetchPendingMedicineSupplyRules(token: string): Promise<MedicineSupplyRule[]> {
  return authFetch('/api/medicine-supply-rules/pending', token);
}

export function proposeMedicineSupplyRule(itemId: string, packagingId: string,
  mode: MedicineSupplyRule['mode'], reason: string, token: string): Promise<MedicineSupplyRule> {
  return authFetch(`/api/medicine-supply-rules/items/${itemId}/proposals`, token, {
    method: 'POST', body: JSON.stringify({ packagingId, mode, reason }),
  });
}

export function approveMedicineSupplyRule(id: string, mode: MedicineSupplyRule['mode'], token: string): Promise<MedicineSupplyRule> {
  return authFetch(`/api/medicine-supply-rules/${id}/approve`, token, {
    method: 'POST', body: JSON.stringify({ mode }),
  });
}

export function rejectMedicineSupplyRule(id: string, reason: string, token: string): Promise<void> {
  return authFetch(`/api/medicine-supply-rules/${id}/reject`, token, {
    method: 'POST', body: JSON.stringify({ reason }),
  });
}
