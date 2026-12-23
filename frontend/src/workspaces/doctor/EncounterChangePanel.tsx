import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useState, type FormEvent } from 'react';
import type { EncounterResponse } from '../../shared/api/encounters';
import { fetchEligibleEncounterProviders, fetchMyEncounterChanges, requestEncounterChange } from '../../shared/api/encounterChanges';
import { useAuth } from '../../shared/auth/AuthProvider';
import { formatDateTime } from '../../shared/format/date';
import './ClinicalChangeRequests.css';

const TRANSITIONS: Record<string, { value: string; label: string }[]> = {
  AWAITING_CONSULT: [{ value: 'IN_CONSULT', label: 'In consultation' }],
  IN_CONSULT: [{ value: 'AWAITING_CONSULT', label: 'Awaiting consultation' }, { value: 'AWAITING_RESULTS', label: 'Awaiting results' }],
  AWAITING_RESULTS: [{ value: 'AWAITING_CONSULT', label: 'Awaiting consultation' }],
};

const countWords = (value: string) => value.trim().split(/\s+/).filter(Boolean).length;

export function EncounterChangePanel({ encounter }: { encounter: EncounterResponse }) {
  const { accessToken } = useAuth();
  const qc = useQueryClient();
  const [targetState, setTargetState] = useState('');
  const [targetProviderId, setTargetProviderId] = useState('');
  const [reason, setReason] = useState('');
  const [reasonTouched, setReasonTouched] = useState(false);
  const [submitAttempted, setSubmitAttempted] = useState(false);
  const [message, setMessage] = useState('');
  const requests = useQuery({ queryKey: ['encounter-changes', 'mine'], queryFn: () => fetchMyEncounterChanges(accessToken as string), enabled: !!accessToken, refetchInterval: 30_000 });
  const providers = useQuery({ queryKey: ['encounter-changes', 'providers', encounter.id], queryFn: () => fetchEligibleEncounterProviders(encounter.id as string, accessToken as string), enabled: !!accessToken && !!encounter.id });
  const pending = requests.data?.find(r => r.encounterId === encounter.id && r.status === 'PENDING');
  const latest = requests.data?.find(r => r.encounterId === encounter.id);
  const decisions = (requests.data ?? []).filter(r => r.encounterId === encounter.id && r.status !== 'PENDING');
  useEffect(() => {
    if (latest?.status === 'APPROVED') {
      void qc.invalidateQueries({ queryKey: ['encounters', encounter.id] });
    }
  }, [latest?.id, latest?.status, encounter.id, qc]);
  const wordCount = countWords(reason);
  const reasonError = reasonTouched && wordCount < 10;
  const submit = useMutation({
    mutationFn: () => requestEncounterChange(encounter.id as string, { targetState: targetState || undefined, targetProviderId: targetProviderId || undefined, reason: reason.trim() }, accessToken as string),
    onSuccess: () => { setMessage('Encounter change requested from your department HOD.'); setReason(''); setReasonTouched(false); setSubmitAttempted(false); setTargetState(''); setTargetProviderId(''); void qc.invalidateQueries({ queryKey: ['encounter-changes', 'mine'] }); },
  });
  const onSubmit = (event: FormEvent) => {
    event.preventDefault();
    setReasonTouched(true);
    setSubmitAttempted(true);
    setMessage('');
    if (wordCount < 10 || (!targetState && !targetProviderId)) return;
    submit.mutate();
  };
  return <section className="workspace-panel clinical-change-card" style={{ marginTop: 'var(--space-4)' }}>
    <div className="clinical-change-header">
      <h2>Request encounter change</h2>
      <p>Ask your department HOD to approve a status or provider change. Approved changes appear in the encounter history.</p>
    </div>
    {requests.isError && <p className="clinical-change-body" role="alert">Could not load HOD decisions. <button type="button" className="btn btn-secondary" onClick={() => { void requests.refetch(); }}>Try again</button></p>}
    {decisions.length > 0 && <div className="clinical-change-body" aria-label="HOD encounter change decisions">
      <h3>HOD decisions</h3>
      <ul>{decisions.map(decision => <li key={decision.id}>
        <strong>{decision.status === 'APPROVED' ? 'Approved and applied' : 'Rejected'}</strong>
        {' · '}{formatDateTime(decision.decidedAt)}
        {' · '}{[
          decision.targetState ? `status to ${decision.targetState.replaceAll('_', ' ').toLowerCase()}` : null,
          decision.targetProviderId ? `assigned provider to ${decision.targetProviderName ?? 'the selected clinician'}` : null,
        ].filter(Boolean).join(' and ')}
      </li>)}</ul>
      <p>Current encounter status and assignment are shown above.</p>
    </div>}
    {pending ? <p className="clinical-change-body" role="status">Awaiting HOD decision: {pending.reason}</p> :
      <form className="clinical-change-form" onSubmit={onSubmit} noValidate>
        {latest?.status === 'REJECTED' && <p className="clinical-change-notice">Previous request rejected: {latest.decisionNote || 'No reason supplied.'}</p>}
        <div className="clinical-change-grid">
          <label>New status
            <select className="clinical-control" value={targetState} onChange={e => setTargetState(e.target.value)}>
              <option value="">Keep current status</option>{(TRANSITIONS[encounter.state ?? ''] ?? []).map(s => <option key={s.value} value={s.value}>{s.label}</option>)}
            </select>
          </label>
          <label>Assigned provider
            <select className="clinical-control" value={targetProviderId} onChange={e => setTargetProviderId(e.target.value)}>
              <option value="">Keep current provider</option>{(providers.data ?? []).filter(p => p.id !== encounter.assignedProviderId).map(p => <option key={p.id} value={p.id}>{p.username}</option>)}
            </select>
          </label>
        </div>
        {submitAttempted && !targetState && !targetProviderId && <p className="form-error" role="alert">Choose a new status or assigned provider.</p>}
        <label htmlFor={`encounter-change-reason-${encounter.id}`}>Reason for change</label>
        <textarea id={`encounter-change-reason-${encounter.id}`} className="clinical-control" required aria-invalid={reasonError} aria-describedby={reasonError ? `encounter-change-error-${encounter.id}` : undefined} value={reason} onChange={e => setReason(e.target.value)} onBlur={() => setReasonTouched(true)} placeholder="Describe the error and the change you need in at least 10 words" />
        {reasonError && <p id={`encounter-change-error-${encounter.id}`} className="form-error" role="alert">Enter at least 10 words for the reason for change ({wordCount}/10).</p>}
        <div className="clinical-change-actions">
          <button type="submit" className="btn btn-primary" disabled={submit.isPending}>{submit.isPending ? 'Requesting…' : 'Request HOD approval'}</button>
        </div>
        {submit.error && <p className="form-error" role="alert">{submit.error.message}</p>}
      </form>}
    {message && <p className="clinical-change-body" role="status">{message}</p>}
  </section>;
}
