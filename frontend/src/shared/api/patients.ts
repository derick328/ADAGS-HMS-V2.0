import { ApiError, authFetch } from './client';
import type { components } from './types';

export type PatientSearchResult = components['schemas']['PatientSearchResult'];
export type PatientResponse = components['schemas']['PatientResponse'];
export type PatientRegistrationResponse = components['schemas']['PatientRegistrationResponse'];
export type RegisterPatientRequest = components['schemas']['RegisterPatientRequest'];
export type RegisterPrescriptionPatientRequest = components['schemas']['RegisterPrescriptionPatientRequest'];
export type CompletePrescriptionDemographicsRequest = components['schemas']['CompletePrescriptionDemographicsRequest'];
export type VisitHistoryResponse = components['schemas']['VisitHistoryResponse'];

// Hand-typed to match com.adags.modules.patients.domain.PatientListResult
// while the openapi.yaml regeneration catches up. Swap to
// components['schemas']['PatientListResult'] after the next backend build.
export interface PatientListResult {
  id: string;
  hospitalNo: string;
  fullName: string;
  dateOfBirth: string | null;
  dobIsEstimated: boolean;
  phone: string | null;
  createdAt: string | null;
  insuranceSchemeCode: string | null;
  insuranceSchemeName: string | null;
}

/** One page of the registration list plus the total the same filters match. */
export interface PatientListPage {
  page: number;
  pageSize: number;
  totalCount: number;
  items: PatientListResult[];
}

// 05-receptionist.md §4.1: DuplicatePatientException attaches this shape to
// the 409's ProblemDetail body dynamically (GlobalExceptionHandler) —
// springdoc has no static return type to generate a schema from for it, so
// unlike everything else in this file, this one genuinely cannot come from
// api/openapi.yaml. Hand-typed to match com.adags.modules.patients.domain.DuplicateCandidate exactly.
export interface DuplicateCandidate {
  patientId: string;
  hospitalNo: string;
  fullName: string;
  nameSimilarity: number;
  reasons: ('NATIONAL_ID_EXACT' | 'FULL_NAME_EXACT' | 'NAME_SIMILARITY' | 'NAME_SIMILARITY_WITH_DOB_MATCH' | 'PHONE_EXACT')[];
}

export class DuplicatePatientError extends Error {
  constructor(public candidates: DuplicateCandidate[]) {
    super('Registration blocked by duplicate candidate(s)');
  }
}

export function searchPatients(query: string, accessToken: string, imported?: boolean): Promise<PatientSearchResult[]> {
  const params = new URLSearchParams({ q: query });
  if (imported != null) params.set('imported', String(imported));
  return authFetch(`/api/patients/search?${params}`, accessToken);
}

export function fetchPatientById(id: string, accessToken: string): Promise<PatientResponse> {
  return authFetch(`/api/patients/${id}`, accessToken);
}

export function fetchPatientRegistration(id: string, accessToken: string): Promise<PatientRegistrationResponse> {
  return authFetch(`/api/patients/${id}/registration`, accessToken);
}

export async function registerPrescriptionPatient(body: RegisterPrescriptionPatientRequest, token: string): Promise<PatientResponse> {
  try {
    return await authFetch('/api/patients/prescription-only', token, { method: 'POST', body: JSON.stringify(body) });
  } catch (error) {
    if (error instanceof ApiError && error.status === 409 && Array.isArray(error.body?.candidates))
      throw new DuplicatePatientError(error.body.candidates as DuplicateCandidate[]);
    throw error;
  }
}

export function completePrescriptionDemographics(patientId: string, body: CompletePrescriptionDemographicsRequest,
  token: string): Promise<PatientResponse> {
  return authFetch(`/api/patients/${patientId}/prescription-demographics`, token,
    { method: 'POST', body: JSON.stringify(body) });
}

/** A count only — deliberately no browsable list backs this (root CLAUDE.md's "no browse-all-patients" reasoning). */
export function fetchRegisteredPatientCount(from: string, to: string, accessToken: string, imported?: boolean): Promise<number> {
  const params = new URLSearchParams({ from, to });
  if (imported != null) params.set('imported', String(imported));
  return authFetch(`/api/patients/registered-count?${params}`, accessToken);
}

// Registration list — the admin Patients page and the doctor workspace's
// "All patients" tab both read it. Bounded page size, audited each call,
// gated on PATIENT_SEARCH. See the backend PatientListResult for the
// deviation from 05-receptionist.md §5.1's "no list-all" line.
export function listRecentPatients(
  params: { from?: string; to?: string; payer?: string; page?: number; pageSize?: number; imported?: boolean },
  accessToken: string,
): Promise<PatientListPage> {
  const search = new URLSearchParams();
  if (params.from) search.set('from', params.from);
  if (params.to) search.set('to', params.to);
  if (params.payer) search.set('payer', params.payer);
  if (params.page != null) search.set('page', String(params.page));
  if (params.pageSize != null) search.set('pageSize', String(params.pageSize));
  if (params.imported != null) search.set('imported', String(params.imported));
  const qs = search.toString();
  return authFetch(`/api/patients${qs ? `?${qs}` : ''}`, accessToken);
}

export function fetchVisitHistory(patientId: string, accessToken: string): Promise<VisitHistoryResponse[]> {
  return authFetch(`/api/patients/${patientId}/visit-history`, accessToken);
}

/** Throws DuplicatePatientError (candidates attached) on a 409 duplicate block — 05-receptionist.md §4.1. */
export async function registerPatient(body: RegisterPatientRequest, accessToken: string): Promise<PatientResponse> {
  try {
    return await authFetch<PatientResponse>('/api/patients', accessToken, {
      method: 'POST',
      body: JSON.stringify(body),
    });
  } catch (error) {
    if (error instanceof ApiError && error.status === 409 && Array.isArray(error.body?.candidates)) {
      throw new DuplicatePatientError(error.body.candidates as DuplicateCandidate[]);
    }
    throw error;
  }
}
