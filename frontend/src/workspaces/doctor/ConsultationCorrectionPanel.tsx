import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState, type FormEvent } from 'react';
import type { ConsultationRecordResponse } from '../../shared/api/clinical';
import { fetchMyCorrectionRequests, requestConsultationCorrection, submitConsultationCorrection, type CorrectionFields } from '../../shared/api/consultationCorrections';
import { useAuth } from '../../shared/auth/AuthProvider';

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

export function ConsultationCorrectionPanel({ record }: { record: ConsultationRecordResponse }) {
  const { accessToken } = useAuth();
  const qc = useQueryClient();
  const [reason, setReason] = useState('');
  const [fields, setFields] = useState<CorrectionFields>(() => Object.fromEntries(FIELDS.map(f => [f.key, record[f.key] ?? ''])) as CorrectionFields);
  const [success, setSuccess] = useState('');
  const requests = useQuery({ queryKey: ['consultation-corrections', 'mine'], queryFn: () => fetchMyCorrectionRequests(accessToken as string), enabled: !!accessToken });
  const current = requests.data?.find(r => r.consultationRecordId === record.id && (r.status === 'PENDING' || r.status === 'APPROVED'));
  const latest = requests.data?.find(r => r.consultationRecordId === record.id);
  const request = useMutation({
    mutationFn: () => requestConsultationCorrection(record.id as string, reason, accessToken as string),
    onSuccess: () => { setReason(''); setSuccess('Correction requested from your department HOD.'); void qc.invalidateQueries({ queryKey: ['consultation-corrections', 'mine'] }); },
  });
  const correct = useMutation({
    mutationFn: () => {
      if (!current?.id) throw new Error('Correction request ID is missing.');
      return submitConsultationCorrection(current.id, fields, accessToken as string);
    },
    onSuccess: () => { setSuccess('Correction saved. The original consultation remains in the encounter history.'); void qc.invalidateQueries({ queryKey: ['consultation-corrections', 'mine'] }); void qc.invalidateQueries({ queryKey: ['consultation-records', 'by-encounter', record.encounterId] }); },
  });
  const submitRequest = (event: FormEvent) => { event.preventDefault(); setSuccess(''); request.mutate(); };
  const submitCorrection = (event: FormEvent) => { event.preventDefault(); setSuccess(''); correct.mutate(); };

  return <div style={{ marginTop: 'var(--space-4)', borderTop: '1px solid var(--border)', paddingTop: 'var(--space-3)' }}>
    <h3>Correct this consultation</h3>
    {requests.isLoading ? <p>Loading correction status…</p> : current?.status === 'PENDING' ?
      <p>Awaiting HOD approval. Reason: {current.reason}</p> : current?.status === 'APPROVED' ?
      <form onSubmit={submitCorrection} style={{ display: 'grid', gap: 'var(--space-3)' }}>
        <p>Approved by your HOD. Update the fields that need correction; the original note will remain available.</p>
        {FIELDS.map(f => <label key={f.key}>{f.label}
          <textarea className="clinical-control" rows={3} value={fields[f.key] ?? ''} onChange={e => setFields({ ...fields, [f.key]: e.target.value })} />
        </label>)}
        <button className="btn btn-primary" disabled={correct.isPending}>{correct.isPending ? 'Saving…' : 'Save correction'}</button>
        {correct.error && <p className="form-error" role="alert">{correct.error.message}</p>}
      </form> : <form onSubmit={submitRequest} style={{ display: 'grid', gap: 'var(--space-3)' }}>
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
