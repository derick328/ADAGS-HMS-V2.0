import { authFetch } from './client';
import type { components } from './types';

export type EncounterChangeRequest = components['schemas']['EncounterChangeRequest'];
export type EligibleProvider = components['schemas']['EligibleProvider'];

export const fetchMyEncounterChanges = (token: string): Promise<EncounterChangeRequest[]> =>
  authFetch('/api/encounter-changes/mine', token);
export const fetchHodEncounterChanges = (token: string): Promise<EncounterChangeRequest[]> =>
  authFetch('/api/encounter-changes/hod', token);
export const fetchEligibleEncounterProviders = (encounterId: string, token: string): Promise<EligibleProvider[]> =>
  authFetch(`/api/encounter-changes/encounters/${encounterId}/providers`, token);
export const requestEncounterChange = (encounterId: string, body: components['schemas']['ChangeRequestBody'], token: string): Promise<EncounterChangeRequest> =>
  authFetch(`/api/encounter-changes/encounters/${encounterId}`, token, { method: 'POST', body: JSON.stringify(body) });
export const decideEncounterChange = (id: string, decision: 'APPROVED' | 'REJECTED', note: string, token: string): Promise<EncounterChangeRequest> =>
  authFetch(`/api/encounter-changes/${id}/decision`, token, { method: 'POST', body: JSON.stringify({ decision, note }) });
