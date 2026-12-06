import { authFetch } from './client';
import type { components } from './types';

export type LegacyClinicalRecord = components['schemas']['LegacyClinicalRecord'];

export function fetchLegacyClinicalHistory(patientId: string, accessToken: string): Promise<LegacyClinicalRecord[]> {
  return authFetch(`/api/patients/${patientId}/legacy-clinical-records?limit=100`, accessToken);
}
