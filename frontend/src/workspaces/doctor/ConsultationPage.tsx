import { MedicationAvailability } from './MedicationAvailability';
import { decimalQuantity } from '../../shared/quantity';
import { PreviousMedicalHistory } from './PreviousMedicalHistory';
import { Checkbox } from '../../shared/components/Checkbox';
import { FormField as FormRow } from '../../shared/components/FormField';
import { FormSection } from '../../shared/components/FormSection';
import { FeedbackState } from '../../shared/components/FeedbackState';
import { PageHeader } from '../../shared/components/PageHeader';
import { TableRegion } from '../../shared/components/TableRegion';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Fragment, useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { admitPatient, assignNurse, type Shift, type WardClass } from '../../shared/api/admissions';
import { fetchPatientAppointments, fetchPatientClinicPlans, scheduleClinicVisit, rescheduleClinicVisit, closeClinicPlan, clinicArrivalLabel } from '../../shared/api/appointments';
import { fetchClinicCategories, fetchClinicCatalogue } from '../../shared/api/departments';
import { ApiError } from '../../shared/api/client';
import { fetchNurseWorkload } from '../../shared/api/nurses';
import {
  addDiagnosis,
  autosaveConsultationRecord,
  createAllergyRecord,
  fetchAllergiesByPatient,
  fetchConsultationRecordsByEncounter,
  fetchConsultationReferrals,
  fetchDiagnosesByEncounter,
  fetchInternalReferralCandidates,
  fetchPregnancyAssessment,
  finalizeConsultation,
  markAwaitingResults,
  openConsultation,
  removeDiagnosis,
  reconcileAllergyRecord,
  recordPregnancyAssessment,
  type AllergyRecordResponse,
  type ConsultationRecordResponse,
  type ConsultationReferralSummary,
  type DiagnosisCertainty,
  type DiagnosisResponse,
  type DispositionOutcome,
  type EncounterResponse,
  type PregnancyAssessmentResponse,
} from '../../shared/api/clinical';
import { fetchEncounterById, fetchEncountersByPatient } from '../../shared/api/encounters';
import { recordIcd10Selection, searchIcd10, type Icd10SearchResult } from '../../shared/api/icd10';
import { searchItems, type ItemSearchResultResponse } from '../../shared/api/items';
import { fetchAuthorizedStockStores } from '../../shared/api/stores';
import { fetchLabOrdersByEncounter, placeLabOrder, type LabOrderUrgency } from '../../shared/api/labOrders';
import { fetchLabTests, fetchPendingLabClassifications } from '../../shared/api/labTests';
import { fetchPatientById, type PatientResponse } from '../../shared/api/patients';
import { fetchVisitSummaries } from '../../shared/api/presence';
import { searchPriceCatalog, type PriceCatalogItemResponse } from '../../shared/api/priceCatalog';
import { placePrescription, type PrescriptionFrequency } from '../../shared/api/prescriptions';
import { fetchMedicinePackaging } from '../../shared/api/medicinePackaging';
import { fetchMedicineSupplyRule } from '../../shared/api/medicineSupplyRules';
import { fetchMedicineRoutes } from '../../shared/api/medicineRoutes';
import { automaticSupply, dosageForm, dosageFormLabel, isAutomaticForm, isLiquidOralForm, manualSupplyUnits, supplyCountLabel } from './prescriptionQuantity';
import { useDosageFormCatalogue } from '../../shared/api/dosageForms';
import { fetchCurrentStock, type CurrentStockResponse } from '../../shared/api/stockReports';
import { searchCompletedAssessments, type CompletedTriageAssessmentResponse } from '../../shared/api/triage';
import { fetchVitalSignsByEncounter, recordConsultationVitals, type VitalSignsResponse } from '../../shared/api/vitalSigns';
import { useAuth } from '../../shared/auth/AuthProvider';
import { usePermission } from '../../shared/auth/usePermission';
import { zodResolver } from '@hookform/resolvers/zod';
import { useForm } from 'react-hook-form';
import { z } from 'zod';
import { Combobox } from '../../shared/components/Combobox';
import { DropdownSelect } from '../../shared/components/DropdownSelect';
import { formatDateTime, formatWeekdayDate } from '../../shared/format/date';
import { clinicDateTimeLimits, scheduledClinicInstant } from '../../shared/format/clinicSchedule';
import { formatMoney } from '../../shared/format/money';

const fieldStyle: CSSProperties = {
  width: '100%',
  marginTop: 'var(--space-1)',
  padding: 'var(--space-2)',
  border: '1px solid var(--border-strong)',
  borderRadius: 'var(--radius)',
  font: 'inherit',
};

// UI-only union — 'ADMIT_TO_WARD' routes through the admissions endpoint
// (which itself finalizes the consultation record); the
// FinalizeConsultationRequest.disposition enum values go through
// finalizeConsultation() directly. 'SCHEDULE_SURGERY' is deliberately
// disabled: 07-doctor.md §7 lists it, but the surgery-order form
// (theatre, timeslot, anaesthesia — POST /api/surgery-orders) needs a
// scheduling page the doctor workspace does not yet ship. Marked
// unavailable so the doctor can see it's on the map, and can't pick a
// disposition the code silently downgrades.
type DispositionChoice = DispositionOutcome | 'ADMIT_TO_WARD' | 'SCHEDULE_SURGERY';

// Every disposition is offered here. SURGERY_ORDER_CREATE and the
// surgery-scheduling endpoints stay permission-checked server-side —
// hiding an option in the dropdown produces a dead end for anyone who
// looks for it and can't find it. V75 grants the surgery permissions
// to the DOCTOR role too so the option isn't blocked at the next page.
const DISPOSITION_OPTIONS: {
  value: DispositionChoice;
  label: string;
}[] = [
  { value: 'CONSULT_COMPLETE', label: 'Consult complete — send home' },
  { value: 'INTERNAL_REFERRAL', label: 'Refer to another clinician' },
  { value: 'ADMIT_TO_WARD', label: 'Admit to ward' },
  { value: 'REFERRED_OUT', label: 'Referred out' },
  { value: 'DECEASED', label: 'Deceased' },
  { value: 'SCHEDULE_SURGERY', label: 'Schedule surgery' },
];

const QUANTITY_SANITY_CEILING = 200;

function availableStockByItem(rows: CurrentStockResponse[], pharmacyStoreIds: Set<string>): Record<string, number> {
  const available: Record<string, number> = {};
  for (const row of rows) {
    if (row.itemId && row.storeId && pharmacyStoreIds.has(row.storeId)) available[row.itemId] = (available[row.itemId] ?? 0) + (row.availableQuantity ?? 0);
  }
  return available;
}

// Picks the shift the doctor is currently working in — a sensible
// default for the nurse-assignment shift picker on the admit form.
// 07:00–14:59 = MORNING, 15:00–21:59 = AFTERNOON, else NIGHT. Roughly
// matches Tanzanian hospital shift patterns; the doctor can override.
function currentShift(): 'MORNING' | 'AFTERNOON' | 'NIGHT' {
  const hour = new Date().getHours();
  if (hour >= 7 && hour < 15) return 'MORNING';
  if (hour >= 15 && hour < 22) return 'AFTERNOON';
  return 'NIGHT';
}

type Tab = 'consultation' | 'prescription' | 'lab';

// 07-doctor.md §2's entry guard, §3-§10, 08-doctor-navigation.md §6. "The
// core" per the build brief. On open: canOpenConsultation is enforced
// server-side (encounters/api/ConsultationController#open) — a guard
// failure here means the encounter isn't AWAITING_CONSULT/IN_CONSULT for
// this doctor, and we bounce back to the queue with the server's message
// rather than re-deciding the guard client-side.
export function ConsultationPage() {
  const { encounterId } = useParams<{ encounterId: string }>();
  const { accessToken } = useAuth();
  const navigate = useNavigate();

  const openQuery = useQuery({
    queryKey: ['consultation', 'open', encounterId],
    queryFn: () => openConsultation(encounterId as string, accessToken as string),
    enabled: accessToken != null && encounterId != null,
    retry: false,
    staleTime: Infinity,
  });

  useEffect(() => {
    if (openQuery.isError) {
      const err = openQuery.error;
      navigate('/doctor', {
        state: { consultationError: err instanceof ApiError ? err.message : 'This consultation could not be opened.' },
      });
    }
  }, [openQuery.isError, openQuery.error, navigate]);

  if (openQuery.isLoading || !openQuery.data) {
    return <p style={{ color: 'var(--text-muted)' }}>Opening consultation…</p>;
  }

  return (
    <ConsultationWorkspace
      encounterId={encounterId as string}
      consultationRecordId={openQuery.data.consultationRecordId as string}
      initialEncounter={openQuery.data.encounter!}
    />
  );
}

