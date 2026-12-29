import { PageHeader } from '../../shared/components/PageHeader';
import { FeedbackState } from '../../shared/components/FeedbackState';
import { useQuery } from '@tanstack/react-query';
import { useNavigate, useParams } from 'react-router-dom';
import { fetchAllergiesByPatient, fetchConsultationRecordsByEncounter, fetchDiagnosesByEncounter } from '../../shared/api/clinical';
import { fetchEncountersByPatient, type EncounterResponse } from '../../shared/api/encounters';
import { fetchPatientById, fetchPatientRegistration, type PatientRegistrationResponse } from '../../shared/api/patients';
import { fetchLegacyClinicalHistory } from '../../shared/api/legacyClinicalHistory';
import { useAuth } from '../../shared/auth/AuthProvider';
import { formatDate } from '../../shared/format/date';
import { LegacyClinicalHistory } from './LegacyClinicalHistory';
import './PatientPage.css';

// 08-doctor-navigation.md §3. The Patient page's brief: patient identity +
// clinical alerts (allergies — root CLAUDE.md "Safety": inline,
// unmissable) + a scannable list of encounters. Everything clinically
// detailed lives on EncounterDetailPage; the cards here stay to one HPI
// line so the doctor picks by date/state, not by re-reading the record.
export function PatientPage() {
  const { patientId } = useParams<{ patientId: string }>();
  const { accessToken } = useAuth();
  const navigate = useNavigate();

  const { data: patient, isLoading: patientLoading } = useQuery({
    queryKey: ['patients', patientId],
    queryFn: () => fetchPatientById(patientId as string, accessToken as string),
    enabled: accessToken != null && !!patientId,
  });
  const registration = useQuery({
    queryKey: ['patients', patientId, 'registration'],
    queryFn: () => fetchPatientRegistration(patientId as string, accessToken as string),
    enabled: accessToken != null && !!patientId,
  });
  const { data: allergies } = useQuery({
    queryKey: ['allergies', patientId],
    queryFn: () => fetchAllergiesByPatient(patientId as string, accessToken as string),
    enabled: accessToken != null && !!patientId,
  });
  const { data: encounters, isLoading: encountersLoading } = useQuery({
    queryKey: ['encounters', 'by-patient', patientId],
    queryFn: () => fetchEncountersByPatient(patientId as string, accessToken as string),
    enabled: accessToken != null && !!patientId,
  });
  const legacyHistory = useQuery({
    queryKey: ['legacy-clinical-history', patientId],
    queryFn: () => fetchLegacyClinicalHistory(patientId as string, accessToken as string),
    enabled: accessToken != null && !!patientId,
  });
  const historicalAllergyNote = (legacyHistory.data ?? []).find(record => {
    if (record.sourceTable !== 'medical_records' && record.sourceTable !== 'triage_assessments') return false;
    const payload = record.payload;
    if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return false;
    const value = (payload as Record<string, unknown>)[record.sourceTable === 'medical_records' ? 'drug_food_allergies' : 'known_allergies'];
    return typeof value === 'string' && !!value.trim();
  });
  const historicalAllergyText = historicalAllergyNote?.payload && typeof historicalAllergyNote.payload === 'object' && !Array.isArray(historicalAllergyNote.payload)
    ? (historicalAllergyNote.payload as Record<string, unknown>)[historicalAllergyNote.sourceTable === 'medical_records' ? 'drug_food_allergies' : 'known_allergies']
    : null;

  const sortedEncounters = [...(encounters ?? [])].sort(
    (a, b) => new Date(b.createdAt as string).getTime() - new Date(a.createdAt as string).getTime(),
  );

  return (
    <div>
      <button
        type="button"
        className="btn btn-ghost"
        onClick={() => navigate('/doctor/patients')}
        style={{ marginBottom: 'var(--space-3)' }}
      >
        ← Back to My Patients
      </button>

      {patientLoading ? (
        <FeedbackState loading>Loading patient…</FeedbackState>
      ) : !patient ? (
        <p className="form-error">Could not load this patient.</p>
      ) : (
        <>
          <PatientHeader
            fullName={patient.fullName}
            hospitalNo={patient.hospitalNo}
            gender={patient.gender}
            dateOfBirth={patient.dateOfBirth}
            importedPatient={patient.importedPatient}
          />
          <AllergyStrip allergies={allergies ?? []} historicalNote={typeof historicalAllergyText === 'string' ? historicalAllergyText : null}
            historicalHistoryError={legacyHistory.isError} historicalHistoryLoading={legacyHistory.isLoading} />
          <RegistrationDetails details={registration.data} loading={registration.isLoading} error={registration.isError} />
        </>
      )}

      <h2 style={{ fontSize: 'var(--text-lg)', fontWeight: 'var(--weight-medium)', margin: 'var(--space-4) 0 var(--space-3)' }}>
        Encounters
      </h2>

      {encountersLoading ? (
        <FeedbackState loading>Loading encounters…</FeedbackState>
      ) : sortedEncounters.length === 0 ? (
        <FeedbackState>No encounters on record.</FeedbackState>
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--space-3)' }}>
          {sortedEncounters.map((e) => (
            <EncounterCard key={e.id} encounter={e} patientId={patientId as string} />
          ))}
        </div>
      )}
      <LegacyClinicalHistory records={legacyHistory.data ?? []} loading={legacyHistory.isLoading} error={legacyHistory.isError} />
    </div>
  );
}

