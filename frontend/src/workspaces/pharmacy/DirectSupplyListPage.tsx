import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { searchItems, type ItemSearchResultResponse } from '../../shared/api/items';
import { fetchDirectSupplyList, fetchMyDirectSupplyProposals, proposeDirectSupplyItem } from '../../shared/api/prescriptionVisits';
import { useAuth } from '../../shared/auth/AuthProvider';
import { useAdminFacilityId } from '../../shared/auth/useFacilityScope';
import { usePermission } from '../../shared/auth/usePermission';
import { PageHeader } from '../../shared/components/PageHeader';

const ELIGIBLE_SCHEDULES = ['PHARMACY_ONLY_BTC', 'PHARMACY_ONLY_OTC', 'GENERAL_SALES'];
type SelectedMedicine = Pick<ItemSearchResultResponse, 'id' | 'name'> & { regulatorySchedule?: string };

export function DirectSupplyListPage() {
  const { accessToken } = useAuth();
  const facilityId = useAdminFacilityId();
  const canPropose = usePermission('PHARMACY_DIRECT_SUPPLY_PROPOSE');
  const queryClient = useQueryClient();
  const [query, setQuery] = useState('');
  const [searched, setSearched] = useState('');
  const [selected, setSelected] = useState<SelectedMedicine | null>(null);
  const [enabled, setEnabled] = useState(true);
  const [reason, setReason] = useState('');
  const [notice, setNotice] = useState('');
  const list = useQuery({ queryKey: ['prescription-visits', 'allowlist', facilityId], queryFn: () => fetchDirectSupplyList(facilityId as string, accessToken as string), enabled: !!facilityId && !!accessToken && canPropose });
  const proposals = useQuery({ queryKey: ['prescription-visits', 'proposals', 'mine', facilityId], queryFn: () => fetchMyDirectSupplyProposals(facilityId as string, accessToken as string), enabled: !!facilityId && !!accessToken && canPropose });
  const items = useQuery({ queryKey: ['prescription-visits', 'catalogue', searched], queryFn: () => searchItems(searched, accessToken as string), enabled: searched.length > 1 && !!accessToken && canPropose });
  const propose = useMutation({ mutationFn: () => proposeDirectSupplyItem(facilityId as string, selected?.id as string, enabled, reason.trim(), accessToken as string),
    onSuccess: () => { setNotice('Proposal sent to admin for approval.'); setSelected(null); setReason(''); void queryClient.invalidateQueries({ queryKey: ['prescription-visits', 'proposals'] }); } });

  return <div className="staff-workspace-page">
    <PageHeader title="Direct supply medicine proposals" description="Suggest medicines for direct pharmacy supply. An admin must approve each change before it takes effect." />
    {!canPropose ? <p>Proposal permission is required.</p> : <>
      <section className="card" style={{ padding: 'var(--space-4)', marginBottom: 'var(--space-4)' }}>
        <h2>Approved facility list</h2>
        {list.isError && <p role="alert">Could not load the approved list.</p>}
        {(list.data ?? []).filter(item => item.enabled).map(item => <p key={item.itemId}>{item.itemName} · {item.schedule}
          <button type="button" className="btn btn-secondary" onClick={() => { setSelected({ id: item.itemId, name: item.itemName, regulatorySchedule: item.schedule }); setEnabled(false); setNotice(''); }}>Propose removal</button></p>)}
        {!list.isLoading && !list.data?.some(item => item.enabled) && <p>No medicines approved yet.</p>}
      </section>
      <section className="card" style={{ padding: 'var(--space-4)', marginBottom: 'var(--space-4)' }}>
        <h2>Propose a medicine</h2>
        <form onSubmit={event => { event.preventDefault(); setSearched(query.trim()); }} className="clinical-filter-bar">
          <input className="clinical-control" value={query} onChange={event => setQuery(event.target.value)} placeholder="Search medicines" aria-label="Search medicines" />
          <button className="btn btn-secondary" type="submit">Search</button>
        </form>
        {(items.data ?? []).map(item => <button key={item.id} type="button" className="btn btn-secondary" style={{ display: 'block', margin: 'var(--space-2) 0' }}
          onClick={() => { setSelected(item); setEnabled(true); setNotice(''); }}>{item.name} · {item.regulatorySchedule}</button>)}
        {selected && <div><p><strong>{enabled ? 'Add' : 'Remove'} {selected.name}</strong> · {selected.regulatorySchedule}</p>
          <label>Reason <textarea className="clinical-control" value={reason} onChange={event => setReason(event.target.value)} /></label>
          {propose.isError && <p role="alert">{propose.error instanceof Error ? propose.error.message : 'Could not submit proposal.'}</p>}
          <button className="btn btn-primary" type="button" disabled={!reason.trim() || propose.isPending || !selected.id || (enabled && !ELIGIBLE_SCHEDULES.includes(selected.regulatorySchedule ?? ''))}
            onClick={() => propose.mutate()}>Send proposal to admin</button>
        </div>}
        {notice && <p role="status">{notice}</p>}
      </section>
      <section className="card" style={{ padding: 'var(--space-4)' }}>
        <h2>My proposals</h2>
        {proposals.isError && <p role="alert">Could not load proposals.</p>}
        {(proposals.data ?? []).map(item => <p key={item.id}>{item.itemName} · {item.enabled ? 'Add' : 'Remove'} · {item.status}{item.reviewNote ? ` · ${item.reviewNote}` : ''}</p>)}
        {!proposals.isLoading && !proposals.data?.length && <p>No proposals yet.</p>}
      </section>
    </>}
  </div>;
}