function ConsultationWorkspace({
  encounterId,
  consultationRecordId,
  initialEncounter,
}: {
  encounterId: string;
  consultationRecordId: string;
  initialEncounter: EncounterResponse;
}) {
  const { accessToken } = useAuth();
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const [tab, setTab] = useState<Tab>('consultation');
  const [visitedTabs, setVisitedTabs] = useState<Record<Tab, boolean>>({ consultation: true, prescription: false, lab: false });
  const selectTab = (next: Tab) => {
    setVisitedTabs((current) => current[next] ? current : { ...current, [next]: true });
    setTab(next);
  };
  const isEmergency = initialEncounter.type === 'EMERGENCY';

  const { data: encounter } = useQuery({
    queryKey: ['encounters', encounterId],
    queryFn: () => fetchEncounterById(encounterId, accessToken as string),
    enabled: accessToken != null,
    initialData: initialEncounter,
    staleTime: 30_000,
  });

  const clinicAppointments = useQuery({
    queryKey: ['appointments', 'patient', encounter?.patientId],
    queryFn: () => fetchPatientAppointments(encounter!.patientId as string, accessToken as string),
    enabled: !!encounter?.patientId && !!accessToken,
  });
  const arrivalAppointment = clinicAppointments.data?.find(a => a.id === encounter?.appointmentId);
  const previousClinicVisits = clinicAppointments.data?.filter(a => a.clinicFollowUpId && a.status === 'ATTENDED' && a.id !== arrivalAppointment?.id) ?? [];

  const { data: patient } = useQuery({
    queryKey: ['patients', encounter?.patientId],
    queryFn: () => fetchPatientById(encounter!.patientId as string, accessToken as string),
    enabled: accessToken != null && !!encounter?.patientId,
  });

  const { data: triageWindow } = useQuery({
    queryKey: ['triage-assessments', 'window'],
    queryFn: () =>
      searchCompletedAssessments(
        { assessedFrom: new Date(Date.now() - 30 * 24 * 60 * 60 * 1000).toISOString(), assessedTo: new Date().toISOString() },
        accessToken as string,
      ),
    enabled: accessToken != null,
    staleTime: 60_000,
  });
  const triage: CompletedTriageAssessmentResponse | undefined = triageWindow?.find((t) => t.encounterId === encounterId);

  const { data: vitalsList } = useQuery({
    queryKey: ['vital-signs', encounterId],
    queryFn: () => fetchVitalSignsByEncounter(encounterId, accessToken as string),
    enabled: accessToken != null,
  });
  // The "Triage summary" panel always shows the TRIAGE reading — a doctor's
  // own consultation re-measure must never overwrite it on screen (it is
  // shown separately in the Record-vitals card). Falls back to the newest
  // reading only when no triage set exists.
  const vitals =
    vitalsList?.find((v) => v.context === 'TRIAGE') ??
    vitalsList?.[0];

  const { data: allergies, isError: allergiesError } = useQuery({
    queryKey: ['allergies', encounter?.patientId],
    queryFn: () => fetchAllergiesByPatient(encounter!.patientId as string, accessToken as string),
    enabled: accessToken != null && !!encounter?.patientId,
  });

  const { data: records } = useQuery({
    queryKey: ['consultation-records', 'by-encounter', encounterId],
    queryFn: () => fetchConsultationRecordsByEncounter(encounterId, accessToken as string),
    enabled: accessToken != null,
    staleTime: 10_000,
  });
  const ownRecord = records?.find((r) => r.id === consultationRecordId);
  const { data: referralHistory } = useQuery({
    queryKey: ['consultation-referrals', encounterId],
    queryFn: () => fetchConsultationReferrals(encounterId, accessToken as string),
    enabled: !!accessToken,
  });
  const pregnancyAssessment = useQuery({
    queryKey: ['pregnancy-assessment', encounterId],
    queryFn: () => fetchPregnancyAssessment(encounterId, accessToken as string),
    enabled: !!accessToken && !!encounter?.patientId,
  });

  const { data: diagnoses } = useQuery({
    queryKey: ['diagnoses', encounterId],
    queryFn: () => fetchDiagnosesByEncounter(encounterId, accessToken as string),
    enabled: accessToken != null,
  });

  const history = useQuery({
    queryKey: ['encounters', 'by-patient', encounter?.patientId],
    queryFn: () => fetchEncountersByPatient(encounter!.patientId!, accessToken as string),
    enabled: !!accessToken && !!encounter?.patientId,
  });
  const visitSummary = useQuery({
    queryKey: ['visit-summaries', encounter?.facilityId, encounter?.patientId],
    queryFn: () => fetchVisitSummaries(encounter!.facilityId!, [encounter!.patientId!], accessToken as string),
    enabled: !!accessToken && !!encounter?.facilityId && !!encounter?.patientId,
  });
  const validVisits = (history.data ?? []).filter(e => e.state !== 'CANCELLED_IN_ERROR');
  const previousVisits = validVisits.filter(e => e.id !== encounterId && (!encounter?.createdAt || (e.createdAt ?? '') <= encounter.createdAt));
  const lastVisit = previousVisits.sort((a, b) => (b.createdAt ?? '').localeCompare(a.createdAt ?? ''))[0];
  const totalVisitCount = visitSummary.data?.[0]?.totalVisits ?? validVisits.length;
  const previousVisitCount = Math.max(previousVisits.length, totalVisitCount - 1);

  const patientAge = ageFromDob(patient?.dateOfBirth);

  // §6.4 Send button state, shared by both order tabs.
  const [rxLines, setRxLines] = useState<DraftRxLine[]>([]);
  const [labLines, setLabLines] = useState<DraftLabLine[]>([]);
  const runningTotalMinor = rxLines.reduce((sum, l) => sum + (l.priceMinor ?? 0) * l.quantity, 0) +
    labLines.reduce((sum, l) => sum + (l.priceMinor ?? 0), 0);

  return (
    <div>
      <ConsultationHeader patient={patient} encounter={encounter} />
      {arrivalAppointment?.clinicFollowUpId && <section style={{ padding: 'var(--space-3)', marginBottom: 'var(--space-3)', background: 'var(--bg-surface)', border: '1px solid var(--border)', borderRadius: 'var(--radius-lg)' }}>
        <strong className="badge badge-info">Clinic Follow-Up</strong>{' '}
        {arrivalAppointment.clinic} · Scheduled {formatDateTime(arrivalAppointment.scheduledAt)} · Arrived {formatDateTime(arrivalAppointment.arrivedAt ?? encounter?.createdAt)}
        <div style={{ fontSize: 'var(--text-sm)', color: 'var(--text-secondary)', marginTop: 'var(--space-2)' }}>
          Previous clinic visits: {previousClinicVisits.length}
        </div>
      </section>}
      <section className="consultation-visit-summary" aria-label="Patient visit summary">
        <strong>{visitSummary.isLoading ? 'Loading visit history…' : visitSummary.isError && history.isError ? 'Visit history unavailable' : previousVisitCount === 0 ? 'New patient visit' : 'Returning patient'}</strong>
        <span>Total visits: {visitSummary.isLoading ? '…' : totalVisitCount}</span>
        <span>Previous visits: {visitSummary.isLoading ? '…' : previousVisitCount}</span>
        <span>Last visit: {lastVisit ? formatWeekdayDate(lastVisit.createdAt) : previousVisitCount > 0 ? 'Previous system' : 'None'}</span>
        <span className={allergiesError || (allergies?.length ?? 0) > 0 ? 'consultation-allergy-alert' : 'consultation-allergy-clear'}>Allergies: {allergiesError ? 'Unavailable' : allergies == null ? 'Loading…' : allergies.length ? allergies.map(a => a.description).join(', ') : 'None recorded'}</span>
      </section>
      <PreviousMedicalHistory patientId={encounter?.patientId} currentEncounterId={encounterId} />

      <div className="consultation-layout">
        <aside className="consultation-summary">
          <TriagePanel triage={triage} vitals={vitals} />
          <RecordVitalsCard encounterId={encounterId} />
        </aside>

        <div style={{ flex: 1, minWidth: 0 }}>
          <TabBar
            tab={tab}
            onChange={selectTab}
            rxTotalMinor={rxLines.reduce((sum, l) => sum + (l.priceMinor ?? 0) * l.quantity, 0)}
            labTotalMinor={labLines.reduce((sum, l) => sum + (l.priceMinor ?? 0), 0)}
            grandTotalMinor={runningTotalMinor}
            suppressTotal={isEmergency}
          />

          <div className="consultation-tab-panel" hidden={tab !== 'consultation'}>
            <ConsultationTab
              key={consultationRecordId}
              encounterId={encounterId}
              consultationRecordId={consultationRecordId}
              ownRecord={ownRecord}
              priorRecords={(records ?? []).filter((record) => record.id !== consultationRecordId && record.status === 'FINALIZED')}
              priorDiagnoses={(diagnoses ?? []).filter((diagnosis) => diagnosis.consultationRecordId !== consultationRecordId)}
              referralHistory={referralHistory ?? []}
              allergies={allergies ?? []}
              diagnoses={(diagnoses ?? []).filter((diagnosis) => diagnosis.consultationRecordId === consultationRecordId)}
              patientId={encounter?.patientId as string}
              pregnancyAssessment={pregnancyAssessment.data}
              onFinalized={() => navigate('/doctor')}
            />
          </div>
          {visitedTabs.prescription && <div className="consultation-tab-panel" hidden={tab !== 'prescription'}>
            <PrescriptionTab
              key={encounterId}
              encounterId={encounterId}
              encounter={encounter}
              allergies={allergies ?? []}
              patientAge={patientAge}
              triageWeightKg={vitals?.weightKg}
              lines={rxLines}
              setLines={setRxLines}
              queryClient={queryClient}
              pregnancyAssessment={pregnancyAssessment.data}
              pregnancyAssessmentLoading={pregnancyAssessment.isLoading}
              pregnancyAssessmentError={pregnancyAssessment.isError}
            />
          </div>}
          {visitedTabs.lab && <div className="consultation-tab-panel" hidden={tab !== 'lab'}><LabTab key={encounterId} encounterId={encounterId} encounter={encounter} lines={labLines} setLines={setLabLines} /></div>}
        </div>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Header + left panel
// ---------------------------------------------------------------------------

function ConsultationHeader({
  patient,
  encounter,
}: {
  patient?: PatientResponse;
  encounter?: EncounterResponse;
}) {
  const age = ageFromDob(patient?.dateOfBirth);
  return (
    <PageHeader title={<>{patient?.fullName ?? 'Loading patient…'}</>} description={<span className="consultation-patient-meta"><span>Hospital no. <strong>{patient?.hospitalNo ?? '—'}</strong></span><span>{age != null ? `${age} years` : 'Age unavailable'} · {patient?.gender ?? 'Gender unavailable'}</span><span>{encounter?.payerType ?? 'Payer pending'}</span></span>}>
      {encounter?.type === 'EMERGENCY' && <span className="badge badge-critical">Emergency</span>}
      {encounter?.state && <span className="badge badge-info">{encounter.state.replaceAll('_', ' ')}</span>}
    </PageHeader>
  );
}

function TriagePanel({
  triage,
  vitals,
}: {
  triage?: CompletedTriageAssessmentResponse;
  vitals?: VitalSignsResponse;
}) {
  return (
    <div style={{ background: 'var(--bg-surface)', border: '1px solid var(--border)', borderRadius: 'var(--radius-lg)', padding: 'var(--space-3)' }}>
      <h2 style={{ fontSize: 'var(--text-sm)', textTransform: 'uppercase', color: 'var(--text-muted)', marginTop: 0 }}>
        Triage summary
      </h2>
      {vitals && (
        <div style={{ fontSize: 'var(--text-xs)', color: 'var(--text-muted)', marginBottom: 4 }}>
          {vitals.context === 'CONSULTATION'
            ? 'Recorded at consultation'
            : vitals.context === 'TRIAGE'
              ? 'Recorded at triage'
              : 'Latest recorded'}
          {vitals.occurredAt ? ` · ${formatDateTime(vitals.occurredAt)}` : ''}
        </div>
      )}
      {vitals ? (
        <VitalsReadings vitals={vitals} />
      ) : (
        <FeedbackState>No vitals recorded.</FeedbackState>
      )}

      <hr style={{ border: 'none', borderTop: '1px solid var(--border)', margin: 'var(--space-3) 0' }} />

      {/* 07-doctor.md §5.2 — pain/fall/infection and any historical pregnancy status as recorded at
          triage. Shown read-only here ("triage's original stands"); a formal
          doctor re-assessment is a new record, out of this view's scope. */}
      <div style={{ fontSize: 'var(--text-sm)' }}>
        <div style={{ fontWeight: 'var(--weight-medium)', textTransform: 'uppercase', color: 'var(--text-muted)', fontSize: 'var(--text-xs)' }}>
          Pain &amp; risk assessment
        </div>
        <div style={{ marginTop: 4 }}>
          <strong>Pain:</strong>{' '}
          {triage?.hasPain
            ? `Yes${triage.painScore != null ? ` (${triage.painScore}/10)` : ''}${triage.painLocation ? ` — ${triage.painLocation}` : ''}`
            : 'No'}
        </div>
        <div style={{ marginTop: 4 }}>
          <strong>Fall risk:</strong>{' '}
          {triage?.fallRisk ? `Yes${triage.fallScore != null ? ` (score ${triage.fallScore})` : ''}` : 'No'}
        </div>
        <div style={{ marginTop: 4 }}>
          <strong>Infectious disease risk:</strong> {triage?.infectionRisk ? 'Yes' : 'No'}
        </div>
        {triage?.pregnancyStatus && (
          <div style={{ marginTop: 4 }}>
            <strong>Pregnancy:</strong> {triage.pregnancyStatus.toLowerCase()}
            {triage.gestationalWeeks != null ? ` · ${triage.gestationalWeeks} weeks` : ''}
          </div>
        )}
      </div>

      {/* root CLAUDE.md "Safety": allergies render inline and unmissable, never collapsed. */}
      <div style={{ marginTop: 'var(--space-3)' }}>
        <div style={{ fontSize: 'var(--text-sm)', fontWeight: 'var(--weight-medium)', color: 'var(--critical)' }}>Allergies</div>
        <TriagePanelAllergies triageAllergiesText={triage?.allergies} />
      </div>
    </div>
  );
}

// Renders the recorded vitals, flagging any reading the backend marked
// out-of-range for the patient's age band (abnormalVitalTypes, populated by
// VitalReferenceRangeEvaluator at record time). Matches EncounterDetailPage's
// vitals block exactly — a warning banner plus per-reading orange value and an
// "out of range" badge. Colour is never the only signal (frontend/CLAUDE.md
// accessibility): the ⚠ icon, the badge text, and role="alert" carry it too.
// Reading keys match the VitalType enum names (see VitalSignsController).
function VitalsReadings({ vitals }: { vitals: VitalSignsResponse }) {
  const abnormal = new Set(vitals.abnormalVitalTypes ?? []);
  const rows: { label: string; value: string; abnormalKeys?: string[] }[] = [
    { label: 'Temp', value: `${vitals.readings?.TEMPERATURE ?? '—'} °C`, abnormalKeys: ['TEMPERATURE'] },
    {
      label: 'BP',
      value: `${vitals.readings?.SYSTOLIC_BP ?? '—'}/${vitals.readings?.DIASTOLIC_BP ?? '—'}`,
      abnormalKeys: ['SYSTOLIC_BP', 'DIASTOLIC_BP'],
    },
    { label: 'Pulse', value: `${vitals.readings?.PULSE ?? '—'} bpm`, abnormalKeys: ['PULSE'] },
    { label: 'SpO₂', value: `${vitals.readings?.SPO2 ?? '—'}%`, abnormalKeys: ['SPO2'] },
    ...(vitals.readings?.RESPIRATORY_RATE != null
      ? [{ label: 'Resp. rate', value: `${vitals.readings.RESPIRATORY_RATE}/min`, abnormalKeys: ['RESPIRATORY_RATE'] }]
      : []),
    ...(vitals.weightKg != null || vitals.heightCm != null
      ? [{ label: 'Weight / height', value: `${vitals.weightKg != null ? `${vitals.weightKg}kg` : '—'} / ${vitals.heightCm != null ? `${vitals.heightCm}cm` : '—'}` }]
      : []),
    ...(vitals.bmi != null ? [{ label: 'BMI', value: vitals.bmi.toFixed(1) }] : []),
  ];
  const abnormalLabels = rows.filter((r) => (r.abnormalKeys ?? []).some((k) => abnormal.has(k))).map((r) => r.label);

  return (
    <>
      {abnormalLabels.length > 0 && (
        <div
          role="alert"
          style={{
            display: 'flex',
            alignItems: 'flex-start',
            gap: 'var(--space-2)',
            padding: 'var(--space-2)',
            marginBottom: 'var(--space-2)',
            border: '1px solid var(--warning)',
            background: 'var(--warning-bg)',
            borderRadius: 'var(--radius-sm)',
            color: 'var(--warning)',
            fontSize: 'var(--text-sm)',
          }}
        >
          <span aria-hidden="true" style={{ fontWeight: 'var(--weight-bold)' }}>⚠</span>
          <span>
            <strong>{abnormalLabels.length}</strong> vital {abnormalLabels.length === 1 ? 'sign is' : 'signs are'} outside the
            reference range for this patient&rsquo;s age band: <strong>{abnormalLabels.join(', ')}</strong>.
          </span>
        </div>
      )}
      <dl className="clinical-grid" style={{ fontSize: 'var(--text-sm)', display: 'grid', gridTemplateColumns: '1fr auto', gap: '2px 8px', margin: 0 }}>
        {rows.map((row) => {
          const isAbnormal = (row.abnormalKeys ?? []).some((k) => abnormal.has(k));
          return (
            <Fragment key={row.label}>
              <dt>{row.label}</dt>
              <dd className="tabular" style={{ margin: 0, display: 'flex', gap: 'var(--space-1)', alignItems: 'center', justifyContent: 'flex-end' }}>
                <span style={isAbnormal ? { color: 'var(--warning)', fontWeight: 'var(--weight-medium)' } : undefined}>{row.value}</span>
                {isAbnormal && (
                  <span className="badge badge-warning" title="Outside the reference range for this patient's age band" aria-label="Out of range">
                    out of range
                  </span>
                )}
              </dd>
            </Fragment>
          );
        })}
      </dl>
    </>
  );
}

function TriagePanelAllergies({ triageAllergiesText }: { triageAllergiesText?: string }) {
  if (!triageAllergiesText) {
    return <div style={{ fontSize: 'var(--text-sm)', color: 'var(--text-muted)' }}>None recorded at triage.</div>;
  }
  return (
    <div
      style={{
        marginTop: 4,
        padding: 'var(--space-2)',
        background: 'var(--critical-bg)',
        color: 'var(--critical)',
        borderRadius: 'var(--radius-sm)',
        fontSize: 'var(--text-sm)',
      }}
    >
      {triageAllergiesText}
    </div>
  );
}

// 07-doctor.md §5.1: recording vitals during consultation is optional — triage
// usually captures them — but a doctor may re-measure. Permission-gated on
// VITALS_CREATE (the DOCTOR role holds it; the server re-checks, scoped to the
// encounter's department). Posts context=CONSULTATION (pinned server-side) and
// invalidates the vitals query so the panel above reflects the new reading.
// Optional-blank numeric fields are stripped to undefined rather than coerced
// to 0 — "not recorded" and "zero" are different clinical statements.
const optionalNumber = z.preprocess(
  (v) => (v === '' || v == null ? undefined : v),
  z.coerce.number().optional(),
);
// 07-doctor.md §5.1: every field is optional — the doctor records only what
// they actually measured. The form just requires that at least one reading is
// present (an empty submission is a mistake, mirrored by a server-side guard
// in RecordVitalSignsService).
const vitalsSchema = z
  .object({
    temperatureC: optionalNumber,
    systolicMmHg: optionalNumber,
    diastolicMmHg: optionalNumber,
    pulseBpm: optionalNumber,
    respiratoryRate: optionalNumber,
    spo2Pct: optionalNumber,
    weightKg: optionalNumber,
    heightCm: optionalNumber,
    avpu: z.enum(['ALERT', 'VOICE', 'PAIN', 'UNRESPONSIVE']).optional().or(z.literal('')),
    bloodGlucoseMmol: optionalNumber,
    painScore: z.preprocess(
      (v) => (v === '' || v == null ? undefined : v),
      z.coerce.number().int().min(0).max(10).optional(),
    ),
  })
  .refine(
    (v) =>
      [
        v.temperatureC,
        v.systolicMmHg,
        v.diastolicMmHg,
        v.pulseBpm,
        v.respiratoryRate,
        v.spo2Pct,
        v.weightKg,
        v.heightCm,
        v.bloodGlucoseMmol,
        v.painScore,
      ].some((n) => n != null) || (v.avpu !== undefined && v.avpu !== ''),
    { message: 'Record at least one vital sign.', path: ['temperatureC'] },
  );
type VitalsValues = z.infer<typeof vitalsSchema>;

function RecordVitalsCard({ encounterId }: { encounterId: string }) {
  const { accessToken } = useAuth();
  const queryClient = useQueryClient();
  const canRecord = usePermission('VITALS_CREATE');
  const [showForm, setShowForm] = useState(false);

  // The doctor's own consultation readings, shown here (newest first) so a
  // recording is visibly confirmed — kept separate from the Triage summary so
  // it never overwrites the triage reading.
  const { data: vitalsList } = useQuery({
    queryKey: ['vital-signs', encounterId],
    queryFn: () => fetchVitalSignsByEncounter(encounterId, accessToken as string),
    enabled: accessToken != null,
  });
  const latestConsultationVitals = vitalsList?.find((v) => v.context === 'CONSULTATION');

  const {
    register,
    handleSubmit,
    reset,
    formState: { errors },
  } = useForm<VitalsValues>({ resolver: zodResolver(vitalsSchema) });

  const submit = useMutation({
    mutationFn: (values: VitalsValues) =>
      recordConsultationVitals(
        encounterId,
        {
          temperatureC: values.temperatureC,
          systolicMmHg: values.systolicMmHg,
          diastolicMmHg: values.diastolicMmHg,
          pulseBpm: values.pulseBpm,
          respiratoryRate: values.respiratoryRate,
          spo2Pct: values.spo2Pct,
          weightKg: values.weightKg,
          heightCm: values.heightCm,
          avpu: values.avpu ? values.avpu : undefined,
          bloodGlucoseMmol: values.bloodGlucoseMmol,
          painScore: values.painScore,
          occurredAt: new Date().toISOString(),
        },
        accessToken as string,
      ),
    onSuccess: () => {
      reset();
      setShowForm(false);
      queryClient.invalidateQueries({ queryKey: ['vital-signs', encounterId] });
    },
  });

  if (!canRecord) return null;

  return (
    <div style={{ background: 'var(--bg-surface)', border: '1px solid var(--border)', borderRadius: 'var(--radius-lg)', padding: 'var(--space-3)' }}>
      <h2 style={{ fontSize: 'var(--text-sm)', textTransform: 'uppercase', color: 'var(--text-muted)', marginTop: 0 }}>
        Vital signs
      </h2>

      {latestConsultationVitals && !showForm && (
        <div style={{ marginBottom: 'var(--space-3)' }}>
          <div style={{ fontSize: 'var(--text-xs)', color: 'var(--text-muted)', marginBottom: 4 }}>
            Recorded at consultation
            {latestConsultationVitals.occurredAt ? ` · ${formatDateTime(latestConsultationVitals.occurredAt)}` : ''}
          </div>
          <VitalsReadings vitals={latestConsultationVitals} />
        </div>
      )}

      <button type="button" className="btn btn-secondary" onClick={() => setShowForm((v) => !v)} style={{ width: '100%' }}>
        {showForm ? 'Cancel' : latestConsultationVitals ? 'Record again' : 'Record vitals'}
      </button>

      {showForm && (
        <form
          onSubmit={handleSubmit((v) => submit.mutate(v))}
          noValidate
          style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 'var(--space-2)', marginTop: 'var(--space-3)' }}
        >
          <VitalField label="Temp (°C)" error={errors.temperatureC?.message}>
            <input className="clinical-control" type="text" inputMode="decimal" {...register('temperatureC')} style={vitalInputStyle} />
          </VitalField>
          <VitalField label="Pulse (bpm)" error={errors.pulseBpm?.message}>
            <input className="clinical-control" type="text" inputMode="decimal" {...register('pulseBpm')} style={vitalInputStyle} />
          </VitalField>
          <VitalField label="Systolic (mmHg)" error={errors.systolicMmHg?.message}>
            <input className="clinical-control" type="text" inputMode="decimal" {...register('systolicMmHg')} style={vitalInputStyle} />
          </VitalField>
          <VitalField label="Diastolic (mmHg)" error={errors.diastolicMmHg?.message}>
            <input className="clinical-control" type="text" inputMode="decimal" {...register('diastolicMmHg')} style={vitalInputStyle} />
          </VitalField>
          <VitalField label="Resp. rate" error={errors.respiratoryRate?.message}>
            <input className="clinical-control" type="text" inputMode="decimal" {...register('respiratoryRate')} style={vitalInputStyle} />
          </VitalField>
          <VitalField label="SpO₂ (%)" error={errors.spo2Pct?.message}>
            <input className="clinical-control" type="text" inputMode="decimal" {...register('spo2Pct')} style={vitalInputStyle} />
          </VitalField>
          <VitalField label="Weight (kg)" error={errors.weightKg?.message}>
            <input className="clinical-control" type="text" inputMode="decimal" {...register('weightKg')} style={vitalInputStyle} />
          </VitalField>
          <VitalField label="Height (cm)" error={errors.heightCm?.message}>
            <input className="clinical-control" type="text" inputMode="decimal" {...register('heightCm')} style={vitalInputStyle} />
          </VitalField>
          <VitalField label="AVPU">
            <select className="clinical-control" {...register('avpu')} style={vitalInputStyle}>
              <option value="">—</option>
              <option value="ALERT">Alert</option>
              <option value="VOICE">Voice</option>
              <option value="PAIN">Pain</option>
              <option value="UNRESPONSIVE">Unresponsive</option>
            </select>
          </VitalField>
          <VitalField label="Glucose (mmol/L)">
            <input className="clinical-control" type="text" inputMode="decimal" {...register('bloodGlucoseMmol')} style={vitalInputStyle} />
          </VitalField>
          <VitalField label="Pain (0–10)" error={errors.painScore?.message}>
            <input className="clinical-control" type="text" inputMode="numeric" {...register('painScore')} style={vitalInputStyle} />
          </VitalField>

          <div style={{ gridColumn: '1 / -1' }}>
            {submit.isError && <div className="form-error" style={{ marginBottom: 'var(--space-2)' }}>{errorMessage(submit.error)}</div>}
            <button type="submit" className="btn btn-primary" disabled={submit.isPending} style={{ width: '100%' }}>
              {submit.isPending ? 'Saving…' : 'Save vitals'}
            </button>
          </div>
        </form>
      )}
    </div>
  );
}

