import { useMutation, useQuery } from '@tanstack/react-query';
import { useMemo, useState } from 'react';
import { authFetch } from '../../shared/api/client';
import { fetchCurrentStock } from '../../shared/api/stockReports';
import type { ItemSearchResultResponse } from '../../shared/api/items';
import { useAuth } from '../../shared/auth/AuthProvider';
import { TableRegion } from '../../shared/components/TableRegion';

type MedicinePage = { items: ItemSearchResultResponse[]; totalCount: number };
const PAGE_SIZE = 15;

export function MedicationAvailability() {
  const { accessToken } = useAuth();
  const [query, setQuery] = useState('');
  const [page, setPage] = useState(0);
  const [name, setName] = useState('');
  const [details, setDetails] = useState('');
  const medicines = useQuery({
    queryKey: ['medicines', query, page],
    queryFn: () => authFetch<MedicinePage>(`/api/items/medicines?q=${encodeURIComponent(query)}&page=${page}&pageSize=${PAGE_SIZE}`, accessToken as string),
    enabled: !!accessToken,
  });
  const stock = useQuery({ queryKey: ['stock-reports', 'current-stock'], queryFn: () => fetchCurrentStock(accessToken as string), enabled: !!accessToken, staleTime: 30_000 });
  const available = useMemo(() => {
    const totals = new Map<string, number>();
    for (const row of stock.data ?? []) {
      if (!row.itemId || !row.storeName?.toLowerCase().includes('pharmacy')) continue;
      totals.set(row.itemId, (totals.get(row.itemId) ?? 0) + (row.availableQuantity ?? 0));
    }
    return totals;
  }, [stock.data]);
  const suggestion = useMutation({
    mutationFn: () => authFetch('/api/medicine-suggestions', accessToken as string, {
      method: 'POST', body: JSON.stringify({ medicineName: name.trim(), details: details.trim() }),
    }),
    onSuccess: () => { setName(''); setDetails(''); },
  });
  const totalPages = Math.max(1, Math.ceil((medicines.data?.totalCount ?? 0) / PAGE_SIZE));

  return <section className="workspace-panel" style={{ marginTop: 'var(--space-6)' }}>
    <h3>Pharmacy medications and availability</h3>
    <p>Browse the medicine catalogue and current usable pharmacy stock.</p>
    <input className="clinical-control" aria-label="Search medications" placeholder="Search medications" value={query}
      onChange={event => { setQuery(event.target.value); setPage(0); }} />
    {medicines.isLoading || stock.isLoading ? <p>Loading medications…</p> : medicines.isError || stock.isError ?
      <p role="alert">Medication availability could not be loaded.</p> : <>
      <TableRegion><table className="table">
        <thead><tr><th>Medication</th><th>Form</th><th>Pharmacy stock</th></tr></thead>
        <tbody>{(medicines.data?.items ?? []).map(item => <tr key={item.id ?? item.code}>
          <td>{item.name}{item.strength ? ` · ${item.strength}` : ''}</td>
          <td>{item.form ?? '—'}</td>
          <td>{item.id ? `${available.get(item.id) ?? 0} ${item.unit ?? 'units'} available` : '—'}</td>
        </tr>)}</tbody>
      </table></TableRegion>
      {(medicines.data?.items.length ?? 0) === 0 && <p>No medications found.</p>}
      <nav aria-label="Medication pages" style={{ display: 'flex', alignItems: 'center', gap: 'var(--space-3)' }}>
        <button type="button" className="btn btn-secondary" disabled={page === 0} onClick={() => setPage(page - 1)}>Previous</button>
        <span>Page {page + 1} of {totalPages} · {medicines.data?.totalCount ?? 0} medications</span>
        <button type="button" className="btn btn-secondary" disabled={page + 1 >= totalPages} onClick={() => setPage(page + 1)}>Next</button>
      </nav>
    </>}
    <form onSubmit={event => { event.preventDefault(); if (name.trim() && details.trim()) suggestion.mutate(); }} style={{ marginTop: 'var(--space-5)' }}>
      <h4>Suggest a new medication</h4>
      <label>Medication name<input className="clinical-control" maxLength={200} required value={name} onChange={event => setName(event.target.value)} /></label>
      <label>Reason or details<textarea className="clinical-control" maxLength={2000} required rows={3} value={details} onChange={event => setDetails(event.target.value)} /></label>
      <button type="submit" className="btn btn-secondary" disabled={suggestion.isPending}>Send suggestion</button>
      {suggestion.isSuccess && <p role="status">Suggestion sent to pharmacy.</p>}
      {suggestion.isError && <p role="alert">Could not send suggestion. Try again.</p>}
    </form>
  </section>;
}
