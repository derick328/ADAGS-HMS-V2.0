import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { fetchPendingDirectSupplyProposals, reviewDirectSupplyProposal } from '../../shared/api/prescriptionVisits';
import { useAuth } from '../../shared/auth/AuthProvider';
import { useAdminFacilityId } from '../../shared/auth/useFacilityScope';
import { usePermission } from '../../shared/auth/usePermission';
import { PageHeader } from '../../shared/components/PageHeader';
import { formatDateTime } from '../../shared/format/date';

export function DirectSupplyApprovalsPage() {
  const { accessToken } = useAuth();
  const facilityId = useAdminFacilityId();
  const canApprove = usePermission('PHARMACY_DIRECT_SUPPLY_APPROVE');
  const queryClient = useQueryClient();
  const [notes, setNotes] = useState<Record<string, string>>({});
  const pending = useQuery({ queryKey: ['prescription-visits', 'proposals', 'pending', facilityId],
    queryFn: () => fetchPendingDirectSupplyProposals(facilityId as string, accessToken as string),
    enabled: !!accessToken && !!facilityId && canApprove, refetchInterval: 15000 });
  const review = useMutation({ mutationFn: ({ id, approved }: { id: string; approved: boolean }) =>
    reviewDirectSupplyProposal(id, approved, notes[id]?.trim() ?? '', accessToken as string),
    onSuccess: () => { void queryClient.invalidateQueries({ queryKey: ['prescription-visits', 'proposals'] });
      void queryClient.invalidateQueries({ queryKey: ['prescription-visits', 'allowlist'] }); } });

  if (!canApprove) return null;
  return <section className="card" style={{ padding: 'var(--space-4)' }}>
    <PageHeader title="Direct supply medicine approvals" description="Review changes proposed by pharmacists. Only approved additions become available for direct supply." />
    {pending.isError && <p role="alert">Could not load direct supply proposals.</p>}
    {review.isError && <p role="alert">{review.error instanceof Error ? review.error.message : 'Could not review proposal.'}</p>}
    {(pending.data ?? []).map(item => <div key={item.id ?? item.itemId} style={{ padding: 'var(--space-3) 0', borderBottom: '1px solid var(--border-subtle)' }}>
      <p><strong>{item.enabled ? 'Add' : 'Remove'} {item.itemName}</strong> · {item.schedule} · {item.proposedAt ? formatDateTime(item.proposedAt) : 'Date unavailable'}</p>
      <p>Pharmacist’s reason: {item.reason}</p>
      <label>Admin review note <input className="clinical-control" value={notes[item.id ?? ''] ?? ''}
        onChange={event => item.id && setNotes(current => ({ ...current, [item.id as string]: event.target.value }))} /></label>
      <div style={{ display: 'flex', gap: 'var(--space-2)', marginTop: 'var(--space-2)' }}>
        <button type="button" className="btn btn-primary" disabled={!item.id || !notes[item.id ?? '']?.trim() || review.isPending}
          onClick={() => item.id && review.mutate({ id: item.id, approved: true })}>Approve</button>
        <button type="button" className="btn btn-secondary" disabled={!item.id || !notes[item.id ?? '']?.trim() || review.isPending}
          onClick={() => item.id && review.mutate({ id: item.id, approved: false })}>Reject</button>
      </div>
    </div>)}
    {!pending.isLoading && !pending.data?.length && <p>No direct supply proposals await approval.</p>}
  </section>;
}