function VitalField({ label, error, children }: { label: string; error?: string; children: React.ReactNode }) {
  return (
    <label style={{ fontSize: 'var(--text-xs)', color: 'var(--text-secondary)' }}>
      {label}
      {children}
      {error && <div className="field-error">{error}</div>}
    </label>
  );
}

const vitalInputStyle: CSSProperties = {
  display: 'block',
  width: '100%',
  marginTop: 2,
  padding: 'var(--space-2)',
  border: '1px solid var(--border-strong)',
  borderRadius: 'var(--radius)',
  font: 'inherit',
};

// ---------------------------------------------------------------------------
// Tab bar with running total — 08-doctor-navigation.md §6.1, suppressed for EMERGENCY.
// ---------------------------------------------------------------------------

function TabBar({
  tab,
  onChange,
  rxTotalMinor,
  labTotalMinor,
  grandTotalMinor,
  suppressTotal,
}: {
  tab: Tab;
  onChange: (t: Tab) => void;
  rxTotalMinor: number;
  labTotalMinor: number;
  grandTotalMinor: number;
  suppressTotal: boolean;
}) {
  const tabDef: { key: Tab; label: string }[] = [
    { key: 'consultation', label: 'Consultation' },
    { key: 'prescription', label: suppressTotal ? 'Prescription' : `Prescription · ${formatMoney(rxTotalMinor, 'TZS')}` },
    { key: 'lab', label: suppressTotal ? 'Lab Requests' : `Lab Requests · ${formatMoney(labTotalMinor, 'TZS')}` },
  ];
  return (
    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 'var(--space-3)', alignItems: 'center', justifyContent: 'space-between', borderBottom: '1px solid var(--border)', marginBottom: 'var(--space-4)' }}>
      <nav aria-label="Consultation sections" className="queue-filters">
        {tabDef.map((t) => (
          <button
            key={t.key}
            onClick={() => onChange(t.key)}
            type="button"
            className="queue-filter"
            aria-pressed={tab === t.key}
          >
            {t.label}
          </button>
        ))}
      </nav>
      {!suppressTotal && (
        <div style={{ fontWeight: 'var(--weight-medium)' }}>Total {formatMoney(grandTotalMinor, 'TZS')}</div>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Consultation tab
// ---------------------------------------------------------------------------

interface ConsultationFormValues {
  historyOfPresentingIllness: string;
  pastMedicalHistory: string;
  pastSurgicalHistory: string;
  comorbidities: string;
  familySocialHistory: string;
  physicalExamination: string;
  clinicalNotes: string;
  treatmentPlan: string;
}

function ConsultationTab({
  encounterId,
  consultationRecordId,
  ownRecord,
  priorRecords,
  priorDiagnoses,
  referralHistory,
  allergies,
  diagnoses,
  patientId,
  pregnancyAssessment,
  onFinalized,
}: {
  encounterId: string;
  consultationRecordId: string;
  ownRecord?: ConsultationRecordResponse;
  priorRecords: ConsultationRecordResponse[];
  priorDiagnoses: DiagnosisResponse[];
  referralHistory: ConsultationReferralSummary[];
  allergies: AllergyRecordResponse[];
  diagnoses: DiagnosisResponse[];
  patientId: string;
  pregnancyAssessment?: PregnancyAssessmentResponse;
  onFinalized: () => void;
}) {
  const { accessToken } = useAuth();
  const queryClient = useQueryClient();
  const navigate = useNavigate();

  const [values, setValues] = useState<ConsultationFormValues>({
    historyOfPresentingIllness: '',
    pastMedicalHistory: '',
    pastSurgicalHistory: '',
    comorbidities: '',
    familySocialHistory: '',
    physicalExamination: '',
    clinicalNotes: '',
    treatmentPlan: '',
  });
  // Read by the autosave interval (below) instead of `values` directly, so
  // that effect's dependency list doesn't change on every keystroke — a
  // setInterval whose *effect* is torn down and rebuilt every edit never
  // survives a full 20s window during continuous typing, silently
  // defeating "autosave every 20s" (backend/CLAUDE.md §10).
  const valuesRef = useRef(values);
  useEffect(() => {
    valuesRef.current = values;
  }, [values]);
  // Set the moment the doctor edits a field, before the hydration fetch
  // may have resolved — guards against the hydration effect below
  // overwriting text already typed with the (still-empty, for a new
  // record) server response.
  const touchedRef = useRef(false);
  const dirtyRef = useRef(false);

  const [hydrated, setHydrated] = useState(false);
  useEffect(() => {
    if (hydrated || !ownRecord) return;
    if (!touchedRef.current) {
      setValues({
        historyOfPresentingIllness: ownRecord.historyOfPresentingIllness ?? '',
        pastMedicalHistory: ownRecord.pastMedicalHistory ?? '',
        pastSurgicalHistory: ownRecord.pastSurgicalHistory ?? '',
        comorbidities: ownRecord.comorbidities ?? '',
        familySocialHistory: ownRecord.familySocialHistory ?? '',
        physicalExamination: ownRecord.physicalExamination ?? '',
        clinicalNotes: ownRecord.clinicalNotes ?? '',
        treatmentPlan: ownRecord.treatmentPlan ?? '',
      });
    }
    setHydrated(true);
  }, [ownRecord, hydrated]);

  const autosave = useMutation({
    scope: { id: `consultation-draft-${consultationRecordId}` },
    mutationFn: (v: ConsultationFormValues) => autosaveConsultationRecord(consultationRecordId, v, accessToken as string),
  });
  const [lastSavedAt, setLastSavedAt] = useState<Date | null>(null);
  const [autosaveFailed, setAutosaveFailed] = useState(false);

  const triggerAutosave = useCallback(() => {
    if (!dirtyRef.current) return;
    dirtyRef.current = false;
    autosave.mutate(valuesRef.current, {
      onSuccess: () => {
        setLastSavedAt(new Date());
        setAutosaveFailed(false);
      },
      onError: () => { dirtyRef.current = true; setAutosaveFailed(true); },
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // §10: autosave every 20s, keyed to (encounter_id, author_id) server-side.
  // A stable triggerAutosave (reading valuesRef, not `values`, above) means
  // this effect only re-runs on the hydrated flag flipping, not per edit.
  useEffect(() => {
    if (!hydrated) return;
    const interval = setInterval(triggerAutosave, 20_000);
    return () => clearInterval(interval);
  }, [hydrated, triggerAutosave]);

  function field(key: keyof ConsultationFormValues) {
    return {
      value: values[key],
      onChange: (e: React.ChangeEvent<HTMLTextAreaElement>) => {
        touchedRef.current = true;
        dirtyRef.current = true;
        setValues((v) => ({ ...v, [key]: e.target.value }));
      },
      onBlur: triggerAutosave,
    };
  }

  // Diagnosis picker
  const [clarifier, setClarifier] = useState('');
  const [certainty, setCertainty] = useState<DiagnosisCertainty>('PROVISIONAL');
  const [isPrimary, setIsPrimary] = useState(diagnoses.length === 0);
  // The diagnoses query is still empty on first render (fetch in flight),
  // so the useState initializer above can default to `true` for an
  // encounter that already has a primary diagnosis. Re-derive once the
  // real list is in — keyed on length, not identity, so it doesn't
  // override a manual toggle while diagnoses.length is unchanged.
  useEffect(() => {
    setIsPrimary(diagnoses.length === 0);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [diagnoses.length]);
  const [selectedCode, setSelectedCode] = useState<Icd10SearchResult | null>(null);
  const latestIcd10SearchLogId = useRef<string | null>(null);

  // §4/§5.3 — a provisional diagnosis is often confirmed only once lab results
  // return. When the doctor flags that confirmation is pending results, block
  // adding a Final (confirmed) diagnosis until this encounter actually has a
  // released lab result. "Results returned" is a real signal, not a guess: a
  // lab order reaches status COMPLETED (LabOrderController#toHistoryResponse)
  // only when a result has been released against it.
  const canReadLabs = usePermission('LAB_RESULT_READ');
  const { data: labOrders } = useQuery({
    queryKey: ['lab-orders', 'by-encounter', encounterId],
    queryFn: () => fetchLabOrdersByEncounter(encounterId, accessToken as string),
    enabled: accessToken != null && canReadLabs,
    staleTime: 30_000,
  });
  const labResultsReturned = (labOrders ?? []).some((o) => o.status === 'COMPLETED');
  const [pendingLabConfirmation, setPendingLabConfirmation] = useState(false);
  const finalBlockedByLab = pendingLabConfirmation && !labResultsReturned;
  // If the gate flips on while "Final (confirmed)" is selected, drop back to
  // Provisional so the certainty picker can never submit a blocked value.
  useEffect(() => {
    if (finalBlockedByLab && certainty === 'CONFIRMED') {
      setSelectedCode(null);
      setCertainty('PROVISIONAL');
    }
  }, [finalBlockedByLab, certainty]);

  const addDiagnosisMutation = useMutation({
    mutationFn: () =>
      addDiagnosis(
        consultationRecordId,
        { icd10Code: selectedCode!.code as string, freeTextClarifier: clarifier || undefined, certainty, isPrimary },
        accessToken as string,
      ),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['diagnoses', encounterId] });
      setSelectedCode(null);
      setClarifier('');
      setIsPrimary(false);
    },
  });
  const removeDiagnosisMutation = useMutation({
    mutationFn: (diagnosisId: string) => removeDiagnosis(consultationRecordId, diagnosisId, accessToken as string),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['diagnoses', encounterId] }),
  });

  // Disposition + finalize
  const [disposition, setDisposition] = useState<DispositionChoice | ''>('');
  const [referralProviderId, setReferralProviderId] = useState('');
  const [referralReason, setReferralReason] = useState('');
  const { data: referralCandidates, isLoading: referralCandidatesLoading,
    isError: referralCandidatesError, refetch: refetchReferralCandidates } = useQuery({
    queryKey: ['internal-referral-candidates', encounterId],
    queryFn: () => fetchInternalReferralCandidates(encounterId, accessToken as string),
    enabled: !!accessToken && disposition === 'INTERNAL_REFERRAL',
  });
  const selectedReferral = referralCandidates?.find((candidate) => candidate.providerId === referralProviderId);
  const [wardClass, setWardClass] = useState<WardClass>('GENERAL');
  const [nurseId, setNurseId] = useState<string>('');
  const [shift, setShift] = useState<Shift>(currentShift());
  const [followUpDate, setFollowUpDate] = useState('');
  const [followUpTime, setFollowUpTime] = useState('09:00');
  const [clinicClock, setClinicClock] = useState(() => new Date());
  useEffect(() => {
    const timer = window.setInterval(() => setClinicClock(new Date()), 30_000);
    return () => window.clearInterval(timer);
  }, []);
  const clinicLimits = clinicDateTimeLimits(clinicClock);
  const clinicTimeInvalid = !!followUpDate && !!followUpTime &&
    new Date(`${followUpDate}T${followUpTime}:00+03:00`).getTime() <= clinicClock.getTime();
  const [followUpDepartment, setFollowUpDepartment] = useState('');
  const [followUpCategory, setFollowUpCategory] = useState('');
  const [followUpClinic, setFollowUpClinic] = useState('');
  const [followUpInstructions, setFollowUpInstructions] = useState('');
  const [retrospective, setRetrospective] = useState(false);
  const [retrospectiveNote, setRetrospectiveNote] = useState('');

  // The encounter query the parent already ran is cached under this same
  // key — this hits the cache and returns instantly, no re-fetch.
  const { data: encounterForFacility } = useQuery({
    queryKey: ['encounters', encounterId],
    queryFn: () => fetchEncounterById(encounterId, accessToken as string),
    enabled: accessToken != null,
  });
  const facilityId = encounterForFacility?.facilityId;

  const categories = useQuery({ queryKey: ['clinic-categories'], queryFn: () => fetchClinicCategories(accessToken as string), enabled: !!accessToken });
  const clinicUnits = useQuery({ queryKey: ['clinic-catalogue'], queryFn: () => fetchClinicCatalogue(accessToken as string), enabled: !!accessToken });
  const selectableClinics = (clinicUnits.data ?? []).filter(u =>
    u.active && u.consultationEnabled && u.facilityId === facilityId);
  const selectableCategories = (categories.data ?? []).filter(c =>
    c.active && selectableClinics.some(u => u.categoryId === c.id));
  const clinicPlans = useQuery({ queryKey: ['appointments', 'plans', patientId], queryFn: () => fetchPatientClinicPlans(patientId, accessToken as string), enabled: !!accessToken && !!patientId });
  const clinicHistory = useQuery({ queryKey: ['appointments', 'patient', patientId], queryFn: () => fetchPatientAppointments(patientId, accessToken as string), enabled: !!accessToken && !!patientId });
  const activePlans = clinicPlans.data?.filter(p => p.active) ?? [];
  const saveClinic = useMutation({
    mutationFn: async () => {
      if (!followUpDepartment || !followUpClinic.trim() || !followUpDate) {
        throw new Error('Choose a clinic, department and return date.');
      }
      return scheduleClinicVisit({ patientId, sourceEncounterId: encounterId,
        departmentId: followUpDepartment, clinicName: followUpClinic.trim(),
        scheduledAt: scheduledClinicInstant(followUpDate, followUpTime),
        instructions: followUpInstructions || undefined }, accessToken as string);
    },
    onSuccess: () => { setFollowUpDate(''); queryClient.invalidateQueries({ queryKey: ['appointments'] }); },
  });
  const [manageDate, setManageDate] = useState('');
  const manageClinic = useMutation({ mutationFn: (id: string) => rescheduleClinicVisit(id, {
    scheduledAt: new Date(`${manageDate}T09:00:00+03:00`).toISOString(),
    instructions: clinicHistory.data?.find(a => a.id === id)?.notes,
  }, accessToken as string), onSuccess: () => { queryClient.invalidateQueries({ queryKey: ['appointments'] }); setManageDate(''); } });
  const closeClinic = useMutation({ mutationFn: (id: string) => closeClinicPlan(id, accessToken as string),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['appointments'] }) });

  // Nurse workload — only fetched once the doctor picks Admit-to-ward
  // (nurse picker is hidden otherwise, no reason to hit the endpoint).
  // Refetches every 30s so a stale count doesn't cause the doctor to
  // over-assign a nurse who's just picked up a patient elsewhere.
  const {
    data: nurses,
    isLoading: nursesLoading,
    isError: nursesError,
    error: nursesErrorValue,
  } = useQuery({
    queryKey: ['nurses', 'workload', facilityId],
    queryFn: () => fetchNurseWorkload(facilityId as string, accessToken as string),
    enabled: accessToken != null && disposition === 'ADMIT_TO_WARD' && !!facilityId,
    refetchInterval: 30_000,
  });

  const finalizeMutation = useMutation({
    // §7.2: follow-up is optional, doctor-only booking, created alongside
    // finalize rather than as a separate action — the date/instructions
    // fields on this screen only mean something if they actually create
    // the appointment the receptionist's read-only Follow-ups list shows.
    //
    // Admit-to-ward is a distinct backend action (POST /api/admissions),
    // not a value of the FinalizeConsultationRequest enum: the admission
    // service does the encounter transition and the consultation
    // finalization itself, in one transaction — calling finalize
    // separately would double-transition. Optional nurse assignment chains
    // after admit: it's not part of admitPatient's own request shape.
    mutationFn: async () => {
      if (followUpDate && (!followUpDepartment || !followUpClinic.trim())) throw new Error('Choose a clinic program and department.');
      const clinicScheduledAt = followUpDate ? scheduledClinicInstant(followUpDate, followUpTime) : undefined;
      if (followUpDate && clinicHistory.data?.some(a => a.status === 'SCHEDULED' && a.departmentId === followUpDepartment && a.clinic?.toLowerCase() === followUpClinic.trim().toLowerCase())) {
        throw new Error('This clinic already has a scheduled visit. Reschedule it below.');
      }
      if (disposition === 'ADMIT_TO_WARD') {
        const admission = await admitPatient(
          {
            encounterId,
            orderedWardClass: wardClass,
            retrospectiveCompletion: retrospective,
            retrospectiveNote: retrospective ? retrospectiveNote : undefined,
          },
          accessToken as string,
        );
        if (nurseId && admission.id) {
          await assignNurse(
            admission.id,
            {
              nurseId,
              shift,
              assignmentDate: new Date().toISOString().slice(0, 10),
            },
            accessToken as string,
          );
        }
      } else {
        await finalizeConsultation(
          encounterId,
          { disposition: disposition as DispositionOutcome, retrospectiveCompletion: retrospective,
            retrospectiveNote: retrospective ? retrospectiveNote : undefined,
            destinationProviderId: disposition === 'INTERNAL_REFERRAL' ? referralProviderId : undefined,
            referralReason: disposition === 'INTERNAL_REFERRAL' ? referralReason.trim() : undefined },
          accessToken as string,
        );
      }
      if (clinicScheduledAt) {
        await scheduleClinicVisit({
          patientId, sourceEncounterId: encounterId,
          departmentId: followUpDepartment,
          clinicName: followUpClinic.trim(),
          scheduledAt: clinicScheduledAt,
          instructions: followUpInstructions || undefined,
        }, accessToken as string);
      }
    },
    onSuccess: () => onFinalized(),
  });

  const markAwaitingResultsMutation = useMutation({
    mutationFn: () => markAwaitingResults(encounterId, accessToken as string),
    onSuccess: () => onFinalized(),
  });

  const requiredMissing =
    !values.historyOfPresentingIllness.trim() || !values.physicalExamination.trim() || !values.treatmentPlan.trim();
  const canFinalize = !requiredMissing && diagnoses.some((d) => d.isPrimary) &&
    diagnoses.some((d) => d.certainty === 'CONFIRMED') && disposition !== '' &&
    (disposition !== 'INTERNAL_REFERRAL' || (selectedReferral?.feeAmountMinor != null && !!referralReason.trim())) &&
    (!retrospective || retrospectiveNote.trim().length >= 20);
  const blockersRef = useRef<HTMLParagraphElement | null>(null);
  function attemptFinalize(action: () => void) {
    if (!canFinalize) {
      blockersRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
      return;
    }
    action();
  }

  // Human-readable list of what's still missing — surfaced under the
  // finalize / surgery button so a doctor never sees a disabled button
  // without knowing which section to go back to. Matches the exact
  // guards in canFinalize above so the list can never disagree with the
  // enabled state.
  const finalizeBlockers = (() => {
    const missing: string[] = [];
    if (!values.historyOfPresentingIllness.trim()) missing.push('History of presenting illness');
    if (!values.physicalExamination.trim()) missing.push('Physical examination');
    if (!values.treatmentPlan.trim()) missing.push('Treatment plan');
    if (!diagnoses.some((d) => d.isPrimary)) missing.push('A diagnosis marked Primary');
    if (!diagnoses.some((d) => d.certainty === 'CONFIRMED')) missing.push('Final diagnosis');
    if (disposition === '') missing.push('Select a disposition');
    if (disposition === 'INTERNAL_REFERRAL' && selectedReferral?.feeAmountMinor == null) missing.push('Select a receiving clinician with a configured fee');
    if (disposition === 'INTERNAL_REFERRAL' && !referralReason.trim()) missing.push('Referral reason');
    if (retrospective && retrospectiveNote.trim().length < 20) missing.push('Retrospective note (min 20 characters)');
    return missing;
  })();

  return (
    <div className="consultation-form">
      <AllergyReconciliation patientId={patientId} encounterId={encounterId} allergies={allergies} />

      {referralHistory.length > 0 && <FormSection title="Referral history">
        {referralHistory.map((referral) => <p key={referral.id}>
          {formatDateTime(referral.referredAt)} · {referral.sourceUsername}: {referral.reason}
        </p>)}
      </FormSection>}

      {priorRecords.length > 0 && <FormSection title="Earlier consultations in this visit">
        {priorRecords.map((record) => <div key={record.id} className="form-field">
          <strong>Completed {record.completedAt ? formatDateTime(record.completedAt) : 'earlier'}</strong>
          <p>History: {record.historyOfPresentingIllness || '—'}</p>
          <p>Examination: {record.physicalExamination || '—'}</p>
          <p>Treatment plan: {record.treatmentPlan || '—'}</p>
          <p>Diagnoses: {priorDiagnoses.filter((diagnosis) => diagnosis.consultationRecordId === record.id)
            .map((diagnosis) => `${diagnosis.icd10Code} ${diagnosis.icd10TitleSnapshot}`).join('; ') || '—'}</p>
        </div>)}
      </FormSection>}

      <FormSection title="Consultation note">
        <PregnancyAssessmentField encounterId={encounterId} assessment={pregnancyAssessment} optional />
        <FormRow label="History of presenting illness *">
          <textarea className="clinical-control" rows={4} {...field('historyOfPresentingIllness')} />
        </FormRow>
        <FormRow label="Past medical history">
          <textarea className="clinical-control" rows={2} {...field('pastMedicalHistory')} />
        </FormRow>
        <FormRow label="Past surgical history">
          <textarea className="clinical-control" rows={2} {...field('pastSurgicalHistory')} />
        </FormRow>
        <FormRow label="Comorbidities">
          <textarea className="clinical-control" rows={2} {...field('comorbidities')} placeholder="e.g. hypertension, type 2 diabetes, HIV" />
        </FormRow>
        <FormRow label="Family & social history">
          <textarea className="clinical-control" rows={2} {...field('familySocialHistory')} placeholder="Family history, smoking, alcohol, occupation, living situation" />
        </FormRow>
        <FormRow label="Physical examination *">
          <textarea className="clinical-control" rows={4} {...field('physicalExamination')} />
        </FormRow>
        <FormRow label="Clinical notes">
          <textarea className="clinical-control" rows={3} {...field('clinicalNotes')} />
        </FormRow>
      </FormSection>

      <FormSection title="Diagnosis">
        <div className="form-field">
          <label>Provisional diagnosis *</label>
          <DiagnosisGroup items={diagnoses.filter((d) => d.certainty === 'PROVISIONAL')} emptyHint="Search and add a provisional diagnosis below."
            onRemove={(id) => removeDiagnosisMutation.mutate(id)} removingId={removeDiagnosisMutation.isPending ? removeDiagnosisMutation.variables : undefined} consultationRecordId={consultationRecordId} />
          <Combobox<Icd10SearchResult>
            label="Add provisional diagnosis"
            placeholder="Search by disease title or ICD-10 code…"
            search={(q) => searchIcd10(q, undefined, accessToken as string).then((r) => {
              latestIcd10SearchLogId.current = r.searchLogId ?? null;
              return r.results ?? [];
            })}
            getKey={(o) => o.code as string}
            renderOption={(o) => <span>{o.title} <strong>{o.code}</strong></span>}
            onSelect={(o) => {
              setSelectedCode(o);
              setCertainty('PROVISIONAL');
              if (latestIcd10SearchLogId.current && o.code) recordIcd10Selection(latestIcd10SearchLogId.current, o.code, accessToken as string);
            }}
          />
        </div>
        {diagnoses.some((d) => d.certainty === 'PROVISIONAL') && (
          <div className="form-field">
            <Checkbox
              className="clinical-choice"
              checked={pendingLabConfirmation}
              onChange={(e) => setPendingLabConfirmation(e.target.checked)}
              label={<>Confirmation pending lab results</>}
            />
            {pendingLabConfirmation && (
              <p style={{ margin: '4px 0 0', fontSize: 'var(--text-sm)', color: labResultsReturned ? 'var(--green-600)' : 'var(--text-muted)' }}>
                {labResultsReturned
                  ? 'Lab results have returned for this encounter — you can now add a final (confirmed) diagnosis.'
                  : 'A final (confirmed) diagnosis is blocked until lab results return for this encounter.'}
              </p>
            )}
          </div>
        )}
        <div className="form-field">
          <label>Final diagnosis *</label>
          <DiagnosisGroup
            items={diagnoses.filter((d) => d.certainty === 'CONFIRMED')}
            onRemove={(id) => removeDiagnosisMutation.mutate(id)} removingId={removeDiagnosisMutation.isPending ? removeDiagnosisMutation.variables : undefined} consultationRecordId={consultationRecordId}
            emptyHint={
              finalBlockedByLab
                ? 'Awaiting lab results — confirmation is on hold (uncheck the box above to override).'
                : 'Search and add a final diagnosis below.'
            }
          />
          <Combobox<Icd10SearchResult>
            label="Add final diagnosis"
            placeholder="Search by disease title or ICD-10 code…"
            disabled={finalBlockedByLab}
            search={(q) => searchIcd10(q, undefined, accessToken as string).then((r) => {
              latestIcd10SearchLogId.current = r.searchLogId ?? null;
              return r.results ?? [];
            })}
            getKey={(o) => o.code as string}
            renderOption={(o) => <span>{o.title} <strong>{o.code}</strong></span>}
            onSelect={(o) => {
              setSelectedCode(o);
              setCertainty('CONFIRMED');
              if (latestIcd10SearchLogId.current && o.code) recordIcd10Selection(latestIcd10SearchLogId.current, o.code, accessToken as string);
            }}
          />
        </div>
        {removeDiagnosisMutation.isError && <p className="form-error">{errorMessage(removeDiagnosisMutation.error)}</p>}
        <div className="form-field">
          <label>Ruled out</label>
          <DiagnosisGroup items={diagnoses.filter((d) => d.certainty === 'RULED_OUT')} />
          <Combobox<Icd10SearchResult>
            label="Add ruled-out diagnosis"
            placeholder="Search by disease title or ICD-10 code…"
            search={(q) => searchIcd10(q, undefined, accessToken as string).then((r) => {
              latestIcd10SearchLogId.current = r.searchLogId ?? null;
              return r.results ?? [];
            })}
            getKey={(o) => o.code as string}
            renderOption={(o) => <span>{o.title} <strong>{o.code}</strong></span>}
            onSelect={(o) => {
              setSelectedCode(o);
              setCertainty('RULED_OUT');
              if (latestIcd10SearchLogId.current && o.code) recordIcd10Selection(latestIcd10SearchLogId.current, o.code, accessToken as string);
            }}
          />
        </div>
        {selectedCode && (
          <div style={{ marginTop: 'var(--space-2)', display: 'flex', gap: 'var(--space-2)', alignItems: 'flex-end', flexWrap: 'wrap' }}>
            <div>
              {certainty === 'PROVISIONAL' ? 'Provisional' : certainty === 'CONFIRMED' ? 'Final' : 'Ruled out'}: {selectedCode.title} <strong>({selectedCode.code})</strong>
            </div>
            <button type="button" className="btn btn-ghost" onClick={() => { setSelectedCode(null); setClarifier(''); }}>Clear selection</button>
            <input aria-label="Free-text clarifier" className="clinical-control"
              placeholder="Free-text clarifier"
              value={clarifier}
              onChange={(e) => setClarifier(e.target.value)}
              style={{ ...fieldStyle, width: 240 }}
            />
            <Checkbox  className="clinical-choice" checked={isPrimary} onChange={(e) => setIsPrimary(e.target.checked)} label={<>Primary</>} />
            <button
              type="button"
              className="btn btn-secondary"
              onClick={() => addDiagnosisMutation.mutate()}
              disabled={addDiagnosisMutation.isPending || (certainty === 'CONFIRMED' && finalBlockedByLab)}
            >
              Add {certainty === 'PROVISIONAL' ? 'provisional' : certainty === 'CONFIRMED' ? 'final' : 'ruled-out'} diagnosis
            </button>
          </div>
        )}
        {addDiagnosisMutation.isError && (
          <p className="form-error">{errorMessage(addDiagnosisMutation.error)}</p>
        )}
      </FormSection>

      <FormSection title="Treatment & disposition">
        <FormRow label="Treatment plan *">
          <textarea className="clinical-control" rows={4} {...field('treatmentPlan')} />
        </FormRow>
        <DropdownSelect label="Disposition" value={disposition} onChange={(value) => setDisposition(value as DispositionChoice)} placeholder="Select disposition…" options={DISPOSITION_OPTIONS.map((option) => ({ value: option.value, label: option.label }))} />
        {disposition === 'INTERNAL_REFERRAL' && <div className="form-field">
          {referralCandidatesError && <p role="alert">Could not load receiving clinicians.
            <button type="button" className="btn btn-secondary" onClick={() => void refetchReferralCandidates()}>Retry</button></p>}
          <DropdownSelect label="Receiving clinician" value={referralProviderId} onChange={setReferralProviderId}
            placeholder={referralCandidatesLoading ? 'Loading clinicians…' : 'Select clinician…'}
            options={(referralCandidates ?? []).map((candidate) => ({ value: candidate.providerId,
              disabled: candidate.feeAmountMinor == null,
              label: `${candidate.username} · ${candidate.category.replace('CONSULT_', '').replaceAll('_', ' ')} · ${candidate.feeAmountMinor == null ? 'Price unavailable' : candidate.feeAmountMinor === 0 ? 'Free' : formatMoney(candidate.feeAmountMinor, candidate.currencyCode ?? 'TZS')}` }))} />
          {selectedReferral?.feeAmountMinor != null && <p>Additional consultation fee: {selectedReferral.feeAmountMinor === 0 ? 'Free' : formatMoney(selectedReferral.feeAmountMinor, selectedReferral.currencyCode ?? 'TZS')}.
            {selectedReferral.feeAmountMinor > 0 ? ' The receiving clinician can begin after payment.' : ' The patient will go directly to the receiving clinician’s queue.'}</p>}
          <label>Reason for referral *<textarea className="clinical-control" value={referralReason}
            onChange={(event) => setReferralReason(event.target.value)} /></label>
          {referralCandidates && referralCandidates.length === 0 && <p>No eligible clinicians are assigned to this facility.</p>}
        </div>}
        {disposition === 'ADMIT_TO_WARD' && (
          <div style={{ marginTop: 'var(--space-2)', display: 'flex', flexDirection: 'column', gap: 'var(--space-3)' }}>
            <div>
              <label style={{ display: 'block', fontSize: 'var(--text-sm)', color: 'var(--text-secondary)', marginBottom: 4 }}>
                Ward class
              </label>
              <select className="clinical-control" value={wardClass} onChange={(e) => setWardClass(e.target.value as WardClass)} style={{ ...fieldStyle, width: 220 }}>
                <option value="GENERAL">General</option>
                <option value="PRIVATE">Private</option>
              </select>
              <p style={{ fontSize: 'var(--text-sm)', color: 'var(--text-muted)', marginTop: 4 }}>
                A ward nurse will assign a specific bed after admission.
              </p>
            </div>

            <div>
              <label style={{ display: 'block', fontSize: 'var(--text-sm)', color: 'var(--text-secondary)', marginBottom: 4 }}>
                Assign primary nurse (optional) · current active-patient count shown after each name
              </label>
              {nursesLoading ? (
                <span style={{ fontSize: 'var(--text-sm)', color: 'var(--text-muted)' }}>Loading nurses…</span>
              ) : nursesError ? (
                <span style={{ fontSize: 'var(--text-sm)', color: 'var(--critical)' }}>
                  {nursesErrorValue instanceof ApiError ? nursesErrorValue.message : "Couldn't load the nurse workload — the ward nurse can assign someone later."}
                </span>
              ) : (nurses ?? []).length === 0 ? (
                <span style={{ fontSize: 'var(--text-sm)', color: 'var(--text-muted)' }}>
                  No ward nurses configured for this facility yet.
                </span>
              ) : (
                <select className="clinical-control" value={nurseId} onChange={(e) => setNurseId(e.target.value)} style={{ ...fieldStyle, width: 360 }}>
                  <option value="">Leave unassigned — a ward nurse will pick up the patient</option>
                  {(nurses ?? []).map((n) => (
                    <option key={n.nurseId} value={n.nurseId as string}>
                      {n.username} — {n.activePatients} {n.activePatients === 1 ? 'patient' : 'patients'}
                      {(n.activePatients ?? 0) >= 5 ? ' ⚠ heavy load' : ''}
                    </option>
                  ))}
                </select>
              )}
            </div>

            {nurseId && (
              <div>
                <label style={{ display: 'block', fontSize: 'var(--text-sm)', color: 'var(--text-secondary)', marginBottom: 4 }}>
                  Shift
                </label>
                <select className="clinical-control" value={shift} onChange={(e) => setShift(e.target.value as Shift)} style={{ ...fieldStyle, width: 220 }}>
                  <option value="MORNING">Morning</option>
                  <option value="AFTERNOON">Afternoon</option>
                  <option value="NIGHT">Night</option>
                </select>
                <p style={{ fontSize: 'var(--text-sm)', color: 'var(--text-muted)', marginTop: 4 }}>
                  Today, {new Date().toLocaleDateString()}. Care responsibility for this shift; the ward roster covers subsequent shifts.
                </p>
              </div>
            )}
          </div>
        )}
        <section className="clinic-schedule" aria-labelledby="clinic-schedule-title">
          <div className="clinic-schedule-heading"><h3 id="clinic-schedule-title">Start clinic / schedule clinic visit</h3><span className="badge badge-neutral">Optional</span></div>
          <div className="clinic-schedule-grid">
            <label>Department category<select className="clinical-control" value={followUpCategory} onChange={e => { setFollowUpCategory(e.target.value); setFollowUpDepartment(''); setFollowUpClinic(''); }}>
              <option value="">Choose category…</option>{selectableCategories.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}
            </select></label>
            <label>Specific clinic<select className="clinical-control" value={followUpDepartment} onChange={e => { const unit = selectableClinics.find(u => u.id === e.target.value); setFollowUpDepartment(unit?.id ?? ''); setFollowUpClinic(unit?.name ?? ''); }} disabled={!followUpCategory}>
              <option value="">Choose clinic…</option>{selectableClinics.filter(u => u.categoryId === followUpCategory).map(u => <option key={u.id} value={u.id}>{u.name}</option>)}
            </select></label>
            {(categories.isError || clinicUnits.isError) &&
              <p className="clinic-schedule-wide form-error">Could not load clinic choices. Please refresh the page.</p>}
            <label>Appointment date<input className="clinical-control" type="date" min={clinicLimits.date} value={followUpDate} onChange={e => setFollowUpDate(e.target.value)} aria-invalid={clinicTimeInvalid} /></label>
            <label>Appointment time<input className="clinical-control" type="time" min={followUpDate === clinicLimits.date ? clinicLimits.time : undefined} value={followUpTime} onChange={e => setFollowUpTime(e.target.value)} aria-invalid={clinicTimeInvalid} /></label>
            {clinicTimeInvalid && <p className="clinic-schedule-wide form-error">Choose a future clinic visit date and time.</p>}
            <label className="clinic-schedule-wide">Follow-up instructions<input className="clinical-control" placeholder="Instructions for the patient or receiving clinic" value={followUpInstructions} onChange={e => setFollowUpInstructions(e.target.value)} /></label>
          </div>
          <div className="clinic-schedule-actions"><button type="button" className="btn btn-secondary" disabled={!followUpDate || saveClinic.isPending} onClick={() => saveClinic.mutate()}>
            {saveClinic.isPending ? 'Scheduling…' : 'Start Clinic / Schedule Clinic Visit'}
          </button>
          <small>Existing active clinic enrollment is reused. You can also save the visit when finalizing this consultation.</small></div>
          {saveClinic.isSuccess && <span role="status" className="badge badge-success">Clinic visit scheduled</span>}
          {saveClinic.error && <p className="form-error">{errorMessage(saveClinic.error)}</p>}
        </section>
        {activePlans.length > 0 && <section style={{ padding: 'var(--space-3)', border: '1px solid var(--border)', borderRadius: 'var(--radius)' }}>
          <strong>Active clinic follow-up</strong>
          {activePlans.map(plan => {
            const pending = clinicHistory.data?.find(a => a.clinicFollowUpId === plan.id && a.status === 'SCHEDULED');
            return <div key={plan.id} style={{ marginTop: 'var(--space-2)' }}>
              {plan.clinic} · {plan.doctor}
              <button type="button" className="btn btn-ghost" onClick={() => closeClinic.mutate(plan.id)} disabled={closeClinic.isPending}>Close clinic plan</button>
              {pending && <div>
                Scheduled {formatDateTime(pending.scheduledAt)} · {clinicArrivalLabel(pending.scheduledAt)}
                <input aria-label={`New date for ${plan.clinic}`} type="date" className="clinical-control" value={manageDate} onChange={e => setManageDate(e.target.value)} />
                <button type="button" className="btn btn-secondary" disabled={!manageDate || manageClinic.isPending} onClick={() => manageClinic.mutate(pending.id!)}>Reschedule clinic visit</button>
              </div>}
            </div>;
          })}
          {(manageClinic.error || closeClinic.error) && <p className="form-error">{errorMessage(manageClinic.error ?? closeClinic.error)}</p>}
        </section>}
        {clinicHistory.data?.some(a => a.clinicFollowUpId) && <details><summary>Clinic follow-up history</summary>
          <ul>{clinicHistory.data.filter(a => a.clinicFollowUpId).map(a => <li key={a.id}>{a.clinic} · {formatDateTime(a.scheduledAt)} · {a.status} {a.arrivedAt ? `· Arrived ${formatDateTime(a.arrivedAt)}` : ''} {a.noShowAt ? `· Marked no-show ${formatDateTime(a.noShowAt)}` : ''}</li>)}</ul>
        </details>}

        <Checkbox  className="clinical-choice" checked={retrospective} onChange={(e) => setRetrospective(e.target.checked)} label={<>This is a retrospective completion (patient was seen earlier)</>} />
        {retrospective && (
          <textarea className="clinical-control"
            rows={2}
            placeholder="What this note is based on (memory, paper notes, the nurse's record) — minimum 20 characters"
            value={retrospectiveNote}
            onChange={(e) => setRetrospectiveNote(e.target.value)}
          />
        )}
      </FormSection>

      <div className="form-actions">
        <button type="button" className="btn btn-secondary" onClick={triggerAutosave}>
          Save draft
        </button>
        {autosaveFailed ? (
          <span style={{ fontSize: 'var(--text-sm)', color: 'var(--critical)' }}>Draft not saved — check your connection</span>
        ) : (
          lastSavedAt && <span style={{ fontSize: 'var(--text-sm)', color: 'var(--text-muted)' }}>Saved {formatDateTime(lastSavedAt.toISOString())}</span>
        )}
        <button type="button" className="btn btn-ghost" onClick={() => markAwaitingResultsMutation.mutate()}>
          Mark awaiting results
        </button>
        <div style={{ flex: 1 }} />
        {disposition === 'SCHEDULE_SURGERY' ? (
          // Surgery scheduling is a full booking (theatre / slot / anaesthesia
          // / consent) that lives on its own page — clicking here jumps to
          // ScheduleSurgeryPage, which schedules the surgery AND finalizes
          // this consultation on submit. Same disabled rule as Finalize
          // (missing sections / no primary diagnosis / retrospective note
          // too short) so the doctor can't sneak past the guard by picking
          // this disposition.
          <button
            type="button"
            className="btn btn-primary"
            aria-disabled={!canFinalize}
            onClick={() => attemptFinalize(() => navigate(`/doctor/schedule-surgery/${encounterId}`))}
          >
            Continue to surgery scheduling →
          </button>
        ) : (
          <button
            type="button"
            className="btn btn-primary"
            aria-disabled={!canFinalize}
            disabled={finalizeMutation.isPending}
            onClick={() => attemptFinalize(() => finalizeMutation.mutate())}
          >
            Finalize
          </button>
        )}
      </div>
      {!canFinalize && finalizeBlockers.length > 0 && (
        <p
          ref={blockersRef}
          role="status"
          style={{
            margin: 0,
            fontSize: 'var(--text-sm)',
            color: 'var(--text-muted)',
            padding: 'var(--space-2) var(--space-3)',
            background: 'var(--bg-subtle)',
            borderLeft: '3px solid var(--warning)',
            borderRadius: 'var(--radius-sm)',
          }}
        >
          {disposition === 'SCHEDULE_SURGERY'
            ? 'Complete the consultation before continuing to surgery scheduling:'
            : 'Finalize needs:'}{' '}
          <strong>{finalizeBlockers.join('; ')}</strong>.
        </p>
      )}
      {finalizeMutation.isError && <p className="form-error">{errorMessage(finalizeMutation.error)}</p>}
    </div>
  );
}

