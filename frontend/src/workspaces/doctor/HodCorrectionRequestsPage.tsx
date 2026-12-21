import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { WorkspacePage, QueryState } from '../../shared/components/WorkspacePage';
import { fetchHodCorrectionRequests, decideConsultationCorrection, type ConsultationCorrectionRequest } from '../../shared/api/consultationCorrections';
import { fetchHodEncounterChanges, decideEncounterChange, type EncounterChangeRequest } from '../../shared/api/encounterChanges';
import { useAuth } from '../../shared/auth/AuthProvider';
import { useMe } from '../../shared/auth/useMe';
import { formatDateTime } from '../../shared/format/date';

export function HodCorrectionRequestsPage() {
  const { accessToken } = useAuth();
  const { data: me } = useMe();
  const requests = useQuery({ queryKey: ['consultation-corrections', 'hod'], queryFn: () => fetchHodCorrectionRequests(accessToken as string), enabled: !!accessToken });
  const encounterChanges = useQuery({ queryKey: ['encounter-changes', 'hod'], queryFn: () => fetchHodEncounterChanges(accessToken as string), enabled: !!accessToken });
  const pending = (requests.data ?? []).filter(r => r.status === 'PENDING' && r.requestedBy !== me?.userId);
  const pendingEncounters = (encounterChanges.data ?? []).filter(r => r.status === 'PENDING' && r.requestedBy !== me?.userId);
  return <WorkspacePage title="Clinical change approvals" description="Review consultation corrections and encounter changes requested by clinicians in your department.">
    {requests.isLoading || encounterChanges.isLoading ? <QueryState loading title="Loading requests…" /> : requests.isError || encounterChanges.isError ? <QueryState title="Unable to load requests" onRetry={() => { void requests.refetch(); void encounterChanges.refetch(); }} /> : pending.length + pendingEncounters.length === 0 ? <p>No requests need your decision.</p> :
      <div style={{ display: 'grid', gap: 'var(--space-4)' }}>
        {pendingEncounters.map(r => <EncounterChangeReview key={r.id} request={r} />)}
        {pending.map(r => <CorrectionReview key={r.id} request={r} />)}
      </div>}
  </WorkspacePage>;
}

function EncounterChangeReview({ request }: { request: EncounterChangeRequest }) {
  const { accessToken } = useAuth();
  const qc = useQueryClient();
  const [note, setNote] = useState('');
  const decision = useMutation({
    mutationFn: (value: 'APPROVED' | 'REJECTED') => {
      if (!request.id) throw new Error('Encounter change request ID is missing.');
      return decideEncounterChange(request.id, value, note, accessToken as string);
    },
    onSuccess: () => { void qc.invalidateQueries({ queryKey: ['encounter-changes', 'hod'] }); void qc.invalidateQueries({ queryKey: ['encounters', request.encounterId] }); },
  });
  return <article className="workspace-panel">
    <h2>{request.patientName} · Encounter change</h2>
    <p><strong>Reason:</strong> {request.reason}</p>
    {request.targetState && <p><strong>Status:</strong> {request.fromState?.replaceAll('_', ' ') ?? 'Unknown'} → {request.targetState.replaceAll('_', ' ')}</p>}
    {request.targetProviderId && <p><strong>Assigned provider:</strong> {request.fromProviderName ?? 'Unassigned'} → {request.targetProviderName ?? 'Unknown provider'}</p>}
    <label>Decision note<textarea className="clinical-control" rows={2} value={note} onChange={e => setNote(e.target.value)} /></label>
    <div style={{ display: 'flex', gap: 'var(--space-2)', marginTop: 'var(--space-3)' }}>
      <button className="btn btn-primary" disabled={decision.isPending} onClick={() => decision.mutate('APPROVED')}>Approve and apply</button>
      <button className="btn btn-secondary" disabled={decision.isPending || !note.trim()} onClick={() => decision.mutate('REJECTED')}>Reject with reason</button>
    </div>
    {decision.error && <p className="form-error" role="alert">{decision.error.message}</p>}
  </article>;
}

function CorrectionReview({ request }: { request: ConsultationCorrectionRequest }) {
  const { accessToken } = useAuth();
  const qc = useQueryClient();
  const [note, setNote] = useState('');
  const decision = useMutation({
    mutationFn: (value: 'APPROVED' | 'REJECTED') => {
      if (!request.id) throw new Error('Correction request ID is missing.');
      return decideConsultationCorrection(request.id, value, note, accessToken as string);
    },
    onSuccess: () => { void qc.invalidateQueries({ queryKey: ['consultation-corrections', 'hod'] }); },
  });
  return <article className="workspace-panel">
    <h2>{request.patientName} · {formatDateTime(request.createdAt)}</h2>
    <p><strong>Requested correction:</strong> {request.reason}</p>
    <details><summary>Original consultation summary</summary>
      <p><strong>History:</strong> {request.originalHpi || '—'}</p>
      <p><strong>Past medical history:</strong> {request.originalPastMedicalHistory || '—'}</p>
      <p><strong>Past surgical history:</strong> {request.originalPastSurgicalHistory || '—'}</p>
      <p><strong>Comorbidities:</strong> {request.originalComorbidities || '—'}</p>
      <p><strong>Family and social history:</strong> {request.originalFamilySocialHistory || '—'}</p>
      <p><strong>Examination:</strong> {request.originalExamination || '—'}</p>
      <p><strong>Clinical notes:</strong> {request.originalNotes || '—'}</p>
      <p><strong>Treatment plan:</strong> {request.originalTreatmentPlan || '—'}</p>
    </details>
    <label>Decision note<textarea className="clinical-control" value={note} onChange={e => setNote(e.target.value)} rows={2} /></label>
    <div style={{ display: 'flex', gap: 'var(--space-2)', marginTop: 'var(--space-3)' }}>
      <button className="btn btn-primary" disabled={decision.isPending} onClick={() => decision.mutate('APPROVED')}>Approve correction</button>
      <button className="btn btn-secondary" disabled={decision.isPending || !note.trim()} onClick={() => decision.mutate('REJECTED')}>Reject with reason</button>
    </div>
    {decision.error && <p role="alert" className="form-error">{decision.error.message}</p>}
  </article>;
}
