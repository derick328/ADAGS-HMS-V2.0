import { useMutation, useQuery } from '@tanstack/react-query';
import { useMemo, useState } from 'react';
import { authFetch } from '../../shared/api/client';
import { searchItems, type ItemSearchResultResponse } from '../../shared/api/items';
import { fetchCurrentStock } from '../../shared/api/stockReports';
import { fetchAuthorizedStockStores } from '../../shared/api/stores';
import type { CurrentStockResponse } from '../../shared/api/stockReports';
import { useAuth } from '../../shared/auth/AuthProvider';
import { dosageForm, dosageFormLabel } from './prescriptionQuantity';
import { useDosageFormCatalogue } from '../../shared/api/dosageForms';
import './MedicationAvailability.css';

const PAGE_SIZE = 8;
type StockedMedicine = { id: string; code: string; name: string; form?: string; strength?: string; unit?: string; available: number };

export function MedicationAvailability({ facilityId, onSelect }: { facilityId?: string; onSelect: (item: ItemSearchResultResponse) => void }) {
  useDosageFormCatalogue();
  const { accessToken } = useAuth();
  const [query, setQuery] = useState('');
  const [page, setPage] = useState(0);
  const [showUnavailable, setShowUnavailable] = useState(false);
  const [selectingId, setSelectingId] = useState<string | null>(null);
  const [selectError, setSelectError] = useState<string | null>(null);
  const [name, setName] = useState('');
  const [details, setDetails] = useState('');
  const stores = useQuery({ queryKey: ['stores', 'authorized-stock'], queryFn: () => fetchAuthorizedStockStores(accessToken as string), enabled: !!accessToken, staleTime: 30_000 });
  const pharmacyStoreIds = useMemo(() => new Set((stores.data ?? []).filter(store => store.type === 'MAIN_PHARMACY' && store.facilityId === facilityId).map(store => store.id)), [stores.data, facilityId]);
  const stock = useQuery({ queryKey: ['stock-reports', 'current-stock'], queryFn: () => fetchCurrentStock(accessToken as string), enabled: !!accessToken, staleTime: 30_000 });
  const medicines = useMemo(() => {
    const byId = new Map<string, StockedMedicine>();
    for (const row of (stock.data ?? []) as CurrentStockResponse[]) {
      if (!row.itemId || !row.storeId || !pharmacyStoreIds.has(row.storeId)) continue;
      const current = byId.get(row.itemId) ?? { id: row.itemId, code: row.itemCode ?? '', name: row.itemName ?? 'Unnamed medicine', form: row.form, strength: row.strength, unit: row.baseUnit, available: 0 };
      current.available += row.availableQuantity ?? 0;
      byId.set(row.itemId, current);
    }
    return [...byId.values()].sort((a, b) => a.name.localeCompare(b.name));
  }, [stock.data, pharmacyStoreIds]);
  const filtered = medicines.filter(item => (showUnavailable || item.available > 0)
    && `${item.name} ${item.code} ${item.strength ?? ''} ${item.form ?? ''}`.toLowerCase().includes(query.trim().toLowerCase()));
  const totalPages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const currentPage = Math.min(page, totalPages - 1);
  const visible = filtered.slice(currentPage * PAGE_SIZE, (currentPage + 1) * PAGE_SIZE);
  const suggestion = useMutation({
    mutationFn: () => authFetch('/api/medicine-suggestions', accessToken as string, {
      method: 'POST', body: JSON.stringify({ medicineName: name.trim(), details: details.trim() }),
    }),
    onSuccess: () => { setName(''); setDetails(''); },
  });

  async function add(item: StockedMedicine) {
    if (!item.code || item.available <= 0) return;
    setSelectingId(item.id);
    setSelectError(null);
    try {
      const latest = await stock.refetch();
      const stillAvailable = (latest.data ?? []).some(row => row.itemId === item.id && row.storeId
        && pharmacyStoreIds.has(row.storeId) && (row.availableQuantity ?? 0) > 0);
      if (latest.isError || !stillAvailable) {
        setSelectError(`${item.name} has no usable stock in this facility's pharmacy. Refresh the list and choose another medicine.`);
        return;
      }
      const match = (await searchItems(item.code, accessToken as string)).find(result => result.id === item.id);
      if (!match || match.selectable === false) {
        setSelectError(`${item.name} cannot be added: ${match?.unselectableReason ?? 'Catalogue details are unavailable.'}`);
        return;
      }
      onSelect(match);
    } catch {
      setSelectError(`Could not check ${item.name}. Try again.`);
    } finally {
      setSelectingId(null);
    }
  }

  return <section className="workspace-panel medication-catalogue" aria-labelledby="medication-catalogue-title">
    <div className="medication-catalogue-heading">
      <div><h3 id="medication-catalogue-title">Pharmacy medications and availability</h3><p>Available medicines from stores you can view. Select one to enter the dose above.</p></div>
      <span className="badge badge-info">{medicines.filter(item => item.available > 0).length} in stock</span>
    </div>
    <div className="medication-catalogue-search">
      <label htmlFor="medication-catalogue-query">Search medications</label>
      <input id="medication-catalogue-query" className="clinical-control" placeholder="Search by name, code, strength, or form" value={query}
        onChange={event => { setQuery(event.target.value); setPage(0); }} />
      <label className="medication-catalogue-toggle"><input type="checkbox" checked={showUnavailable} onChange={event => { setShowUnavailable(event.target.checked); setPage(0); }} /> Show stocked items with no usable quantity</label>
    </div>
    {stock.isLoading || stores.isLoading ? <p className="medication-catalogue-message">Loading stock…</p>
      : stock.isError || stores.isError ? <p className="medication-catalogue-message" role="alert">Medication stock could not be loaded.</p>
      : visible.length === 0 ? <p className="medication-catalogue-message">{query ? 'No matching medications in the stock report.' : 'No medicines with usable stock are available.'}</p>
      : <ul className="medication-catalogue-list" aria-label="Medications">
          {visible.map(item => <li key={item.id}>
            <div className="medication-catalogue-item"><strong>{item.name}</strong>{item.strength && <span>{item.strength}</span>}<small>{item.code}</small></div>
            <span className="medication-catalogue-form">{dosageForm(item.form) ? dosageFormLabel(item.form) : 'Form not configured'}</span>
            <span className={`badge ${item.available > 0 ? 'badge-success' : 'badge-critical'}`}>{item.available > 0 ? `${item.available} ${item.unit ?? 'units'} available` : 'Out of stock'}</span>
            <button type="button" className="btn btn-secondary" disabled={item.available <= 0 || !dosageForm(item.form) || selectingId !== null} onClick={() => void add(item)}>{selectingId === item.id ? 'Checking…' : 'Select medicine'}</button>
          </li>)}
        </ul>}
    {selectError && <p className="medication-catalogue-message field-error" role="alert">{selectError}</p>}
    <nav className="medication-catalogue-pagination" aria-label="Medication pages">
      <span>{filtered.length} medications · Page {currentPage + 1} of {totalPages}</span>
      <div><button type="button" className="btn btn-secondary" disabled={currentPage === 0} onClick={() => setPage(currentPage - 1)}>Previous</button>
      <button type="button" className="btn btn-secondary" disabled={currentPage + 1 >= totalPages} onClick={() => setPage(currentPage + 1)}>Next</button></div>
    </nav>
    <details className="medication-catalogue-suggestion"><summary>Suggest a new medication</summary>
      <form onSubmit={event => { event.preventDefault(); if (name.trim() && details.trim()) suggestion.mutate(); }}>
        <label>Medication name<input className="clinical-control" maxLength={200} required value={name} onChange={event => setName(event.target.value)} /></label>
        <label>Reason or details<textarea className="clinical-control" maxLength={2000} required rows={3} value={details} onChange={event => setDetails(event.target.value)} /></label>
        <button type="submit" className="btn btn-secondary" disabled={suggestion.isPending}>Send suggestion</button>
        {suggestion.isSuccess && <p role="status">Suggestion sent to pharmacy.</p>}
        {suggestion.isError && <p role="alert">Could not send suggestion. Try again.</p>}
      </form>
    </details>
  </section>;
}