// Renders one certainty group of the diagnosis list (provisional / final /
// ruled out). Empty groups show a muted hint rather than nothing, so the
// doctor sees the field exists and what fills it.
function DiagnosisGroup({ items, emptyHint, onRemove, removingId, consultationRecordId }: {
  items: DiagnosisResponse[];
  emptyHint?: string;
  onRemove?: (id: string) => void;
  removingId?: string;
  consultationRecordId?: string;
}) {
  if (items.length === 0) {
    return <p style={{ margin: 0, fontSize: 'var(--text-sm)', color: 'var(--text-muted)' }}>{emptyHint ?? '—'}</p>;
  }
  return (
    <ul style={{ listStyle: 'none', padding: 0, margin: 0, display: 'flex', flexDirection: 'column', gap: 'var(--space-1)' }}>
      {items.map((d) => (
        <li key={d.id} style={{ padding: 'var(--space-2) var(--space-3)', border: '1px solid var(--border)', borderRadius: 'var(--radius)', background: 'var(--bg-surface)', display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 'var(--space-2)' }}>
          <div>
            <strong>{d.icd10Code}</strong> {d.icd10TitleSnapshot}{' '}
            {d.isPrimary && <span className="badge badge-signal">Primary</span>}
            {d.freeTextClarifier && <div style={{ fontSize: 'var(--text-sm)', color: 'var(--text-muted)' }}>{d.freeTextClarifier}</div>}
          </div>
          {onRemove && d.consultationRecordId === consultationRecordId && d.id && (
            <button type="button" className="btn btn-ghost" onClick={() => onRemove(d.id!)} disabled={!!removingId}
              aria-label={`Remove ${d.icd10Code} diagnosis`}>
              {removingId === d.id ? 'Removing…' : 'Remove'}
            </button>
          )}
        </li>
      ))}
    </ul>
  );
}