function RegistrationDetails({ details, loading, error }: { details?: PatientRegistrationResponse; loading: boolean; error: boolean }) {
  return <section className="doctor-registration" aria-label="Registration details">
    <h2>Registration details</h2>
    {loading ? <p>Loading registration details…</p> : error ? <p role="alert">Could not load registration details.</p> : details && <>
      <h3>Identity and contact</h3>
      <dl className="doctor-registration-grid">
        <RegistrationField label="Full name" value={details.patient?.fullName} />
        <RegistrationField label="Hospital number" value={details.patient?.hospitalNo} />
        <RegistrationField label="Date of birth" value={details.patient?.dateOfBirth ? `${formatDate(details.patient.dateOfBirth)}${details.patient.dobIsEstimated ? ' (estimated)' : ''}` : undefined} />
        <RegistrationField label="Gender" value={details.patient?.gender} />
        <RegistrationField label="Marital status" value={details.patient?.maritalStatus} />
        <RegistrationField label="National ID" value={details.patient?.nationalId} />
        <RegistrationField label="Phone" value={details.patient?.phone} />
        <RegistrationField label="Email" value={details.patient?.email} />
        <RegistrationField label="Occupation" value={details.occupation} />
        {details.identityProvisional && <RegistrationField label="Identity status" value="Provisional" />}
      </dl>
      <h3>Addresses</h3>
      {details.addresses?.length ? details.addresses.map((address, index) => <dl className="doctor-registration-grid" key={address.id ?? index}>
        <RegistrationField label="Type" value={address.addressType} />
        <RegistrationField label="Region" value={address.region} />
        <RegistrationField label="District" value={address.district} />
        <RegistrationField label="Ward" value={address.ward} />
        <RegistrationField label="Street or village" value={address.streetOrVillage} />
        <RegistrationField label="Landmark" value={address.landmark} />
      </dl>) : <p>None recorded.</p>}
      <h3>Next of kin</h3>
      {details.nextOfKin?.length ? details.nextOfKin.map((kin, index) => <dl className="doctor-registration-grid" key={kin.id ?? index}>
        <RegistrationField label="Name" value={kin.fullName} />
        <RegistrationField label="Relationship" value={kin.relationship === 'OTHER' ? kin.relationshipOther || 'Other' : kin.relationship} />
        <RegistrationField label="Phone" value={kin.phone} />
        <RegistrationField label="Guardian" value={kin.isGuardian ? 'Yes' : 'No'} />
      </dl>) : <p>None recorded.</p>}
      <h3>Insurance</h3>
      {details.insurancePolicies?.length ? details.insurancePolicies.map((policy, index) => <dl className="doctor-registration-grid" key={`${policy.policyNumber}-${index}`}>
        <RegistrationField label="Scheme" value={policy.schemeName || policy.schemeCode} />
        <RegistrationField label="Policy number" value={policy.policyNumber} />
        <RegistrationField label="Member number" value={policy.memberNumber} />
        <RegistrationField label="Principal member" value={policy.isPrincipal ? 'Patient' : policy.principalName} />
        <RegistrationField label="Valid from" value={policy.validFrom && formatDate(policy.validFrom)} />
        <RegistrationField label="Valid to" value={policy.validTo && formatDate(policy.validTo)} />
        <RegistrationField label="Verification" value={policy.verificationStatus} />
      </dl>) : <p>None recorded.</p>}
    </>}
  </section>;
}

