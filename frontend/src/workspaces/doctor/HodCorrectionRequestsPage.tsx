import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { WorkspacePage, QueryState } from '../../shared/components/WorkspacePage';
import { fetchHodCorrectionRequests, decideConsultationCorrection, type ConsultationCorrectionRequest } from '../../shared/api/consultationCorrections';
import { fetchHodEncounterChanges, decideEncounterChange, type EncounterChangeRequest } from '../../shared/api/encounterChanges';
import { useAuth } from '../../shared/auth/AuthProvider';
import { ApiError } from '../../shared/api/client';
import { formatDateTime } from '../../shared/format/date';
import './ClinicalChangeRequests.css';

export function HodCorrectionRequestsPage() {
  const { accessToken } = useAuth();
  const [view, setView] = useState<'pending' | 'history'>('pending');
  const requests = useQuery({ queryKey: ['consultation-corrections', 'hod'], queryFn: () => fetchHodCorrectionRequests(accessToken as string), enabled: !!accessToken, refetchInterval: 30_000, retry: false });
  const encounterChanges = useQuery({ queryKey: ['encounter-changes', 'hod'], queryFn: () => fetchHodEncounterChanges(accessToken as string), enabled: !!accessToken && requests.isSuccess, refetchInterval: 30_000 });
  const pending = (requests.data ?? []).filter(r => r.status === 'PENDING');
  const pendingEncounters = (encounterChanges.data ?? []).filter(r => r.status === 'PENDING');
  const history = [
    ...(requests.data ?? []).filter(r => r.status !== 'PENDING').map(r => ({
      id: r.id, kind: 'Consultation correction', patientName: r.patientName, requesterName: r.requesterName,
      status: r.status, reason: r.reason, note: r.decisionNote, decidedAt: r.decidedAt,
      change: null as string | null,
    })),
    ...(encounterChanges.data ?? []).filter(r => r.status !== 'PENDING').map(r => ({
      id: r.id, kind: 'Encounter change', patientName: r.patientName, requesterName: r.requesterName,
      status: r.status, reason: r.reason, note: r.decisionNote, decidedAt: r.decidedAt,
      change: [
        r.targetState ? `Status: ${r.fromState?.replaceAll('_', ' ') ?? 'Unknown'} → ${r.targetState.replaceAll('_', ' ')}` : null,
        r.targetProviderId ? `Provider: ${r.fromProviderName ?? 'Unassigned'} → ${r.targetProviderName ?? 'Unknown provider'}` : null,
      ].filter(Boolean).join(' · '),
    })),
  ].sort((a, b) => (b.decidedAt ?? '').localeCompare(a.decidedAt ?? ''));
  return <WorkspacePage title="HOD approvals" description="Review clinical change requests for your appointed departments and track decisions.">
    {requests.isLoading ? <QueryState loading title="Checking HOD access…" /> : requests.error instanceof ApiError && requests.error.status === 403 ?
      <p role="status">You have no active HOD appointment. Ask an administrator to appoint you to a clinical department.</p> : requests.isError ?
      <QueryState title="Unable to load HOD requests" onRetry={() => { void requests.refetch(); }} /> : <>
        <div className="staff-page-actions" role="group" aria-label="HOD request views" style={{ margin: 'var(--space-3) 0' }}>
          <button type="button" className={view === 'pending' ? 'btn btn-primary' : 'btn btn-secondary'} onClick={() => setView('pending')}>Pending ({pending.length + pendingEncounters.length})</button>
          <button type="button" className={view === 'history' ? 'btn btn-primary' : 'btn btn-secondary'} onClick={() => setView('history')}>Decision history</button>
        </div>
        {encounterChanges.isLoading ? <QueryState loading title="Loading requests…" /> : encounterChanges.isError ?
          <QueryState title="Unable to load encounter changes" onRetry={() => { void encounterChanges.refetch(); }} /> :
          view === 'pending' ? pending.length + pendingEncounters.length === 0 ? <p>No requests need your decision.</p> :
            <div className="hod-approval-list">
              {pendingEncounters.map(r => <EncounterChangeReview key={r.id} request={r} />)}
              {pending.map(r => <CorrectionReview key={r.id} request={r} />)}
            </div> : history.length === 0 ? <p>No decisions recorded for this department yet.</p> :
            <div className="hod-approval-list">{history.map(item => <article className="workspace-panel hod-approval-card" key={`${item.kind}-${item.id}`}>
              <h2>{item.patientName} · {item.kind}</h2>
              <p><strong>Requested by:</strong> {item.requesterName ?? 'Clinician'} · <strong>Status:</strong> {item.status === 'USED' ? 'Correction saved' : item.status}</p>
              <p><strong>Reason:</strong> {item.reason}</p>
              {item.change && <p><strong>Requested change:</strong> {item.change}</p>}
              {item.note && <p><strong>HOD note:</strong> {item.note}</p>}
              {item.decidedAt && <p><strong>Decided:</strong> {formatDateTime(item.decidedAt)}</p>}
            </article>)}</div>}
      </>}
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
  return <article className="workspace-panel hod-approval-card">
    <h2>{request.patientName} · Encounter change</h2>
    <p><strong>Requested by:</strong> {request.requesterName ?? 'Clinician'} · {formatDateTime(request.createdAt)}</p>
    <p><strong>Reason:</strong> {request.reason}</p>
    {request.targetState && <p><strong>Status:</strong> {request.fromState?.replaceAll('_', ' ') ?? 'Unknown'} → {request.targetState.replaceAll('_', ' ')}</p>}
    {request.targetProviderId && <p><strong>Assigned provider:</strong> {request.fromProviderName ?? 'Unassigned'} → {request.targetProviderName ?? 'Unknown provider'}</p>}
    <label>Decision note<textarea className="clinical-control" rows={2} value={note} onChange={e => setNote(e.target.value)} /></label>
    <div className="clinical-change-actions">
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
  return <article className="workspace-panel hod-approval-card">
    <h2>{request.patientName} · Consultation correction</h2>
    <p><strong>Requested by:</strong> {request.requesterName ?? 'Clinician'} · {formatDateTime(request.createdAt)}</p>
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
    <div className="clinical-change-actions">
      <button className="btn btn-primary" disabled={decision.isPending} onClick={() => decision.mutate('APPROVED')}>Approve correction</button>
      <button className="btn btn-secondary" disabled={decision.isPending || !note.trim()} onClick={() => decision.mutate('REJECTED')}>Reject with reason</button>
    </div>
    {decision.error && <p role="alert" className="form-error">{decision.error.message}</p>}
  </article>;
}
