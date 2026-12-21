import { authFetch } from './client';
import type { ConsultationRecordResponse } from './clinical';
import type { components } from './types';

export type AttendedEncounter = components['schemas']['AttendedEncounter'];
export type ConsultationCorrectionRequest = components['schemas']['CorrectionRequest'];

export type CorrectionFields = Pick<ConsultationRecordResponse,
  'historyOfPresentingIllness' | 'pastMedicalHistory' | 'pastSurgicalHistory' | 'comorbidities' |
  'familySocialHistory' | 'physicalExamination' | 'clinicalNotes' | 'treatmentPlan'>;

export const fetchAttendedEncounters = (token: string, options: { patientId?: string; q?: string } = {}): Promise<AttendedEncounter[]> => {
  const params = new URLSearchParams();
  if (options.patientId) params.set('patientId', options.patientId);
  if (options.q) params.set('q', options.q);
  return authFetch(`/api/consultation-corrections/attended-encounters?${params}`, token);
};
export const fetchMyCorrectionRequests = (token: string): Promise<ConsultationCorrectionRequest[]> =>
  authFetch('/api/consultation-corrections/mine', token);
export const fetchHodCorrectionRequests = (token: string): Promise<ConsultationCorrectionRequest[]> =>
  authFetch('/api/consultation-corrections/hod', token);
export const requestConsultationCorrection = (recordId: string, reason: string, token: string): Promise<ConsultationCorrectionRequest> =>
  authFetch(`/api/consultation-corrections/records/${recordId}`, token, { method: 'POST', body: JSON.stringify({ reason }) });
export const decideConsultationCorrection = (id: string, decision: 'APPROVED' | 'REJECTED', note: string, token: string): Promise<ConsultationCorrectionRequest> =>
  authFetch(`/api/consultation-corrections/${id}/decision`, token, { method: 'POST', body: JSON.stringify({ decision, note }) });
export const submitConsultationCorrection = (id: string, fields: CorrectionFields, token: string): Promise<ConsultationRecordResponse> =>
  authFetch(`/api/consultation-corrections/${id}/correction`, token, { method: 'POST', body: JSON.stringify(fields) });
