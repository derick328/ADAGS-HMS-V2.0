import { formatDateTime } from '../../shared/format/date';
import type { LegacyClinicalRecord } from '../../shared/api/legacyClinicalHistory';

function field(payload: unknown, key: string): string | null {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return null;
  const value = (payload as Record<string, unknown>)[key];
  return typeof value === 'string' && value.trim() ? value : null;
}

function objectField(payload: unknown, key: string): Record<string, unknown> | null {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return null;
  const value = (payload as Record<string, unknown>)[key];
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : null;
}

function arrayField(payload: unknown, key: string): Record<string, unknown>[] {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return [];
  const value = (payload as Record<string, unknown>)[key];
  return Array.isArray(value) ? value.filter(item => item && typeof item === 'object' && !Array.isArray(item)) : [];
}

function Detail({ label, value }: { label: string; value: string | null }) {
  return value ? <div><strong>{label}</strong><p>{value}</p></div> : null;
}

function HistoricalStatus({ record }: { record: LegacyClinicalRecord }) {
  return record.sourceStatus ? <span>Past status: {record.sourceStatus.replaceAll('_', ' ').toLowerCase()} (not active)</span> : null;
}

function ConsultationDetails({ record }: { record: LegacyClinicalRecord }) {
  const payload = record.payload;
  return <>
    <Detail label="Chief complaints" value={field(payload, 'chief_complaints')} />
    <Detail label="History of presenting illness" value={field(payload, 'history_of_presenting_illness')} />
    <Detail label="Past medical history" value={field(payload, 'past_medical_history')} />
    <Detail label="Past surgical history" value={field(payload, 'past_surgical_history')} />
    <Detail label="Family and social history" value={field(payload, 'family_social_history')} />
    <Detail label="Physical examination" value={field(payload, 'physical_examination')} />
    <Detail label="Provisional diagnosis" value={field(payload, 'provisional_diagnosis')} />
    <Detail label="Final diagnosis" value={field(payload, 'final_diagnosis')} />
    <Detail label="Clinical notes" value={field(payload, 'clinical_notes')} />
    <Detail label="Doctor note" value={field(payload, 'doctor_note')} />
    <Detail label="Current symptoms" value={field(payload, 'current_symptoms')} />
    <Detail label="Comorbidities" value={field(payload, 'comorbidities')} />
    <Detail label="Treatment plan" value={field(payload, 'treatment_plan')} />
    <Detail label="Next step" value={field(payload, 'next_step')} />
    <Detail label="Follow-up date" value={field(payload, 'follow_up_date')} />
    <Detail label="Follow-up instructions" value={field(payload, 'follow_up_instructions')} />
    <Detail label="Allergies recorded in consultation" value={field(payload, 'drug_food_allergies')} />
  </>;
}

function LabDetails({ request, results }: { request: LegacyClinicalRecord; results: LegacyClinicalRecord[] }) {
  const payload = request.payload;
  return <article className="history-note">
    <strong>{request.title ?? field(payload, 'test_name') ?? 'Lab test'}</strong>{' · '}
    {request.occurredAt && formatDateTime(request.occurredAt)}{' · '}
    <HistoricalStatus record={request} />
    <Detail label="Test code" value={field(payload, 'test_code')} />
    <Detail label="Urgency" value={field(payload, 'urgency')} />
    {results.map(result => <div key={result.id}>
      <strong>Result</strong>{' · '}{result.occurredAt && formatDateTime(result.occurredAt)}
      <Detail label="Result value" value={field(result.payload, 'result_value')} />
      <Detail label="Unit" value={field(result.payload, 'unit')} />
      <Detail label="Reference range" value={field(result.payload, 'reference_range')} />
      <Detail label="Interpretation" value={field(result.payload, 'interpretation')} />
      <Detail label="Notes" value={field(result.payload, 'notes')} />
      {arrayField(result.payload, 'parameters').map((parameter, index) =>
        <div key={String(parameter.id ?? index)}><strong>{String(parameter.parameter_name ?? 'Parameter')}</strong>
          <p>{String(parameter.result_value ?? '—')} {String(parameter.unit ?? '')}
            {parameter.reference_range ? ` · range ${String(parameter.reference_range)}` : ''}</p></div>)}
    </div>)}
  </article>;
}