function AllergyReconciliation({
  patientId,
  encounterId,
  allergies,
}: {
  patientId: string;
  encounterId: string;
  allergies: AllergyRecordResponse[];
}) {
  const { accessToken } = useAuth();
  const queryClient = useQueryClient();
  const [refutingId, setRefutingId] = useState<string | null>(null);
  const [note, setNote] = useState('');
  const [newDescription, setNewDescription] = useState('');
  const [newReaction, setNewReaction] = useState('');

  const reconcile = useMutation({
    mutationFn: (input: { id: string; decision: 'CONFIRMED' | 'REFUTED'; confirmationNote?: string }) =>
      reconcileAllergyRecord(input.id, { decision: input.decision, confirmationNote: input.confirmationNote }, accessToken as string),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['allergies', patientId] });
      setRefutingId(null);
      setNote('');
    },
  });

  const addAllergy = useMutation({
    mutationFn: () =>
      createAllergyRecord(patientId, { encounterId, description: newDescription, reaction: newReaction || undefined }, accessToken as string),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['allergies', patientId] });
      setNewDescription('');
      setNewReaction('');
    },
  });

  return (
    <section style={{ border: '1px solid var(--warning)', borderRadius: 'var(--radius-lg)', padding: 'var(--space-3)', background: 'var(--warning-bg)' }}>
      <h2 style={{ fontSize: 'var(--text-base)', marginTop: 0 }}>Allergies — reconcile</h2>
      {allergies.length === 0 ? (
        <FeedbackState>No allergy records for this patient.</FeedbackState>
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--space-2)' }}>
          {allergies.map((a) => (
            <div key={a.id} style={{ background: 'var(--bg-surface)', borderRadius: 'var(--radius)', padding: 'var(--space-2)' }}>
              <div>
                <strong>{a.description}</strong> {a.reaction && `— ${a.reaction}`}{' '}
                <span className="badge badge-warning">{a.confirmationStatus}</span>
              </div>
              <div style={{ fontSize: 'var(--text-sm)', color: 'var(--text-muted)' }}>
                {a.source} · {a.recordedByName} · {formatDateTime(a.recordedAt)}
                {a.confirmationNote && ` — "${a.confirmationNote}"`}
              </div>
              {a.confirmationStatus === 'UNCONFIRMED' && (
                <div style={{ marginTop: 4, display: 'flex', gap: 'var(--space-2)' }}>
                  <button type="button" className="btn btn-secondary" onClick={() => reconcile.mutate({ id: a.id as string, decision: 'CONFIRMED' })}>
                    Confirm
                  </button>
                  <button type="button" className="btn btn-secondary" onClick={() => setRefutingId(a.id as string)}>
                    Refute
                  </button>
                </div>
              )}
              {refutingId === a.id && (
                <div style={{ marginTop: 4 }}>
                  <textarea className="clinical-control"
                    rows={2}
                    placeholder="Note required to refute"
                    value={note}
                    onChange={(e) => setNote(e.target.value)}
                    style={fieldStyle}
                  />
                  <button
                    type="button"
                    className="btn btn-primary"
                    disabled={!note.trim()}
                    onClick={() => reconcile.mutate({ id: a.id as string, decision: 'REFUTED', confirmationNote: note })}
                    style={{ marginTop: 4 }}
                  >
                    Confirm refute
                  </button>
                </div>
              )}
            </div>
          ))}
        </div>
      )}
      <div style={{ marginTop: 'var(--space-3)', display: 'flex', gap: 'var(--space-2)' }}>
        <input aria-label="Add allergy" className="clinical-control" placeholder="Add allergy" value={newDescription} onChange={(e) => setNewDescription(e.target.value)} style={fieldStyle} />
        <input aria-label="Reaction" className="clinical-control" placeholder="Reaction" value={newReaction} onChange={(e) => setNewReaction(e.target.value)} style={fieldStyle} />
        <button type="button" className="btn btn-secondary" disabled={!newDescription.trim()} onClick={() => addAllergy.mutate()}>
          + Add
        </button>
      </div>
    </section>
  );
}

