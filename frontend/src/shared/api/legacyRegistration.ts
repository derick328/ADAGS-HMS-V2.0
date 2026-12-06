import { authFetch } from './client';
import type { components } from './types';

export type RegistrationField = components['schemas']['RegistrationField'];
export type LegacyRegistrationEntry = components['schemas']['LegacyRegistrationEntry'];

export function fetchLegacyRegistration(patientId: string, accessToken: string): Promise<LegacyRegistrationEntry[]> {
  return authFetch(`/api/patients/${patientId}/legacy-registration`, accessToken);
}