function PrescriptionDetails({ record }: { record: LegacyClinicalRecord }) {
  const product = objectField(record.payload, 'product');
  return <article className="history-note">
    <strong>{product ? field(product, 'product_name') : record.title ?? 'Medicine'}</strong>{' · '}
    <HistoricalStatus record={record} />
    <Detail label="Dosage" value={field(record.payload, 'dosage')} />
    <Detail label="Frequency" value={field(record.payload, 'frequency')} />
    <Detail label="Duration" value={field(record.payload, 'duration')} />
    <Detail label="Route" value={field(record.payload, 'route')} />
    <Detail label="Instructions" value={field(record.payload, 'instructions')} />
    <Detail label="Quantity prescribed" value={field(record.payload, 'total_quantity_to_dispense')} />
  </article>;
}

export function LegacyClinicalHistory({ records, loading, error, embedded = false }: {
  records: LegacyClinicalRecord[]; loading: boolean; error: boolean; embedded?: boolean;
}) {
  const visits = records.filter(record => record.sourceTable === 'appointments');
  const consultations = records.filter(record => record.sourceTable === 'medical_records');
  const labRequests = records.filter(record => record.sourceTable === 'lab_requests');
  const labResults = records.filter(record => record.sourceTable === 'lab_results');
  const prescriptions = records.filter(record => record.sourceTable === 'prescriptions');
  const content = <>
    <p>Previous visits from the old system, with their consultation, lab tests and prescriptions. All dates and statuses are historical.</p>
    {loading ? <p>Loading imported history…</p> : error ? <p role="alert">Imported history could not be loaded.</p> :
      visits.length === 0 ? <p>No previous visit is documented in the old system.</p> :
      visits.map(visit => {
        const visitConsultations = consultations.filter(record => record.parentSourceTable === 'appointments' && record.parentSourceId === visit.sourceId);
        return <details className="history-encounter" key={visit.id}>
          <summary><strong>{visit.occurredAt ? formatDateTime(visit.occurredAt) : 'Date unavailable'} · Previous visit</strong>
            <span><HistoricalStatus record={visit} /></span></summary>
          <div className="history-encounter-content">
            <Detail label="Visit type" value={field(visit.payload, 'appointment_type')} />
            {visitConsultations.length === 0 ? <p>No consultation was recorded for this visit.</p> : visitConsultations.map(consultation => {
              const consultationLabs = labRequests.filter(request => request.parentSourceTable === 'medical_records' && request.parentSourceId === consultation.sourceId);
              const consultationPrescriptions = prescriptions.filter(record => record.parentSourceTable === 'medical_records' && record.parentSourceId === consultation.sourceId);
              return <div key={consultation.id}>
                <h4>Consultation</h4>
                <p>{consultation.authorSnapshot ?? 'Clinician not recorded'} · <HistoricalStatus record={consultation} /></p>
                <ConsultationDetails record={consultation} />
                <h4>Lab tests</h4>
                {consultationLabs.length === 0 ? <p>None recorded.</p> : consultationLabs.map(request =>
                  <LabDetails key={request.id} request={request} results={labResults.filter(result => result.parentSourceTable === 'lab_requests' && result.parentSourceId === request.sourceId)} />)}
                <h4>Prescriptions</h4>
                {consultationPrescriptions.length === 0 ? <p>None recorded.</p> : consultationPrescriptions.map(record =>
                  <PrescriptionDetails key={record.id} record={record} />)}
              </div>;
            })}
          </div>
        </details>;
      })}
  </>;
  return embedded ? <div aria-label="Imported clinical history"><h3>Imported clinical history</h3>{content}</div> :
    <section className="history-panel" aria-label="Imported clinical history"><h2>Imported clinical history</h2>{content}</section>;
}
