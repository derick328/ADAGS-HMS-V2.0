import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { searchItems, type ItemSearchResultResponse } from '../../shared/api/items';
import { fetchDirectSupplyList, setDirectSupplyItem } from '../../shared/api/prescriptionVisits';
import { useAuth } from '../../shared/auth/AuthProvider';
import { useAdminFacilityId } from '../../shared/auth/useFacilityScope';
import { usePermission } from '../../shared/auth/usePermission';
import { PageHeader } from '../../shared/components/PageHeader';

export function DirectSupplyListPage() {
  const { accessToken } = useAuth();
  const facilityId = useAdminFacilityId();
  const canManage = usePermission('PHARMACY_DIRECT_SUPPLY_MANAGE');
  const queryClient = useQueryClient();
  const [query, setQuery] = useState('');
  const [searched, setSearched] = useState('');
  const [selected, setSelected] = useState<ItemSearchResultResponse | null>(null);
  const [reason, setReason] = useState('');
  const [notice, setNotice] = useState('');
  const list = useQuery({ queryKey: ['prescription-visits', 'allowlist', facilityId], queryFn: () => fetchDirectSupplyList(facilityId as string, accessToken as string), enabled: !!facilityId && !!accessToken });
  const items = useQuery({ queryKey: ['prescription-visits', 'catalogue', searched], queryFn: () => searchItems(searched, accessToken as string), enabled: searched.length > 1 && !!accessToken });
  const change = useMutation({ mutationFn: ({ itemId, enabled }: { itemId: string; enabled: boolean }) => setDirectSupplyItem(facilityId as string, itemId, enabled, reason.trim(), accessToken as string),
    onSuccess: () => { setNotice('Facility list updated.'); setSelected(null); setReason(''); void queryClient.invalidateQueries({ queryKey: ['prescription-visits', 'allowlist'] }); } });
  return <div className="staff-workspace-page">
    <PageHeader title={<>Direct supply medicine list</>} description={<>The pharmacy lead approves medicines for direct supply at this facility. Only classified non-prescription items can be enabled.</>} />
    {list.isError && <p role="alert">Could not load the facility list.</p>}
    <section className="card" style={{ padding: 'var(--space-4)', marginBottom: 'var(--space-4)' }}><h2>Facility list</h2>
      {(list.data ?? []).map(i => <p key={i.itemId}>{i.itemName} · {i.schedule} · {i.enabled ? 'Approved' : 'Removed'}
        {canManage && i.enabled && <button type="button" className="btn btn-secondary" onClick={() => setSelected({ id: i.itemId, name: i.itemName })}>Remove</button>}</p>)}
      {!list.isLoading && !list.data?.length && <p>No medicines approved yet.</p>}
    </section>
    {canManage && <section className="card" style={{ padding: 'var(--space-4)' }}><h2>Approve or remove a medicine</h2>
      <form onSubmit={e => { e.preventDefault(); setSearched(query.trim()); }} className="clinical-filter-bar"><input className="clinical-control" value={query} onChange={e => setQuery(e.target.value)} placeholder="Search medicines" /><button className="btn btn-secondary">Search</button></form>
      {(items.data ?? []).map(i => <button key={i.id} type="button" className="btn btn-secondary" style={{ display: 'block', margin: 'var(--space-2) 0' }} onClick={() => setSelected(i)}>{i.name} · {i.regulatorySchedule}</button>)}
      {selected && <div><p><strong>{selected.name}</strong> · {selected.regulatorySchedule}</p>
        <label>Reason <textarea className="clinical-control" value={reason} onChange={e => setReason(e.target.value)} /></label>
        {change.isError && <p role="alert">{change.error instanceof Error ? change.error.message : 'Could not update list.'}</p>}
        <button className="btn btn-primary" type="button" disabled={!reason.trim() || change.isPending || !selected.id || !['PHARMACY_ONLY_BTC', 'PHARMACY_ONLY_OTC', 'GENERAL_SALES'].includes(selected.regulatorySchedule ?? '')}
          onClick={() => selected.id && change.mutate({ itemId: selected.id, enabled: true })}>Approve</button>
        <button className="btn btn-secondary" type="button" disabled={!reason.trim() || change.isPending || !selected.id} onClick={() => selected.id && change.mutate({ itemId: selected.id, enabled: false })}>Remove</button>
      </div>}
      {notice && <p role="status">{notice}</p>}
    </section>}
  </div>;
}