// ---------------------------------------------------------------------------
// Prescription tab
// ---------------------------------------------------------------------------

function PregnancyAssessmentField({ encounterId, assessment, optional = false }: {
  encounterId: string;
  assessment?: PregnancyAssessmentResponse;
  optional?: boolean;
}) {
  const { accessToken } = useAuth();
  const queryClient = useQueryClient();
  const record = useMutation({
    mutationFn: (status: 'YES' | 'NO' | 'UNKNOWN') => recordPregnancyAssessment(encounterId, { status }, accessToken as string),
    onSuccess: (updated) => queryClient.setQueryData(['pregnancy-assessment', encounterId], updated),
  });
  if (!assessment?.applicable) return null;
  return <FormRow label={`Pregnancy status${optional ? ' (optional)' : ' *'}`} error={record.error ? 'Could not save pregnancy status. Try again.' : undefined}>
    <select className="clinical-control" aria-label="Pregnancy status" value={assessment.status ?? ''}
      disabled={record.isPending} onChange={(event) => {
        if (event.target.value) record.mutate(event.target.value as 'YES' | 'NO' | 'UNKNOWN');
      }} style={fieldStyle}>
      <option value="">Choose…</option>
      <option value="YES">Yes</option>
      <option value="NO">No</option>
      <option value="UNKNOWN">Unknown</option>
    </select>
    {!optional && !assessment.status && <small>Choose Yes, No, or Unknown before sending a prescription.</small>}
  </FormRow>;
}

interface DraftRxLine {
  key: string;
  item: ItemSearchResultResponse;
  priceMinor: number | null;
  quantity: number;
  treatmentQuantity: number;
  requestedQuantity: number;
  requestedUnit: string;
  supplyMode: 'PILL' | 'PACK';
  dosageInstructions: string;
  route: string;
  doseAmount?: number;
  doseUnit?: string;
  frequency?: PrescriptionFrequency;
  durationDays?: number;
  quantityPerDose: number;
}

