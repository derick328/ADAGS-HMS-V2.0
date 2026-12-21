import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState, type FormEvent } from 'react';
import type { EncounterResponse } from '../../shared/api/encounters';
import { fetchEligibleEncounterProviders, fetchMyEncounterChanges, requestEncounterChange } from '../../shared/api/encounterChanges';
import { useAuth } from '../../shared/auth/AuthProvider';

const TRANSITIONS: Record<string, { value: string; label: string }[]> = {
  AWAITING_CONSULT: [{ value: 'IN_CONSULT', label: 'In consultation' }],
  IN_CONSULT: [{ value: 'AWAITING_CONSULT', label: 'Awaiting consultation' }, { value: 'AWAITING_RESULTS', label: 'Awaiting results' }],
  AWAITING_RESULTS: [{ value: 'AWAITING_CONSULT', label: 'Awaiting consultation' }],
};

export function EncounterChangePanel({ encounter }: { encounter: EncounterResponse }) {
  const { accessToken } = useAuth();
  const qc = useQueryClient();
  const [targetState, setTargetState] = useState('');
  const [targetProviderId, setTargetProviderId] = useState('');
  const [reason, setReason] = useState('');
  const [message, setMessage] = useState('');
  const requests = useQuery({ queryKey: ['encounter-changes', 'mine'], queryFn: () => fetchMyEncounterChanges(accessToken as string), enabled: !!accessToken });
  const providers = useQuery({ queryKey: ['encounter-changes', 'providers', encounter.id], queryFn: () => fetchEligibleEncounterProviders(encounter.id as string, accessToken as string), enabled: !!accessToken && !!encounter.id });
  const pending = requests.data?.find(r => r.encounterId === encounter.id && r.status === 'PENDING');
  const latest = requests.data?.find(r => r.encounterId === encounter.id);
  const submit = useMutation({
    mutationFn: () => requestEncounterChange(encounter.id as string, { targetState: targetState || undefined, targetProviderId: targetProviderId || undefined, reason }, accessToken as string),
    onSuccess: () => { setMessage('Encounter change requested from your department HOD.'); setReason(''); setTargetState(''); setTargetProviderId(''); void qc.invalidateQueries({ queryKey: ['encounter-changes', 'mine'] }); },
  });
  const onSubmit = (event: FormEvent) => { event.preventDefault(); setMessage(''); submit.mutate(); };
  return <section className="workspace-panel" style={{ marginTop: 'var(--space-4)' }}>
    <h2>Request encounter change</h2>
    <p>Changes to status or assigned provider need HOD approval. Approval applies the change and records it in the encounter history.</p>
    {pending ? <p role="status">Awaiting HOD decision: {pending.reason}</p> :
      <form onSubmit={onSubmit} style={{ display: 'grid', gap: 'var(--space-3)' }}>
        {latest?.status === 'REJECTED' && <p>Previous request rejected: {latest.decisionNote || 'No reason supplied.'}</p>}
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
        <label>Reason for change<textarea className="clinical-control" required minLength={10} rows={2} value={reason} onChange={e => setReason(e.target.value)} /></label>
        <button className="btn btn-secondary" disabled={submit.isPending || reason.trim().length < 10 || (!targetState && !targetProviderId)}>{submit.isPending ? 'Requesting…' : 'Request HOD approval'}</button>
        {submit.error && <p className="form-error" role="alert">{submit.error.message}</p>}
      </form>}
    {message && <p role="status">{message}</p>}
  </section>;
}