function RegistrationField({ label, value }: { label: string; value?: string | null }) {
  return <div><dt>{label}</dt><dd>{value || '—'}</dd></div>;
}

function PatientHeader({
  fullName,
  hospitalNo,
  gender,
  dateOfBirth,
  importedPatient,
}: {
  fullName?: string;
  hospitalNo?: string;
  gender?: string;
  dateOfBirth?: string;
  importedPatient?: boolean;
}) {
  const age = dateOfBirth ? ageFromDob(dateOfBirth) : null;
  return (
    <PageHeader title={fullName ?? '—'} description={<>
      Patient no: {hospitalNo ?? '—'}
      {gender && ` · ${genderLabel(gender)}`}
      {age != null && ` · ${age} y`}
      {dateOfBirth && ` (DOB ${formatDate(dateOfBirth)})`}
      {importedPatient && <> · <span className="badge badge-info">Imported patient</span></>}
    </>} />
  );
}

// Root CLAUDE.md "Safety": allergies inline and unmissable. Warning-styled
// when present, muted "No known allergies" when not — never collapsed
// behind a tab or button.
function AllergyStrip({ allergies, historicalNote, historicalHistoryError, historicalHistoryLoading }: {
  allergies: { description?: string; severity?: string; confirmationStatus?: string; recordedAt?: string }[];
  historicalNote: string | null; historicalHistoryError: boolean; historicalHistoryLoading: boolean;
}) {
  if (allergies.length === 0 && !historicalNote) {
    return (
      <div style={{ fontSize: 'var(--text-sm)', color: 'var(--text-muted)', padding: 'var(--space-2) 0' }}>
        {historicalHistoryError ? 'Current allergies are not recorded; imported allergy history is unavailable.' :
          historicalHistoryLoading ? 'Checking imported allergy history…' : 'No known allergies recorded.'}
      </div>
    );
  }
  return (
    <div
      role="alert"
      style={{
        background: 'var(--critical-bg)',
        color: 'var(--critical)',
        borderRadius: 'var(--radius)',
        padding: 'var(--space-2) var(--space-3)',
        fontSize: 'var(--text-sm)',
        marginTop: 'var(--space-2)',
      }}
    >
      {allergies.length > 0 && <><strong>⚠ Allergies:</strong>{' '}
        {allergies.map((a) => `${a.description ?? '—'}${a.severity ? ` (${a.severity.toLowerCase()})` : ''}${a.confirmationStatus ? ` [${a.confirmationStatus.toLowerCase()}]` : ''}`).join(' · ')}
      </>}
      {historicalNote && <div><strong>⚠ Imported allergy information (not reconciled):</strong> {historicalNote}</div>}
    </div>
  );
}