export function PrescriptionTab({
  encounterId,
  encounter,
  allergies,
  patientAge,
  triageWeightKg,
  lines,
  setLines,
  queryClient,
  pregnancyAssessment,
  pregnancyAssessmentLoading,
  pregnancyAssessmentError,
}: {
  encounterId: string;
  encounter?: { type?: string; facilityId?: string };
  allergies: AllergyRecordResponse[];
  patientAge: number | null;
  triageWeightKg?: number;
  lines: DraftRxLine[];
  setLines: React.Dispatch<React.SetStateAction<DraftRxLine[]>>;
  queryClient: ReturnType<typeof useQueryClient>;
  pregnancyAssessment?: PregnancyAssessmentResponse;
  pregnancyAssessmentLoading: boolean;
  pregnancyAssessmentError: boolean;
}) {
  const { accessToken } = useAuth();
  useDosageFormCatalogue();
  // Populated by each Combobox search, read by onSelect — the item and
  // price-catalog searches share the same typed text, so this is a cache
  // of the last search's results, not cross-component state.
  const latestPriceByCode = useRef<Record<string, PriceCatalogItemResponse>>({});
  const priceSearchRequestId = useRef(0);
  const selectedPriceRequestId = useRef(0);
  const [pending, setPending] = useState<ItemSearchResultResponse | null>(null);
  const dosageFormRef = useRef<HTMLDivElement | null>(null);
  const [priceMinor, setPriceMinor] = useState<number | null>(null);
  const [priceLoading, setPriceLoading] = useState(false);
  const [supplyMode, setSupplyMode] = useState<'PILL' | 'PACK'>('PILL');
  const [wholeQuantity, setWholeQuantity] = useState(1);
  const [quantityPerDose, setQuantityPerDose] = useState(1);
  const [doseUnit, setDoseUnit] = useState('');
  const [supplyUnit, setSupplyUnit] = useState('');
  const [frequency, setFrequency] = useState<PrescriptionFrequency>('OD');
  const [durationDays, setDurationDays] = useState(3);
  const [dosageInstructions, setDosageInstructions] = useState('');
  const [route, setRoute] = useState('Oral');
  const [sendResult, setSendResult] = useState<string | null>(null);
  const { data: approvedPackages = [], isLoading: packagingLoading, isError: packagingError } = useQuery({
    queryKey: ['medicine-packaging', pending?.id],
    queryFn: () => fetchMedicinePackaging(pending?.id as string, accessToken as string),
    enabled: Boolean(pending?.id && accessToken && !isAutomaticForm(pending.form)),
  });
  const { data: sellingRules = [], isLoading: ruleLoading, isError: ruleError } = useQuery({
    queryKey: ['medicine-supply-rule', pending?.id],
    queryFn: () => fetchMedicineSupplyRule(pending?.id as string, accessToken as string),
    enabled: Boolean(pending?.id && accessToken),
  });
  const sellingRule = sellingRules[0];
  const effectiveSupplyMode = sellingRule?.mode === 'PACK_ONLY' ? 'PACK' : supplyMode;
  const { data: packQuote = [], isLoading: packPriceLoading } = useQuery({ queryKey: ['medicine-pack-price', sellingRule?.packServiceCode, encounterId],
    queryFn: () => searchPriceCatalog(sellingRule?.packServiceCode as string, encounterId, accessToken as string),
    enabled: Boolean(pending && isAutomaticForm(pending.form) && sellingRule?.packServiceCode && accessToken),
  });
  const packPriceMinor = packQuote.find(row => row.code === sellingRule?.packServiceCode)?.priceMinor ?? null;
  const { data: routeConfiguration, isLoading: routesLoading, isError: routesError } = useQuery({
    queryKey: ['medicine-routes', pending?.id],
    queryFn: () => fetchMedicineRoutes(pending?.id as string, accessToken as string),
    enabled: Boolean(pending?.id && accessToken),
  });
  const approvedRoutes = routeConfiguration?.routes ?? [];

  const { data: stores, isError: storesError } = useQuery({
    queryKey: ['stores', 'authorized-stock'],
    queryFn: () => fetchAuthorizedStockStores(accessToken as string),
    enabled: accessToken != null,
    staleTime: 30_000,
  });
  const pharmacyStoreIds = useMemo(() => new Set((stores ?? [])
    .filter(store => store.type === 'MAIN_PHARMACY' && store.facilityId === encounter?.facilityId)
    .map(store => store.id as string)), [stores, encounter?.facilityId]);
  const { data: stock, isError: stockError } = useQuery({
    queryKey: ['stock-reports', 'current-stock'],
    queryFn: () => fetchCurrentStock(accessToken as string),
    enabled: accessToken != null,
    staleTime: 30_000,
  });

  const stockByItem = useMemo(() => {
    const map: Record<string, { available: number; expired: number }> = {};
    (stock ?? []).forEach((row) => {
      if (!row.itemId || !row.storeId || !pharmacyStoreIds.has(row.storeId)) return;
      const totals = map[row.itemId] ?? { available: 0, expired: 0 };
      totals.available += row.availableQuantity ?? (row.stockStatus === 'ACTIVE' ? row.quantity ?? 0 : 0);
      if (row.stockStatus === 'EXPIRED') totals.expired += row.quantity ?? 0;
      map[row.itemId] = totals;
    });
    return map;
  }, [stock, pharmacyStoreIds]);

  function stockStatus(itemId?: string): { label: string; className: string; reason?: string } {
    if (stockError || storesError) return { label: 'Stock unavailable', className: 'badge-neutral', reason: 'Stock could not be checked. Try again before prescribing.' };
    if (!stock || !stores) return { label: 'Checking stock', className: 'badge-neutral', reason: 'Checking stock before this medicine can be selected.' };
    const totals = itemId ? stockByItem[itemId] : undefined;
    if (totals?.available) return { label: `In stock — ${totals.available}`, className: 'badge-success' };
    if (totals?.expired) return { label: 'Expired', className: 'badge-critical', reason: 'Only expired stock is available. This medicine cannot be prescribed.' };
    return { label: 'Out of stock', className: 'badge-neutral', reason: 'No usable stock is available. This medicine cannot be prescribed.' };
  }

  const unavailableDraft = lines.find((line) => stockStatus(line.item.id).reason);

  const automatic = isAutomaticForm(pending?.form);
  const calculated = automaticSupply(quantityPerDose, frequency, durationDays);
  const explicitSupply = frequency === 'PRN' || frequency === 'OTHER';
  const requestedQuantity = automatic && !explicitSupply ? (calculated ?? 0) : wholeQuantity;
  const baseUnit = pending?.unit || 'unit';
  const manualUnits = manualSupplyUnits(baseUnit, approvedPackages)
    .filter(p => sellingRule?.mode !== 'PACK_ONLY' || p.unit === sellingRule.unit);
  const requestedUnit = automatic ? baseUnit : manualUnits.length === 1 ? manualUnits[0].unit : supplyUnit;
  const injectionNeedsSetup = dosageForm(pending?.form) === 'INJECTION'
    && (!(pending?.strength?.trim() || routeConfiguration?.concentration?.trim()) || approvedRoutes.length === 0);
  const selectedPackage = manualUnits.find(p => p.unit === requestedUnit);
  const packageFactor = automatic ? 1 : selectedPackage?.factor ?? 0;
  const computedQuantity = decimalQuantity(requestedQuantity * packageFactor) ?? 0;
  const suppliedQuantity = automatic && effectiveSupplyMode === 'PACK' && sellingRule
    ? Math.ceil(computedQuantity / sellingRule.factor) * sellingRule.factor : computedQuantity;
  const chargeMinor = !automatic ? priceMinor == null ? null : requestedQuantity * priceMinor
    : effectiveSupplyMode === 'PACK' && sellingRule && packPriceMinor != null
    ? Math.ceil(computedQuantity / sellingRule.factor) * packPriceMinor
    : priceMinor == null ? null : computedQuantity * priceMinor;
  const overCeiling = requestedQuantity > QUANTITY_SANITY_CEILING;
  const addBlockers = pending ? [
    stockStatus(pending.id).reason,
    injectionNeedsSetup ? 'This injection needs a concentration and approved routes in the catalogue.' : null,
    routesLoading || ruleLoading || (!automatic && packagingLoading) ? 'Checking medicine configuration…' : null,
    priceLoading || (automatic && effectiveSupplyMode === 'PACK' && packPriceLoading) ? 'Checking the current price…' : null,
    routesError || ruleError || (!automatic && packagingError) ? 'Medicine configuration could not be loaded. Try selecting the medicine again.' : null,
    effectiveSupplyMode === 'PACK' && !sellingRule ? 'An approved pack selling rule is required.' : null,
    chargeMinor == null && !priceLoading && !ruleLoading && (!automatic || !packPriceLoading) ? 'No current price is available for this medicine and encounter. Ask billing to configure its price.' : null,
    overCeiling ? 'Dispensing quantity is unusually high. Check the dose and quantity.' : null,
    !Number.isFinite(quantityPerDose) || quantityPerDose <= 0 || (automatic && !Number.isInteger(quantityPerDose)) ? 'Enter a valid dose amount.' : null,
    !['STAT', 'PRN', 'OTHER'].includes(frequency) && (!Number.isSafeInteger(durationDays) || durationDays <= 0) ? 'Enter a valid duration.' : null,
    !automatic && manualUnits.length === 0 ? 'Ask pharmacy to configure an approved package for this medicine.' : null,
    !automatic && manualUnits.length > 1 && !selectedPackage ? 'Select an approved package size.' : null,
    decimalQuantity(requestedQuantity) == null || requestedQuantity <= 0 || !Number.isSafeInteger(requestedQuantity) || decimalQuantity(computedQuantity) == null || computedQuantity <= 0
      ? automatic ? 'Enter a valid whole dispensing quantity.' : 'Enter a whole number of packages to dispense.' : null,
    !doseUnit.trim() ? 'Enter a dose unit.' : null,
    !route.trim() || (approvedRoutes.length > 0 && !approvedRoutes.includes(route.toUpperCase())) ? 'Select an approved administration route.' : null,
    frequency === 'OTHER' && !dosageInstructions.trim() ? 'Describe the dosage schedule.' : null,
  ].filter((reason): reason is string => Boolean(reason)) : [];

  function addLine() {
    if (!pending || addBlockers.length > 0) return;
    setLines((prev) => [
      ...prev,
      {
        key: `${pending.id}-${Date.now()}`,
        item: pending,
        priceMinor: chargeMinor == null ? null : chargeMinor / suppliedQuantity,
        quantity: suppliedQuantity,
        treatmentQuantity: computedQuantity,
        requestedQuantity,
        requestedUnit,
        supplyMode: effectiveSupplyMode,
        dosageInstructions: dosageInstructions || `${quantityPerDose} ${doseUnit} ${route}, ${frequency}${frequency === 'STAT' ? ' once' : frequency === 'PRN' ? ' as needed' : ` for ${durationDays} days`}`,
        route,
        doseAmount: quantityPerDose,
        doseUnit,
        frequency,
        durationDays: frequency === 'STAT' || frequency === 'PRN' || frequency === 'OTHER' ? undefined : durationDays,
        quantityPerDose,
      },
    ]);
    setPending(null);
    setPriceMinor(null);
    setDosageInstructions('');
  }

  const send = useMutation({
    // Removes each line from state as it's placed, not just once the whole
    // batch succeeds — a mid-list failure (network blip, a controlled-item
    // block on one drug) must not leave already-placed lines in the retry
    // queue, or clicking "Send" again duplicates them.
    mutationFn: async () => {
      if (pregnancyAssessment?.applicable && !pregnancyAssessment.status) {
        throw new Error('Choose pregnancy status before prescribing.');
      }
      // A selected draft may sit open while stock is dispensed or expires.
      const currentStock = await fetchCurrentStock(accessToken as string);
      const availableByItem = availableStockByItem(currentStock, pharmacyStoreIds);
      for (const line of lines) {
        if (!availableByItem[line.item.id as string]) {
          throw new Error(`${line.item.name}: no usable stock is available. Remove this medicine before sending.`);
        }
      }
      let sentCount = 0;
      for (const line of [...lines]) {
        await placePrescription(
          {
            encounterId,
            itemId: line.item.id as string,
            quantityPrescribed: line.treatmentQuantity,
            requestedQuantity: line.requestedQuantity,
            requestedUnit: line.requestedUnit,
            supplyMode: line.supplyMode,
            dosageInstructions: line.dosageInstructions,
            route: line.route,
            doseAmount: line.doseAmount,
            doseUnit: line.doseUnit,
            frequency: line.frequency,
            durationDays: line.durationDays,
          },
          accessToken as string,
        );
        setLines((prev) => prev.filter((x) => x.key !== line.key));
        sentCount += 1;
      }
      return sentCount;
    },
    onSuccess: (sentCount) => {
      queryClient.invalidateQueries({ queryKey: ['prescriptions', 'mine'] });
      setSendResult(`${sentCount} item${sentCount === 1 ? '' : 's'} sent. ` + (
        encounter?.type === 'EMERGENCY'
          ? 'Emergency bypass — pharmacy can dispense now. Charges added to the emergency balance.'
          : 'Prescriptions appear in pharmacy after reception payment or coverage is confirmed.'));
    },
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey: ['prescriptions', 'by-encounter', encounterId] });
      void queryClient.invalidateQueries({ queryKey: ['invoices', 'by-encounter', encounterId] });
    },
  });

  async function selectMedicine(item: ItemSearchResultResponse) {
    if (!item.id || item.selectable === false || stockStatus(item.id).reason) return;
    const requestId = ++selectedPriceRequestId.current;
    setPending(item);
    const cachedPrice = latestPriceByCode.current[item.code as string]?.priceMinor;
    setPriceMinor(cachedPrice ?? null);
    setPriceLoading(cachedPrice == null);
    setSupplyMode('PILL');
    setSupplyUnit('');
    setWholeQuantity(1);
    const form = dosageForm(item.form);
    const topical = form === 'CREAM' || form === 'GEL' || form === 'LOTION' || form === 'PASTE';
    setDoseUnit(isAutomaticForm(item.form) ? (item.unit ?? '') : isLiquidOralForm(item.form) ? 'mL' : topical ? 'application' : '');
    setRoute(form === 'INJECTION' ? '' : topical ? 'Topical' : 'Oral');
    if (cachedPrice == null) {
      try {
        const prices = await searchPriceCatalog(item.code as string, encounterId, accessToken as string);
        if (requestId === selectedPriceRequestId.current) setPriceMinor(prices.find(price => price.code === item.code)?.priceMinor ?? null);
      } catch {
        if (requestId === selectedPriceRequestId.current) setPriceMinor(null);
      } finally {
        if (requestId === selectedPriceRequestId.current) setPriceLoading(false);
      }
    }
  }

  useEffect(() => {
    if (pending) dosageFormRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }, [pending]);

  return (
    <div>
      {pregnancyAssessment?.applicable && <PregnancyAssessmentField encounterId={encounterId} assessment={pregnancyAssessment} />}
      {pregnancyAssessmentLoading && <p>Checking pregnancy assessment…</p>}
      {pregnancyAssessmentError && <p role="alert" className="field-error">Could not check pregnancy status. Reload this page before prescribing.</p>}
      {pregnancyAssessment?.status === 'UNKNOWN' && <p className="field-error">Pregnancy status is unknown. Consider a pregnancy test before prescribing medicine that may harm pregnancy.</p>}
      <div style={{ marginBottom: 'var(--space-3)' }}>
        <Combobox<ItemSearchResultResponse>
          label="Drug"
          placeholder="Search formulary…"
          search={async (q) => {
            const requestId = ++priceSearchRequestId.current;
            const [items, prices] = await Promise.all([
              searchItems(q, accessToken as string),
              searchPriceCatalog(q, encounterId, accessToken as string).catch(() => []),
            ]);
            // Only the most recently *issued* search may write the price
            // map — otherwise a slower earlier response (e.g. "para"
            // resolving after a fast-typed "amox") can overwrite the
            // price map for what's currently on screen with a stale one.
            if (requestId === priceSearchRequestId.current) {
              latestPriceByCode.current = Object.fromEntries(prices.map((p) => [p.code, p]));
            }
            return items;
          }}
          getKey={(o) => o.id as string}
          renderOption={(o) => (
            <span style={{ opacity: o.selectable === false ? 0.5 : 1 }}>
              {o.name} {o.strength} {o.form}
              {o.selectable === false && <em> — {o.unselectableReason}</em>}
              {' '}<span className={`badge ${stockStatus(o.id).className}`}>{stockStatus(o.id).label}</span>
              {o.selectable !== false && stockStatus(o.id).reason && <em> — {stockStatus(o.id).reason}</em>}
              {!!stockByItem[o.id as string]?.available && !!stockByItem[o.id as string]?.expired && <>{' '}<span className="badge badge-critical">Expired batch</span></>}
            </span>
          )}
          isOptionDisabled={(o) => o.selectable === false || !!stockStatus(o.id).reason}
          onSelect={(o) => { void selectMedicine(o); }}
        />
      </div>

      {/* root CLAUDE.md "Safety": allergy records inline, adjacent to the drug field, never collapsed. */}
      <AllergyInlineWarning allergies={allergies} />

      {pending && (
        <div ref={dosageFormRef} style={{ border: '1px solid var(--border)', borderRadius: 'var(--radius)', padding: 'var(--space-3)', marginBottom: 'var(--space-3)' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 'var(--space-2)', marginBottom: 'var(--space-2)' }}>
            <strong>{pending.name}</strong>
            <span className={`badge ${stockStatus(pending.id).className}`}>{stockStatus(pending.id).label}</span>
            {!!stockByItem[pending.id as string]?.available && !!stockByItem[pending.id as string]?.expired && <span className="badge badge-critical">Expired batch</span>}
            {priceMinor != null && <span>{formatMoney(priceMinor, 'TZS')}</span>}
          </div>
          {stockStatus(pending.id).reason && <p role="alert" className="field-error">{stockStatus(pending.id).reason}</p>}
          <p>Dosage form: <strong>{dosageFormLabel(pending.form)}</strong>
            {(pending.strength || routeConfiguration?.concentration) && <> · Strength or concentration: <strong>{pending.strength || routeConfiguration?.concentration}</strong></>}</p>
          {dosageForm(pending.form) === 'INJECTION' && <p role="note">Verify the dose and route against this product’s concentration and presentation before prescribing.</p>}
          {injectionNeedsSetup && !routesLoading && <p role="alert" className="field-error">Injection prescribing requires a recorded concentration and approved product routes in the catalogue.</p>}
          {(routesError || packagingError) && <p role="alert" className="field-error">Could not load this medicine’s approved route or packaging configuration. Try again.</p>}
          {ruleError && <p role="alert" className="field-error">Could not check this medicine’s selling rule. Try again.</p>}

          {patientAge != null && patientAge < 18 && (
            <div style={{ fontSize: 'var(--text-sm)', color: 'var(--info)', marginBottom: 'var(--space-2)' }}>
              Paediatric patient — triage weight {triageWeightKg != null ? `${triageWeightKg} kg` : 'not recorded'}
            </div>
          )}

          <h3>Dosage Instructions</h3>
          <p>Amount and schedule administered to the patient.</p>
          <div style={{ display: 'flex', gap: 'var(--space-2)', marginTop: 'var(--space-2)', flexWrap: 'wrap' }}>
              <FormRow label="Dose amount per administration">
                <input className="clinical-control" type="number" min={automatic ? 1 : 0.001} step={automatic ? 1 : 'any'} value={quantityPerDose} onChange={(e) => setQuantityPerDose(Number(e.target.value))} style={fieldStyle} />
              </FormRow>
              <FormRow label="Dose unit">
                <input className="clinical-control" value={doseUnit} onChange={(e) => setDoseUnit(e.target.value)}
                  readOnly={automatic} placeholder="e.g. capsule, mL, mg" style={fieldStyle} />
              </FormRow>
              <FormRow label="Frequency">
                <select className="clinical-control" value={frequency} onChange={(e) => setFrequency(e.target.value as PrescriptionFrequency)} style={fieldStyle}>
                  {(['STAT', 'OD', 'BD', 'TDS', 'QDS', 'PRN', 'OTHER'] as PrescriptionFrequency[]).map((f) => (
                    <option key={f} value={f}>
                      {f === 'OTHER' ? 'Other / non-daily schedule' : f}
                    </option>
                  ))}
                </select>
              </FormRow>
              {!['STAT', 'PRN', 'OTHER'].includes(frequency) && (
                <FormRow label="Duration (days)">
                  <input className="clinical-control" type="number" min={1} value={durationDays} onChange={(e) => setDurationDays(Number(e.target.value))} style={fieldStyle} />
                </FormRow>
              )}
          </div>
          <FormRow label="Route of administration">
            {approvedRoutes.length ? <select className="clinical-control" value={approvedRoutes.includes(route.toUpperCase()) ? route.toUpperCase() : ''}
              onChange={e => setRoute(e.target.value)} style={fieldStyle}>
              <option value="">Select an approved route</option>
              {approvedRoutes.map(value => <option key={value} value={value}>{value}</option>)}
            </select> : <input className="clinical-control" value={route} onChange={(e) => setRoute(e.target.value)} style={fieldStyle} />}
          </FormRow>
          <FormRow label="Additional dosage instructions">
            <textarea className="clinical-control" rows={2} value={dosageInstructions} onChange={(e) => setDosageInstructions(e.target.value)} style={fieldStyle} placeholder="Dosage instructions" />
            {frequency === 'OTHER' && <small>Describe the full weekly, tapering, or other non-daily schedule.</small>}
          </FormRow>
          <h3>Quantity to Dispense</h3>
          <p>Supply the pharmacist must issue; separate from the dose administered each time.</p>
          {automatic && sellingRule && <FormRow label="Supply as">
            <select className="clinical-control" value={effectiveSupplyMode} disabled={sellingRule.mode === 'PACK_ONLY'}
              onChange={event => setSupplyMode(event.target.value as 'PILL' | 'PACK')} style={fieldStyle}>
              {sellingRule.mode === 'PILLS_OR_PACKS' && <option value="PILL">Individual {baseUnit}</option>}
              <option value="PACK">Full {sellingRule.unit}</option>
            </select>
          </FormRow>}
          {automatic && !explicitSupply ? (
            <p><strong>{calculated ?? 'Enter a valid whole dose and duration'} {baseUnit}</strong> (Auto-calculated)</p>
          ) : <div style={{ display: 'flex', gap: 'var(--space-2)', flexWrap: 'wrap' }}>
            {!automatic && manualUnits.length > 1 && <FormRow label="Package size to dispense">
              <select className="clinical-control" value={supplyUnit} onChange={e => setSupplyUnit(e.target.value)} style={fieldStyle}>
                <option value="">Select package size</option>
                {manualUnits.map(p => <option key={p.unit} value={p.unit}>{p.unit} — {p.factor} {baseUnit}</option>)}
              </select>
            </FormRow>}
            <FormRow label={automatic ? 'Explicit total dispensing quantity' : supplyCountLabel(requestedUnit)}>
              <input className="clinical-control" type="number" min={1} step={1} value={wholeQuantity} onChange={e => setWholeQuantity(Number(e.target.value))} style={fieldStyle} />
              {!automatic && manualUnits.length === 1 && <small>{requestedUnit} — {manualUnits[0].factor} {baseUnit} each</small>}
              {!automatic && packagingLoading && <small>Loading approved packages…</small>}
            </FormRow>
          </div>}
          {!automatic && requestedUnit && <p>Base inventory quantity: {computedQuantity} {baseUnit}</p>}
          {automatic && effectiveSupplyMode === 'PACK' && sellingRule && <p>Clinical treatment: {computedQuantity} {baseUnit}. Supply: {suppliedQuantity} {baseUnit} ({suppliedQuantity / sellingRule.factor} {sellingRule.unit}).</p>}
          <p>Charge before payment: {chargeMinor == null ? 'Price not assigned for this supply unit' : formatMoney(chargeMinor, 'TZS')}</p>
          {overCeiling && <p className="field-error">Dispensing quantity looks unusually high — double-check before adding.</p>}

          <button type="button" className="btn btn-primary" onClick={addLine} disabled={addBlockers.length > 0} style={{ marginTop: 'var(--space-2)' }}>
            Add to prescription
          </button>
          {addBlockers.length > 0 && <ul className="field-error" aria-label="Requirements before adding prescription">
            {addBlockers.map(reason => <li key={reason}>{reason}</li>)}
          </ul>}
          <p style={{ fontSize: 'var(--text-sm)', color: 'var(--text-muted)', marginTop: 'var(--space-2)' }}>
            Adds this drug to the list below. You'll send the whole list at the end with <strong>Send Prescription</strong>.
          </p>
        </div>
      )}

      <MedicationAvailability facilityId={encounter?.facilityId} onSelect={(item) => { void selectMedicine(item); }} />

      <h3 style={{ margin: 'var(--space-5) 0 var(--space-3)' }}>Selected prescriptions ({lines.length})</h3>
      {lines.length === 0 ? <p style={{ color: 'var(--text-muted)' }}>No medicines selected yet.</p> : <TableRegion><table className="table">
        <tbody>
          {lines.map((l) => (
            <tr key={l.key}>
              <td>
                {l.item.name} — Quantity to dispense: {l.requestedQuantity} {l.requestedUnit} ({l.quantity} {l.item.unit ?? 'base units'} in inventory)
                <div style={{ fontSize: 'var(--text-sm)', color: 'var(--text-muted)' }}>{l.dosageInstructions}</div>
              </td>
              <td className="money">{l.priceMinor != null ? formatMoney(l.priceMinor * l.quantity, 'TZS') : '—'}</td>
              <td>
                <button
                  type="button"
                  className="btn btn-ghost"
                  aria-label={`Remove ${l.item.name}`}
                  title="Remove this line before sending"
                  onClick={() => setLines((prev) => prev.filter((x) => x.key !== l.key))}
                  style={{ color: 'var(--critical)', fontWeight: 'var(--weight-medium)' }}
                >
                  ✕ Remove
                </button>
              </td>
            </tr>
          ))}
        </tbody>
      </table></TableRegion>}

      {unavailableDraft && (
        <p role="alert" className="field-error">
          {unavailableDraft.item.name}: {stockStatus(unavailableDraft.item.id).reason} Remove this line before sending.
        </p>
      )}

      <button type="button" className="btn btn-primary" disabled={lines.length === 0 || !!unavailableDraft || send.isPending || pregnancyAssessment == null || (pregnancyAssessment.applicable && !pregnancyAssessment.status)} onClick={() => send.mutate()} style={{ marginTop: 'var(--space-3)' }}>
        {send.isPending ? 'Sending…' : 'Send Prescription'}
      </button>
      {lines.length > 0 && !unavailableDraft && pregnancyAssessment == null && !pregnancyAssessmentLoading && <p role="alert" className="field-error">Pregnancy assessment could not be checked. Reload this page before sending.</p>}
      {lines.length > 0 && pregnancyAssessment?.applicable && !pregnancyAssessment.status && <p className="field-error">Choose a pregnancy status above before sending.</p>}
      {lines.length === 0 && (
        <p style={{ fontSize: 'var(--text-sm)', color: 'var(--text-muted)', marginTop: 'var(--space-2)' }}>
          {pending
            ? "Click 'Add to prescription' above to add this drug — then Send Prescription becomes clickable."
            : 'Search a drug above and click Add to prescription before sending.'}
        </p>
      )}
      {sendResult && <p role="status" style={{ color: 'var(--green-800)' }}>✓ {sendResult}</p>}
      {send.isError && <p className="form-error">{errorMessage(send.error)}</p>}
    </div>
  );
}

