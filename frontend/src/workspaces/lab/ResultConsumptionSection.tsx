import { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { fetchMyStore } from '../../shared/api/stores';
import { confirmLabConsumption, fetchLabAssociations, fetchLabConsumptionAttempt, fetchLabStock, type LabStockRow } from '../../shared/api/labInventory';
import { useAuth } from '../../shared/auth/AuthProvider';

type Selected = { itemId: string; batchId: string; quantity: string; note: string };

export function ResultConsumptionSection({ labOrderId, specimenId, labTestId }:
  { labOrderId: string; specimenId: string; labTestId: string }) {
  const { accessToken } = useAuth();
  const queryClient = useQueryClient();
  const store = useQuery({ queryKey: ['stores', 'mine'], queryFn: () => fetchMyStore(accessToken as string), enabled: !!accessToken });
  const stock = useQuery({ queryKey: ['lab-inventory', 'stock', store.data?.id], queryFn: () => fetchLabStock(store.data?.id as string, accessToken as string), enabled: !!store.data?.id && !!accessToken });
  const associations = useQuery({ queryKey: ['lab-inventory', 'associations', labTestId], queryFn: () => fetchLabAssociations(store.data?.id as string, labTestId, accessToken as string), enabled: !!store.data?.id && !!labTestId && !!accessToken });
  const attempt = useQuery({queryKey:['lab-inventory','attempt',specimenId],
    queryFn:() => fetchLabConsumptionAttempt(store.data?.id as string,specimenId,accessToken as string),
    enabled:!!store.data?.id && !!accessToken});
  const draftKey = `lab-consumption-selection:${specimenId}`;
  const stored = (() => { try { return JSON.parse(sessionStorage.getItem(draftKey) ?? 'null') as Selected[] | null; } catch { return null; } })();
  const [selected, setSelected] = useState<Selected[]>(stored ?? []);
  const [initialized, setInitialized] = useState(stored !== null);
  const [addId, setAddId] = useState('');
  const [confirmed, setConfirmed] = useState(false);
  const [idempotencyKey, setIdempotencyKey] = useState(() => crypto.randomUUID());
  const rows = stock.data ?? [];
  const today = new Date().toISOString().slice(0, 10);
  const eligible = (r: LabStockRow): r is LabStockRow & {batchId:string;batchNumber:string;batchStatus:string} =>
    r.batchId != null && r.batchNumber != null && r.batchStatus === 'ACTIVE' && r.quantity > 0 && (!r.expiryDate || r.expiryDate > today);
  const eligibleRows = rows.filter(eligible);
  useEffect(() => { if (initialized && !confirmed) sessionStorage.setItem(draftKey, JSON.stringify(selected)); }, [selected, initialized, confirmed, draftKey]);
  useEffect(() => {
    if (initialized || !associations.data || !stock.data) return;
    setSelected(associations.data.flatMap(a => {
      const first = eligibleRows.filter(r => r.itemId === a.itemId).sort((x, y) => (x.expiryDate ?? '9999').localeCompare(y.expiryDate ?? '9999'))[0];
      return first ? [{ itemId: a.itemId, batchId: first.batchId, quantity: String(a.defaultQuantity ?? 1), note: '' }] : [];
    }));
    setInitialized(true);
  // Suggestions are populated once; changing selections never repopulates them.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialized, associations.data, stock.data]);

  const confirm = useMutation({
    mutationFn: (category: 'TEST' | 'NONE_USED') => confirmLabConsumption({
      idempotencyKey, storeId: store.data?.id as string, labOrderId, specimenId, category,
      lines: category === 'TEST' ? selected.map(r => ({ itemId: r.itemId, batchId: r.batchId, quantity: Number(r.quantity), note: r.note || undefined })) : [],
    }, accessToken as string),
    onSuccess: () => { setConfirmed(true); sessionStorage.removeItem(draftKey); queryClient.invalidateQueries({ queryKey: ['lab-inventory'] }); },
  });
  const change = (index: number, value: Partial<Selected>) => {
    setSelected(current => current.map((row, i) => i === index ? { ...row, ...value } : row));
    setIdempotencyKey(crypto.randomUUID());
  };
  const add = () => {
    const row = eligibleRows.find(r => r.itemId === addId);
    if (!row || selected.some(s => s.itemId === row.itemId)) return;
    setSelected(current => [...current, { itemId: row.itemId, batchId: row.batchId, quantity: '1', note: '' }]);
    setAddId('');
    setIdempotencyKey(crypto.randomUUID());
  };
  return <section className="result-consumption-section" aria-label="Items and Reagents Used">
    <h2>Items and Reagents Used (Optional)</h2>
    <p>Suggestions do not deduct stock. You can submit this result without recording consumption.</p>
    {confirmed || attempt.data ? <p role="status">{attempt.data?.category === 'NONE_USED' ? 'No inventory items used was recorded.' : 'Consumption recorded. Stock balances have been updated.'}</p> : <>
      {stock.isError || associations.isError ? <p role="alert">Stock suggestions are unavailable. Result submission is still available.</p> : null}
      {selected.length > 0 && <div className="lab-stock-table-wrap"><table className="lab-stock-table"><thead><tr><th>Item</th><th>Available</th><th>Batch</th><th>Expiry</th><th>Quantity used</th><th>Remaining</th><th>Notes</th><th>Action</th></tr></thead><tbody>
        {selected.map((r, index) => {
          const candidates = eligibleRows.filter(stockRow => stockRow.itemId === r.itemId);
          const batch = candidates.find(stockRow => stockRow.batchId === r.batchId);
          return <tr key={r.itemId}><td>{batch?.itemName ?? 'Unavailable item'}</td><td>{batch?.quantity ?? 0} {batch?.unit}</td>
            <td><select className="clinical-control" aria-label={`Batch for ${batch?.itemName ?? 'item'}`} value={r.batchId} onChange={e => change(index, { batchId: e.target.value })}>{candidates.map(c => <option key={c.batchId} value={c.batchId}>{c.batchNumber}</option>)}</select></td>
            <td>{batch?.expiryDate ?? '—'}</td><td><input className="clinical-control" aria-label={`Quantity used for ${batch?.itemName ?? 'item'}`} type="number" min="0.000001" step="any" value={r.quantity} onChange={e => change(index, { quantity: e.target.value })} /></td>
            <td>{batch ? batch.quantity - Number(r.quantity || 0) : '—'}</td><td><input className="clinical-control" aria-label={`Notes for ${batch?.itemName ?? 'item'}`} value={r.note} onChange={e => change(index, { note: e.target.value })} /></td>
            <td><button className="btn" type="button" onClick={() => { setSelected(current => current.filter((_, i) => i !== index)); setIdempotencyKey(crypto.randomUUID()); }}>Remove</button></td></tr>;
        })}
      </tbody></table></div>}
      <div className="result-consumption-actions">
        <select className="clinical-control" aria-label="Add laboratory item" value={addId} onChange={e => setAddId(e.target.value)}><option value="">Select another item</option>{eligibleRows.filter(r => !selected.some(s => s.itemId === r.itemId)).map(r => <option value={r.itemId} key={r.batchId}>{r.itemName} · {r.batchNumber}</option>)}</select>
        <button className="btn" type="button" disabled={!addId} onClick={add}>Add Item</button>
        <button className="btn btn-primary" type="button" disabled={confirm.isPending || !store.data || selected.length === 0 || selected.some(r => !Number.isFinite(Number(r.quantity)) || Number(r.quantity) <= 0)} onClick={() => confirm.mutate('TEST')}>{confirm.isPending ? 'Confirming…' : 'Confirm Consumption'}</button>
        <button className="btn" type="button" disabled={confirm.isPending || !store.data} onClick={() => confirm.mutate('NONE_USED')}>Record No Items Used</button>
      </div>
      {confirm.isError && <p role="alert">Could not confirm consumption. Check quantities, batches and permissions.</p>}
    </>}
  </section>;
}
