import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState, type FormEvent } from 'react';
import type { ConsultationRecordResponse } from '../../shared/api/clinical';
import { fetchMyCorrectionRequests, requestConsultationCorrection, submitConsultationCorrection, type ConsultationCorrectionRequest, type CorrectionFields } from '../../shared/api/consultationCorrections';
import { useAuth } from '../../shared/auth/AuthProvider';
import './ClinicalChangeRequests.css';

const FIELDS: { key: keyof CorrectionFields; label: string }[] = [
  { key: 'historyOfPresentingIllness', label: 'History of presenting illness' },
  { key: 'pastMedicalHistory', label: 'Past medical history' },
  { key: 'pastSurgicalHistory', label: 'Past surgical history' },
  { key: 'comorbidities', label: 'Comorbidities' },
  { key: 'familySocialHistory', label: 'Family and social history' },
  { key: 'physicalExamination', label: 'Physical examination' },
  { key: 'clinicalNotes', label: 'Clinical notes' },
  { key: 'treatmentPlan', label: 'Treatment plan' },
];

export function ApprovedConsultationCorrectionPanel({ request }: { request: ConsultationCorrectionRequest }) {
  const { accessToken } = useAuth();
  const qc = useQueryClient();
  const [fields, setFields] = useState<CorrectionFields>({
    historyOfPresentingIllness: request.originalHpi ?? '',
    pastMedicalHistory: request.originalPastMedicalHistory ?? '',
    pastSurgicalHistory: request.originalPastSurgicalHistory ?? '',
    comorbidities: request.originalComorbidities ?? '',
    familySocialHistory: request.originalFamilySocialHistory ?? '',
    physicalExamination: request.originalExamination ?? '',
    clinicalNotes: request.originalNotes ?? '',
    treatmentPlan: request.originalTreatmentPlan ?? '',
  });
  const [saved, setSaved] = useState(false);
  const correction = useMutation({
    mutationFn: () => submitConsultationCorrection(request.id as string, fields, accessToken as string),
    onSuccess: () => {
      setSaved(true);
      void qc.invalidateQueries({ queryKey: ['consultation-corrections', 'mine'] });
      void qc.invalidateQueries({ queryKey: ['consultation-records', 'by-encounter', request.encounterId] });
    },
  });
  return <section id="approved-correction" className="workspace-panel approved-correction-editor">
    <div className="clinical-change-header">
      <h2>HOD approved consultation correction</h2>
      <p>Reason: {request.reason}. Edit the fields below and save a new correction. The original consultation remains available.</p>
    </div>
    {saved ? <p className="clinical-change-body" role="status">Correction saved in the encounter history.</p> :
      <form className="approved-correction-form" onSubmit={event => { event.preventDefault(); correction.mutate(); }}>
        {FIELDS.map(field => <label key={field.key}>{field.label}
          <textarea className="clinical-control" value={fields[field.key] ?? ''} onChange={event => setFields({ ...fields, [field.key]: event.target.value })} />
        </label>)}
        <div className="clinical-change-actions"><button type="submit" className="btn btn-primary" disabled={correction.isPending}>{correction.isPending ? 'Saving…' : 'Save correction'}</button></div>
        {correction.error && <p className="form-error" role="alert">{correction.error.message}</p>}
      </form>}
  </section>;
}

export function ConsultationCorrectionPanel({ record }: { record: ConsultationRecordResponse }) {
  const { accessToken } = useAuth();
  const qc = useQueryClient();
  const [reason, setReason] = useState('');
  const [success, setSuccess] = useState('');
  const requests = useQuery({ queryKey: ['consultation-corrections', 'mine'], queryFn: () => fetchMyCorrectionRequests(accessToken as string), enabled: !!accessToken });
  const current = requests.data?.find(r => r.consultationRecordId === record.id && (r.status === 'PENDING' || r.status === 'APPROVED'));
  const latest = requests.data?.find(r => r.consultationRecordId === record.id);
  const request = useMutation({
    mutationFn: () => requestConsultationCorrection(record.id as string, reason, accessToken as string),
    onSuccess: () => { setReason(''); setSuccess('Correction requested from your department HOD.'); void qc.invalidateQueries({ queryKey: ['consultation-corrections', 'mine'] }); },
  });
  const submitRequest = (event: FormEvent) => { event.preventDefault(); setSuccess(''); request.mutate(); };

  return <div style={{ marginTop: 'var(--space-4)', borderTop: '1px solid var(--border)', paddingTop: 'var(--space-3)' }}>
    <h3>Correct this consultation</h3>
    {requests.isLoading ? <p>Loading correction status…</p> : current?.status === 'PENDING' ?
      <p>Awaiting HOD approval. Reason: {current.reason}</p> : current?.status === 'APPROVED' ?
      <p>Approved by your HOD. The correction editor is at the top of this encounter.</p> : <form onSubmit={submitRequest} style={{ display: 'grid', gap: 'var(--space-3)' }}>
        {latest?.status === 'REJECTED' && <p>Previous request rejected: {latest.decisionNote || 'No reason supplied.'}</p>}
        <label>Reason for correction
          <textarea className="clinical-control" required minLength={10} rows={2} value={reason} onChange={e => setReason(e.target.value)} placeholder="Explain what needs correcting (at least 10 characters)" />
        </label>
        <button className="btn btn-secondary" disabled={request.isPending || reason.trim().length < 10}>{request.isPending ? 'Requesting…' : 'Request HOD approval'}</button>
        {request.error && <p className="form-error" role="alert">{request.error.message}</p>}
      </form>}
    {success && <p role="status">{success}</p>}
  </div>;
}
