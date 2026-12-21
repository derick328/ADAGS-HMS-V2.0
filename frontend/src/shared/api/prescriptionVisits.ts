import { authFetch } from './client';
import type { components } from './types';

export type PrescriptionVisit = components['schemas']['PrescriptionVisitResponse'];
export type CreatePrescriptionVisitRequest = components['schemas']['CreatePrescriptionVisitRequest'];
export type PrescriptionVisitMedicationRequest = components['schemas']['PrescriptionVisitMedicationRequest'];
export type PrescriptionVisitOrderLine = components['schemas']['PrescriptionVisitOrderLine'];
export type PrescriptionVisitPrescriber = components['schemas']['PrescriptionVisitPrescriber'];
export type PrescriptionDirectSupplyItem = components['schemas']['PrescriptionDirectSupplyItem'];

const base = '/api/prescription-visits';
export const createPrescriptionVisit = (body: CreatePrescriptionVisitRequest, token: string): Promise<PrescriptionVisit> =>
  authFetch(base, token, { method: 'POST', body: JSON.stringify(body) });
export const fetchReceptionPrescriptionVisits = (facilityId: string, token: string): Promise<PrescriptionVisit[]> =>
  authFetch(`${base}/reception?facilityId=${facilityId}`, token);
export const fetchPharmacyPrescriptionVisits = (facilityId: string, token: string): Promise<PrescriptionVisit[]> =>
  authFetch(`${base}/pharmacy?facilityId=${facilityId}`, token);
export const fetchMyPrescriptionVisits = (token: string): Promise<PrescriptionVisit[]> =>
  authFetch(`${base}/mine`, token);
export const fetchPrescriptionVisit = (id: string, token: string): Promise<PrescriptionVisit> =>
  authFetch(`${base}/${id}`, token);
export const fetchPrescriptionVisitOrders = (id: string, token: string): Promise<PrescriptionVisitOrderLine[]> =>
  authFetch(`${base}/${id}/orders`, token);
export const fetchPrescriptionVisitAllergies = (id: string, token: string): Promise<string[]> =>
  authFetch(`${base}/${id}/allergies`, token);
export const fetchPrescriptionVisitPrescribers = (facilityId: string, token: string): Promise<PrescriptionVisitPrescriber[]> =>
  authFetch(`${base}/prescribers?facilityId=${facilityId}`, token);
export const uploadPrescriptionVisitDocument = (id: string, file: File, token: string): Promise<PrescriptionVisit> => {
  const body = new FormData();
  body.append('file', file);
  return authFetch(`${base}/${id}/document`, token, { method: 'POST', body });
};
export const fetchPrescriptionVisitDocument = (id: string, token: string): Promise<{ url: string }> =>
  authFetch(`${base}/${id}/document`, token);
export const createPrescriptionVisitOrder = (id: string, body: PrescriptionVisitMedicationRequest, token: string): Promise<PrescriptionVisitOrderLine> =>
  authFetch(`${base}/${id}/orders`, token, { method: 'POST', body: JSON.stringify(body) });
export const declinePrescriptionVisit = (id: string, reason: string, token: string): Promise<PrescriptionVisit> =>
  authFetch(`${base}/${id}/decline`, token, { method: 'POST', body: JSON.stringify({ reason }) });
export const cancelPrescriptionVisit = (id: string, reason: string, token: string): Promise<PrescriptionVisit> =>
  authFetch(`${base}/${id}/cancel`, token, { method: 'POST', body: JSON.stringify({ reason }) });
export const fetchDirectSupplyList = (facilityId: string, token: string): Promise<PrescriptionDirectSupplyItem[]> =>
  authFetch(`${base}/allowlist?facilityId=${facilityId}`, token);
export const setDirectSupplyItem = (facilityId: string, itemId: string, enabled: boolean, reason: string, token: string): Promise<PrescriptionDirectSupplyItem> =>
  authFetch(`${base}/allowlist/${facilityId}/${itemId}`, token, { method: 'PUT', body: JSON.stringify({ enabled, reason }) });