// Cards stay concise on purpose (§1 of the redesign brief). One HPI line
// for open encounters, one primary diagnosis for closed ones — enough for
// the doctor to pick which encounter they want, no more.
function EncounterCard({ encounter, patientId }: { encounter: EncounterResponse; patientId: string }) {
  const { accessToken } = useAuth();
  const navigate = useNavigate();

  // Only the small summary lookup — the detail view fetches the full record.
  const { data: notes } = useQuery({
    queryKey: ['consultation-records', 'by-encounter', encounter.id, 'card-summary'],
    queryFn: () => fetchConsultationRecordsByEncounter(encounter.id as string, accessToken as string),
    enabled: accessToken != null,
    staleTime: 60_000,
  });
  const { data: diagnoses } = useQuery({
    queryKey: ['diagnoses', encounter.id, 'card-summary'],
    queryFn: () => fetchDiagnosesByEncounter(encounter.id as string, accessToken as string),
    enabled: accessToken != null,
    staleTime: 60_000,
  });

  const isTerminal = ['CLOSED', 'DISCHARGED', 'CONSULT_COMPLETE', 'REFERRED_OUT', 'DECEASED', 'ABANDONED_UNPAID', 'LEFT_WITHOUT_BEING_SEEN', 'CANCELLED_IN_ERROR'].includes(
    (encounter.state ?? '') as string,
  );
  const primary = (diagnoses ?? []).find((d) => d.isPrimary);
  const openNote = (notes ?? []).find((n) => n.status !== 'ABANDONED');

  return (
    <article
      style={{
        background: 'var(--bg-surface)',
        border: '1px solid var(--border)',
        borderRadius: 'var(--radius-lg)',
        padding: 'var(--space-3) var(--space-4)',
        display: 'flex',
        flexDirection: 'column',
        gap: 'var(--space-2)',
      }}
    >
      <header style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 'var(--space-2)' }}>
        <div style={{ fontSize: 'var(--text-sm)', color: 'var(--text-secondary)' }}>
          {formatDate(encounter.createdAt)} · {encounter.type ?? '—'}
        </div>
        <EncounterStateBadge state={encounter.state} />
      </header>

      <div style={{ fontSize: 'var(--text-sm)' }}>
        {isTerminal ? (
          <>
            <div style={{ fontWeight: 'var(--weight-medium)' }}>Consultation completed</div>
            <div style={{ color: 'var(--text-secondary)' }}>
              Diagnosis: {primary ? `${primary.icd10Code ?? ''} ${primary.icd10TitleSnapshot ?? ''}`.trim() || '—' : 'Not recorded'}
            </div>
          </>
        ) : openNote ? (
          <>
            <div style={{ fontWeight: 'var(--weight-medium)' }}>Consultation</div>
            <div style={{ color: 'var(--text-secondary)' }}>HPI: {truncate(openNote.historyOfPresentingIllness, 90) || '—'}</div>
          </>
        ) : (
          <div style={{ color: 'var(--text-muted)' }}>No consultation note yet.</div>
        )}
      </div>

      <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
        <button
          type="button"
          className="btn btn-primary"
          onClick={() => navigate(`/doctor/patients/${patientId}/encounters/${encounter.id}`)}
        >
          View Encounter →
        </button>
      </div>
    </article>
  );
}

function EncounterStateBadge({ state }: { state?: string }) {
  const map: Record<string, string> = {
    AWAITING_TRIAGE: 'badge-warning',
    AWAITING_PAYMENT: 'badge-warning',
    AWAITING_CONSULT: 'badge-info',
    IN_CONSULT: 'badge-info',
    AWAITING_RESULTS: 'badge-warning',
    CONSULT_COMPLETE: 'badge-success',
    CLOSED: 'badge-success',
    DISCHARGED: 'badge-success',
    REFERRED_OUT: 'badge-neutral',
    DECEASED: 'badge-neutral',
    ABANDONED_UNPAID: 'badge-critical',
    LEFT_WITHOUT_BEING_SEEN: 'badge-critical',
    CANCELLED_IN_ERROR: 'badge-critical',
  };
  const cls = map[state ?? ''] ?? 'badge-neutral';
  return <span className={`badge ${cls}`}>{(state ?? '').replaceAll('_', ' ').toLowerCase()}</span>;
}

function ageFromDob(dob: string): number {
  return Math.floor((Date.now() - new Date(dob).getTime()) / (365.25 * 24 * 60 * 60 * 1000));
}

function genderLabel(g: string): string {
  if (g === 'M' || g.toUpperCase().startsWith('M')) return 'Male';
  if (g === 'F' || g.toUpperCase().startsWith('F')) return 'Female';
  return g;
}

function truncate(s: string | undefined, max: number): string {
  if (!s) return '';
  const trimmed = s.trim();
  return trimmed.length > max ? trimmed.slice(0, max - 1) + '…' : trimmed;
}