function AllergyInlineWarning({ allergies }: { allergies: AllergyRecordResponse[] }) {
  if (allergies.length === 0) {
    return <div style={{ fontSize: 'var(--text-sm)', color: 'var(--text-muted)', marginBottom: 'var(--space-3)' }}>No known allergies recorded.</div>;
  }
  return (
    <div
      style={{
        background: 'var(--critical-bg)',
        color: 'var(--critical)',
        borderRadius: 'var(--radius)',
        padding: 'var(--space-2) var(--space-3)',
        marginBottom: 'var(--space-3)',
        fontWeight: 'var(--weight-medium)',
      }}
    >
      ⚠ Allergies:{' '}
      {allergies
        .map((a) => {
          const detail = [a.reaction, a.severity].filter(Boolean).join(', ');
          return `${a.description}${detail ? ` — ${detail}` : ''} (${a.confirmationStatus})`;
        })
        .join('; ')}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Lab tab
// ---------------------------------------------------------------------------

interface DraftLabLine {
  key: string;
  test: PriceCatalogItemResponse;
  urgency: LabOrderUrgency;
  instructions: string;
  clinicalIndication: string;
  priceMinor: number | null;
}

// Discriminated union for the lab-test Combobox: orderable rows come
// from the price catalogue (real lab_test row + resolved price);
// pending rows come from the admin importer (V67 service_item TYPE=
// Laboratory) that no lab_test classifies yet. Same visible-but-
// unselectable UX the prescription typeahead uses for CONTROLLED /
// not-yet-active items.
type LabTestOption =
  | { kind: 'orderable'; serviceItemId: string; test: PriceCatalogItemResponse }
  | { kind: 'pending'; serviceItemId: string; code: string; name: string; unselectableReason: string };

export function LabTab({
  encounterId,
  encounter,
  lines,
  setLines,
}: {
  encounterId: string;
  encounter?: { type?: string };
  lines: DraftLabLine[];
  setLines: React.Dispatch<React.SetStateAction<DraftLabLine[]>>;
}) {
  const { accessToken } = useAuth();
  const queryClient = useQueryClient();
  const [pending, setPending] = useState<PriceCatalogItemResponse | null>(null);
  const [urgency, setUrgency] = useState<LabOrderUrgency>('ROUTINE');
  const [instructions, setInstructions] = useState('');
  const [clinicalIndication, setClinicalIndication] = useState('');
  const [sendResult, setSendResult] = useState<string | null>(null);

  function addLine() {
    if (!pending) return;
    setLines((prev) => [
      ...prev,
      { key: `${pending.serviceItemId}-${Date.now()}`, test: pending, urgency, instructions, clinicalIndication, priceMinor: pending.priceMinor ?? null },
    ]);
    setPending(null);
    setInstructions('');
    setClinicalIndication('');
  }

  const send = useMutation({
    // Same incremental-removal reasoning as PrescriptionTab's send — a
    // mid-list failure must not leave already-placed lines re-sendable.
    mutationFn: async () => {
      for (const line of [...lines]) {
        await placeLabOrder(
          { encounterId, labTestCode: line.test.code as string, clinicalIndication: line.clinicalIndication || undefined, specialInstructions: line.instructions || undefined, urgency: line.urgency },
          accessToken as string,
        );
        setLines((prev) => prev.filter((x) => x.key !== line.key));
      }
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['lab-orders', 'mine'] });
      setSendResult(
        encounter?.type === 'EMERGENCY'
          ? 'Emergency bypass — lab can collect now. Charges added to the emergency balance.'
          : 'Patient must pay at reception before the lab proceeds.',
      );
    },
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey: ['lab-orders', 'by-encounter', encounterId] });
      void queryClient.invalidateQueries({ queryKey: ['invoices', 'by-encounter', encounterId] });
    },
  });

  return (
    <div>
      <Combobox<LabTestOption>
        label="Lab test"
        placeholder="Search catalogue…"
        search={async (q) => {
          // Ordering only works when a matching lab_test row exists —
          // PlaceLabOrderService rejects any code that doesn't
          // (NoSuchElementException → 404 "Resource not found"). Fetch
          // the active lab_test list once and use it as the "orderable"
          // whitelist; a price-catalogue row not in the whitelist is
          // rendered as a Pending placeholder, unselectable, same
          // pattern the CONTROLLED / not-yet-active prescription case
          // uses. Every side-fetch is wrapped so a single failure never
          // rejects Promise.all and blanks the typeahead.
          const [priced, placeholders, activeLabTests] = await Promise.all([
            searchPriceCatalog(q, encounterId, accessToken as string).then((r) => r.filter((x) => x.category === 'LAB')),
            fetchPendingLabClassifications(q, accessToken as string).catch(() => []),
            fetchLabTests(accessToken as string).catch(() => []),
          ]);
          const orderableCodes = new Set(activeLabTests.filter((t) => t.active !== false).map((t) => t.code));
          const orderable: LabTestOption[] = priced
            .filter((p) => orderableCodes.has(p.code as string))
            .map((p) => ({ kind: 'orderable', test: p, serviceItemId: p.serviceItemId as string }));
          const priceCatalogWithoutLabTestRow = priced
            .filter((p) => !orderableCodes.has(p.code as string))
            .map<LabTestOption>((p) => ({
              kind: 'pending',
              serviceItemId: p.serviceItemId as string,
              code: p.code as string,
              name: p.name as string,
              unselectableReason:
                'Pending lab classification — a lab lead must set specimen type, container and turnaround time before this can be ordered.',
            }));
          // Placeholders from the admin importer (V67 service_item type=
          // Laboratory) that aren't already covered by a price-catalogue
          // row — same "pending classification" surface.
          const shownCodes = new Set<string>([
            ...priced.map((p) => p.code as string),
          ]);
          const importedPending: LabTestOption[] = placeholders
            .filter((p) => !shownCodes.has(p.code))
            .map((p) => ({
              kind: 'pending',
              serviceItemId: p.serviceItemId,
              code: p.code,
              name: p.name,
              unselectableReason: p.unselectableReason,
            }));
          return [...orderable, ...priceCatalogWithoutLabTestRow, ...importedPending];
        }}
        getKey={(o) => o.serviceItemId}
        renderOption={(o) =>
          o.kind === 'orderable' ? (
            <span>
              {o.test.name} — {formatMoney(o.test.priceMinor, o.test.currencyCode)}
            </span>
          ) : (
            <span style={{ opacity: 0.5 }}>
              {o.name} <em>— {o.unselectableReason}</em>
            </span>
          )
        }
        isOptionDisabled={(o) => o.kind !== 'orderable'}
        onSelect={(o) => {
          if (o.kind === 'orderable') setPending(o.test);
        }}
      />

      {pending && (
        <div style={{ border: '1px solid var(--border)', borderRadius: 'var(--radius)', padding: 'var(--space-3)', margin: 'var(--space-3) 0' }}>
          <strong>{pending.name}</strong> — {formatMoney(pending.priceMinor, pending.currencyCode)}
          <FormRow label="Urgency">
            <select className="clinical-control" value={urgency} onChange={(e) => setUrgency(e.target.value as LabOrderUrgency)} style={fieldStyle}>
              <option value="ROUTINE">Routine</option>
              <option value="URGENT">Urgent</option>
              <option value="STAT">STAT</option>
            </select>
          </FormRow>
          <FormRow label="Clinical indication">
            <textarea className="clinical-control" rows={2} value={clinicalIndication} onChange={(e) => setClinicalIndication(e.target.value)} style={fieldStyle} />
          </FormRow>
          <FormRow label="Special instructions">
            <textarea className="clinical-control" rows={2} value={instructions} onChange={(e) => setInstructions(e.target.value)} style={fieldStyle} />
          </FormRow>
          <button type="button" className="btn btn-secondary" onClick={addLine} style={{ marginTop: 'var(--space-2)' }}>
            Add to request
          </button>
        </div>
      )}

      <TableRegion><table className="table">
        <tbody>
          {lines.map((l) => (
            <tr key={l.key}>
              <td>
                {l.test.name} <span className="badge badge-neutral">{l.urgency}</span>
              </td>
              <td className="money">{l.priceMinor != null ? formatMoney(l.priceMinor, 'TZS') : '—'}</td>
              <td>
                <button
                  type="button"
                  className="btn btn-ghost"
                  aria-label={`Remove ${l.test.name}`}
                  title="Remove this line before sending"
                  onClick={() => setLines((prev) => prev.filter((x) => x.key !== l.key))}
                  style={{ color: 'var(--critical)', fontWeight: 'var(--weight-medium)' }}
                >
                  ✕ Remove
                </button>
              </td>
            </tr>
          ))}
        </tbody>
      </table></TableRegion>

      <button type="button" className="btn btn-primary" disabled={lines.length === 0 || send.isPending} onClick={() => send.mutate()} style={{ marginTop: 'var(--space-3)' }}>
        {send.isPending ? 'Sending…' : 'Send Lab Requests'}
      </button>
      {lines.length === 0 && (
        <p style={{ fontSize: 'var(--text-sm)', color: 'var(--text-muted)', marginTop: 'var(--space-2)' }}>
          Add at least one lab test above before sending.
        </p>
      )}
      {sendResult && <p style={{ color: 'var(--green-800)' }}>✓ Sent · {lines.length} items. {sendResult}</p>}
      {send.isError && <p className="form-error">{errorMessage(send.error)}</p>}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Shared helpers
// ---------------------------------------------------------------------------


function ageFromDob(dob: string | undefined | null): number | null {
  if (!dob) return null;
  const diff = Date.now() - new Date(dob).getTime();
  return Math.floor(diff / (365.25 * 24 * 60 * 60 * 1000));
}

function errorMessage(error: unknown): string {
  return error instanceof ApiError ? error.message : 'Something went wrong. Please try again.';
}
