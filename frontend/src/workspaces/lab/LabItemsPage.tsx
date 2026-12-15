import { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useSearchParams } from 'react-router-dom';
import { useAuth } from '../../shared/auth/AuthProvider';
import { fetchMyStore } from '../../shared/api/stores';
import { fetchLabTests } from '../../shared/api/labTests';
import { fetchLabItemAssociations, fetchLabItems, replaceLabAssociations } from '../../shared/api/labInventory';

export function LabItemsPage() {
  const { accessToken } = useAuth();
  const qc = useQueryClient();
  const [params] = useSearchParams();
  const store = useQuery({ queryKey:['stores','mine'], queryFn:() => fetchMyStore(accessToken as string), enabled:!!accessToken });
  const items = useQuery({ queryKey:['lab-inventory','items',store.data?.id], queryFn:() => fetchLabItems(store.data?.id as string,accessToken as string), enabled:!!store.data?.id && !!accessToken });
  const tests = useQuery({ queryKey:['lab-tests'], queryFn:() => fetchLabTests(accessToken as string), enabled:!!accessToken });
  const [selectedId,setSelectedId] = useState(params.get('itemId') ?? '');
  const [testId,setTestId] = useState('');
  const [testSearch,setTestSearch] = useState('');
  const [defaultQuantity,setDefaultQuantity] = useState('');
  const [pairs,setPairs] = useState<{testId:string;defaultQuantity:number|null}[]>([]);
  const associations = useQuery({ queryKey:['lab-inventory','item-associations',selectedId],
    queryFn:() => fetchLabItemAssociations(store.data?.id as string,selectedId,accessToken as string),
    enabled:!!store.data?.id && !!selectedId && !!accessToken });
  useEffect(() => { setPairs((associations.data ?? []).map(a => ({testId:a.testId,defaultQuantity:a.defaultQuantity}))); },[associations.data]);
  const savePairs = useMutation({ mutationFn:() => replaceLabAssociations(store.data?.id as string,selectedId,pairs,accessToken as string),
    onSuccess:() => qc.invalidateQueries({queryKey:['lab-inventory','item-associations',selectedId]}) });
  return <section>
    <h3>Registered laboratory items</h3>
    <div className="lab-stock-table-wrap"><table className="lab-stock-table"><thead><tr><th>Name</th><th>Code</th><th>Category</th><th>Base unit</th><th>Actions</th></tr></thead><tbody>
      {(items.data ?? []).map(i => <tr key={i.itemId}><td>{i.name}</td><td>{i.code}</td><td>{i.category}</td><td>{i.baseUnit}</td><td><button className="btn" type="button" onClick={() => setSelectedId(i.itemId)}>Associated tests</button></td></tr>)}
    </tbody></table>{items.data?.length === 0 && <p className="lab-stock-empty">No laboratory items registered yet.</p>}</div>
    {selectedId && <section className="lab-stock-form"><h3>Associated Laboratory Tests</h3><p>Optional. Suggestions do not deduct stock.</p>
      <div className="lab-stock-form-grid"><label>Search tests<input className="clinical-control" value={testSearch} onChange={e => setTestSearch(e.target.value)} placeholder="Test name" /></label>
      <label>Select test<select className="clinical-control" value={testId} onChange={e => setTestId(e.target.value)}><option value="">Select a test</option>{(tests.data ?? []).filter(t => !pairs.some(p => p.testId === t.id) && (t.name ?? '').toLowerCase().includes(testSearch.toLowerCase())).map(t => <option key={t.id} value={t.id}>{t.name}</option>)}</select></label>
      <label>Default quantity (optional)<input className="clinical-control" type="number" step="any" min="0.000001" value={defaultQuantity} onChange={e => setDefaultQuantity(e.target.value)} /></label></div>
      <button className="btn" type="button" disabled={!testId} onClick={() => { setPairs(p => [...p,{testId,defaultQuantity:defaultQuantity ? Number(defaultQuantity) : null}]); setTestId(''); setDefaultQuantity(''); }}>Add test</button>
      <ul>{pairs.map(p => <li key={p.testId}>{tests.data?.find(t => t.id === p.testId)?.name ?? p.testId} · <label>Default quantity (optional) <input className="clinical-control" aria-label={`Default quantity for ${tests.data?.find(t => t.id === p.testId)?.name ?? p.testId}`} type="number" step="any" min="0.000001" value={p.defaultQuantity ?? ''} onChange={e => setPairs(current => current.map(x => x.testId === p.testId ? {...x,defaultQuantity:e.target.value ? Number(e.target.value) : null} : x))} /></label> <button className="btn" type="button" onClick={() => setPairs(current => current.filter(x => x.testId !== p.testId))}>Remove</button></li>)}</ul>
      <button className="btn btn-primary" type="button" disabled={savePairs.isPending} onClick={() => savePairs.mutate()}>{savePairs.isPending ? 'Saving…' : 'Save associations'}</button>
      {savePairs.isSuccess && <p role="status">Associations saved.</p>}{savePairs.isError && <p role="alert">Could not save associations.</p>}
    </section>}
  </section>;
}
