import { authFetch } from './client';
import type { components } from './types';

export type PrescriptionVisit = components['schemas']['VisitResponse'];
export type CreatePrescriptionVisitRequest = components['schemas']['CreateVisitRequest'];
export type PrescriptionVisitMedicationRequest = components['schemas']['VisitMedicationRequest'];
export type PrescriptionVisitOrderLine = components['schemas']['VisitOrderLine'];
export type PrescriptionVisitPrescriber = components['schemas']['PrescriberOption'];
export type PrescriptionDirectSupplyItem = components['schemas']['AllowlistItem'];
export type DirectSupplyProposal = components['schemas']['DirectSupplyProposal'];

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
export const fetchMyDirectSupplyProposals = (facilityId: string, token: string): Promise<DirectSupplyProposal[]> =>
  authFetch(`${base}/proposals/mine?facilityId=${facilityId}`, token);
export const fetchPendingDirectSupplyProposals = (facilityId: string, token: string): Promise<DirectSupplyProposal[]> =>
  authFetch(`${base}/proposals/pending?facilityId=${facilityId}`, token);
export const proposeDirectSupplyItem = (facilityId: string, itemId: string, enabled: boolean, reason: string, token: string): Promise<DirectSupplyProposal> =>
  authFetch(`${base}/proposals/${facilityId}/${itemId}`, token, { method: 'POST', body: JSON.stringify({ enabled, reason }) });
export const reviewDirectSupplyProposal = (id: string, approved: boolean, note: string, token: string): Promise<DirectSupplyProposal> =>
  authFetch(`${base}/proposals/${id}/review`, token, { method: 'POST', body: JSON.stringify({ approved, note }) });
