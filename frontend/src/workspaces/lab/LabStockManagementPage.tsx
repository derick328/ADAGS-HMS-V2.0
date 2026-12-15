import { useMemo, useState } from 'react';
import { NavLink, Outlet } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { PageHeader } from '../../shared/components/PageHeader';
import { FeedbackState } from '../../shared/components/FeedbackState';
import { useAuth } from '../../shared/auth/AuthProvider';
import { fetchMyStore } from '../../shared/api/stores';
import { fetchLabAlerts, fetchLabConsumption, fetchLabStock, type LabHistoryRow, type LabStockRow } from '../../shared/api/labInventory';
import { fetchMyLabStockRequests } from '../../shared/api/labStockRequests';
import { LabGeneralConsumptionForm } from './LabGeneralConsumptionForm';
import './LabStockManagementPage.css';

const tabs = [
  ['overview', 'Stock Overview'], ['receive', 'Stock In'],
  ['requests', 'Stock Requests'], ['consumption', 'Consumption History'], ['adjustments', 'Stock Adjustments'],
];

export function LabStockManagementPage() {
  return <div className="lab-stock-page">
    <PageHeader title={<>Stock Management</>} description={<>Laboratory store balances, receipts, requests and usage.</>} />
    <nav className="lab-stock-tabs" aria-label="Stock management sections">
      {tabs.map(([path, label]) => <NavLink key={path} to={path} className={({ isActive }) => `lab-stock-tab${isActive ? ' lab-stock-tab-active' : ''}`}>{label}</NavLink>)}
    </nav>
    <Outlet />
  </div>;
}

function useLabStore() {
  const { accessToken } = useAuth();
  return useQuery({ queryKey: ['stores', 'mine'], queryFn: () => fetchMyStore(accessToken as string), enabled: !!accessToken });
}

function useLabStock() {
  const { accessToken } = useAuth();
  const store = useLabStore();
  const stock = useQuery({ queryKey: ['lab-inventory', 'stock', store.data?.id],
    queryFn: () => fetchLabStock(store.data?.id as string, accessToken as string), enabled: !!store.data?.id && !!accessToken });
  return { store, stock };
}

const usable = (row: LabStockRow) => row.batchStatus === 'ACTIVE' && (!row.expiryDate || row.expiryDate > new Date().toISOString().slice(0, 10));

export function LabStockOverviewPage() {
  const { accessToken } = useAuth();
  const { store, stock } = useLabStock();
  const requests = useQuery({ queryKey: ['lab-stock-requests', 'mine'], queryFn: () => fetchMyLabStockRequests(accessToken as string), enabled: !!accessToken });
  const alerts = useQuery({queryKey:['lab-inventory','alerts',store.data?.id],queryFn:() => fetchLabAlerts(store.data?.id as string,accessToken as string),enabled:!!store.data?.id && !!accessToken});
  const history = useQuery({ queryKey: ['lab-inventory', 'history', store.data?.id], queryFn: () => fetchLabConsumption(store.data?.id as string, accessToken as string), enabled: !!store.data?.id && !!accessToken });
  const [search, setSearch] = useState('');
  const [category, setCategory] = useState('');
  const [status, setStatus] = useState('');
  const [page, setPage] = useState(0);
  const rows = stock.data ?? [];
  const byItem = useMemo(() => {
    const map = new Map<string, LabStockRow & { available: number }>();
    for (const row of rows) {
      const prior = map.get(row.itemId);
      if (prior) prior.available += usable(row) ? row.quantity : 0;
      else map.set(row.itemId, { ...row, available: usable(row) ? row.quantity : 0 });
    }
    return [...map.values()];
  }, [rows]);
  const filtered = byItem.filter(row => {
    const stockStatus = row.available <= 0 ? 'Out of stock' : row.available <= row.minimumLevel ? 'Low stock' : 'In stock';
    return (!search || `${row.itemName} ${row.itemCode}`.toLowerCase().includes(search.toLowerCase())) &&
      (!category || row.category === category) && (!status || stockStatus === status);
  });
  const categories = [...new Set(byItem.map(row => row.category))];
  const today = new Date().toISOString().slice(0, 10);
  const soon = new Date(Date.now() + 30 * 86_400_000).toISOString().slice(0, 10);
  if (store.isLoading || stock.isLoading) return <FeedbackState loading>Loading laboratory stock…</FeedbackState>;
  if (store.isError || stock.isError) return <FeedbackState>Could not load laboratory stock.</FeedbackState>;
  const metrics = [
    ['Registered items', byItem.length], ['In stock', byItem.filter(r => r.available > 0).length],
    ['Low stock', byItem.filter(r => r.available > 0 && r.available <= r.minimumLevel).length],
    ['Out of stock', byItem.filter(r => r.available <= 0).length],
    ['Expired batches', rows.filter(r => !!r.expiryDate && r.expiryDate <= today).length],
    ['Approaching expiry', rows.filter(r => !!r.expiryDate && r.expiryDate > today && r.expiryDate <= soon).length],
    ['Pending requests', (requests.data ?? []).filter(r => r.status === 'PENDING').length],
    ['Recently received batches', rows.filter(r => !!r.receivedAt && r.receivedAt.slice(0,10) >= new Date(Date.now() - 30 * 86_400_000).toISOString().slice(0,10)).length],
    ['Recently consumed', (history.data ?? []).filter(r => r.quantity != null).slice(0, 10).length],
  ];
  return <section>
    {alerts.data && (alerts.data.lowStock.length>0 || alerts.data.expiringBatches.length>0) &&
      <div className="lab-stock-card" role="status"><strong>Stock alerts</strong>
        <span>{alerts.data.lowStock.length} low stock items · {alerts.data.expiringBatches.length} batches approaching expiry</span></div>}
    <div className="lab-stock-metrics">{metrics.map(([label, value]) => <div className="lab-stock-card" key={label}><span>{label}</span><strong>{value}</strong></div>)}</div>
    <div className="lab-stock-filters">
      <input className="clinical-control" aria-label="Search stock" placeholder="Search item or code" value={search} onChange={e => { setSearch(e.target.value); setPage(0); }} />
      <select className="clinical-control" aria-label="Filter category" value={category} onChange={e => { setCategory(e.target.value); setPage(0); }}><option value="">All categories</option>{categories.map(c => <option key={c}>{c}</option>)}</select>
      <select className="clinical-control" aria-label="Filter stock status" value={status} onChange={e => { setStatus(e.target.value); setPage(0); }}><option value="">All statuses</option><option>In stock</option><option>Low stock</option><option>Out of stock</option></select>
    </div>
    <div className="lab-stock-table-wrap"><table className="lab-stock-table"><thead><tr><th>Item</th><th>Code</th><th>Category</th><th>Available</th><th>Unit</th><th>Minimum</th><th>Batch</th><th>Expiry</th><th>Status</th><th>Actions</th></tr></thead><tbody>
      {filtered.slice(page * 10, page * 10 + 10).map(row => <tr key={row.itemId}><td>{row.itemName}</td><td>{row.itemCode}</td><td>{row.category}</td><td>{row.available}</td><td>{row.unit}</td><td>{row.minimumLevel}</td><td>{rows.filter(batch => batch.itemId === row.itemId && batch.batchId).map(batch => batch.batchNumber).join(', ') || '—'}</td><td>{rows.filter(batch => batch.itemId === row.itemId && batch.expiryDate).map(batch => batch.expiryDate).join(', ') || '—'}</td><td>{row.available <= 0 ? 'Out of stock' : row.available <= row.minimumLevel ? 'Low stock' : 'In stock'}</td><td><NavLink className="btn" to={`../receive?itemId=${row.itemId}`}>View item</NavLink></td></tr>)}
    </tbody></table>{filtered.length === 0 && <p className="lab-stock-empty">No matching stock items.</p>}</div>
    <div className="lab-stock-pagination"><button className="btn" disabled={page === 0} onClick={() => setPage(page - 1)}>Previous</button><span>Page {page + 1} of {Math.max(1, Math.ceil(filtered.length / 10))}</span><button className="btn" disabled={(page + 1) * 10 >= filtered.length} onClick={() => setPage(page + 1)}>Next</button></div>
  </section>;
}

export function LabConsumptionHistoryPage() {
  const { accessToken } = useAuth();
  const store = useLabStore();
  const history = useQuery({ queryKey: ['lab-inventory', 'history', store.data?.id], queryFn: () => fetchLabConsumption(store.data?.id as string, accessToken as string), enabled: !!store.data?.id && !!accessToken });
  const [search, setSearch] = useState('');
  const [category, setCategory] = useState('');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [item, setItem] = useState('');
  const [test, setTest] = useState('');
  const [technician, setTechnician] = useState('');
  const [batch, setBatch] = useState('');
  const [page, setPage] = useState(0);
  if (store.isLoading || history.isLoading) return <FeedbackState loading>Loading consumption history…</FeedbackState>;
  if (store.isError || history.isError) return <FeedbackState>Could not load consumption history.</FeedbackState>;
  const filtered = (history.data ?? []).filter((r: LabHistoryRow) => (!category || r.category === category) &&
    (!from || r.occurredAt.slice(0,10)>=from) && (!to || r.occurredAt.slice(0,10)<=to) &&
    (!item || r.itemName?.toLowerCase().includes(item.toLowerCase())) &&
    (!test || r.testName?.toLowerCase().includes(test.toLowerCase())) &&
    (!technician || r.actorId.toLowerCase().includes(technician.toLowerCase())) &&
    (!batch || r.batchNumber?.toLowerCase().includes(batch.toLowerCase())) &&
    (!search || `${r.itemName} ${r.batchNumber} ${r.testName} ${r.labOrderId}`.toLowerCase().includes(search.toLowerCase())));
  return <section><h2>Consumption History</h2><LabGeneralConsumptionForm /><div className="lab-stock-filters">
    <input className="clinical-control" aria-label="Search consumption" placeholder="Search item, batch, test or order" value={search} onChange={e => { setSearch(e.target.value); setPage(0); }} />
    <select className="clinical-control" aria-label="Consumption category" value={category} onChange={e => { setCategory(e.target.value); setPage(0); }}><option value="">All categories</option><option value="TEST">Test</option><option value="GENERAL">General</option><option value="WASTAGE">Wastage</option><option value="NONE_USED">No items used</option></select>
    <input className="clinical-control" aria-label="From date" type="date" value={from} onChange={e => {setFrom(e.target.value);setPage(0);}} />
    <input className="clinical-control" aria-label="To date" type="date" value={to} onChange={e => {setTo(e.target.value);setPage(0);}} />
    <input className="clinical-control" aria-label="Filter item" placeholder="Item" value={item} onChange={e => {setItem(e.target.value);setPage(0);}} />
    <input className="clinical-control" aria-label="Filter test" placeholder="Test" value={test} onChange={e => {setTest(e.target.value);setPage(0);}} />
    <input className="clinical-control" aria-label="Filter technician" placeholder="Technician ID" value={technician} onChange={e => {setTechnician(e.target.value);setPage(0);}} />
    <input className="clinical-control" aria-label="Filter batch" placeholder="Batch" value={batch} onChange={e => {setBatch(e.target.value);setPage(0);}} />
  </div><div className="lab-stock-table-wrap"><table className="lab-stock-table"><thead><tr><th>Date</th><th>Item</th><th>Batch</th><th>Quantity</th><th>Category</th><th>Test</th><th>Order</th><th>Technician</th><th>Reason</th><th>Movement</th><th>Remaining</th></tr></thead><tbody>
    {filtered.slice(page * 10, page * 10 + 10).map((r, i) => <tr key={`${r.eventId}-${i}`}><td>{new Date(r.occurredAt).toLocaleString()}</td><td>{r.itemName ?? '—'}</td><td>{r.batchNumber ?? '—'}</td><td>{r.quantity == null ? '—' : `${r.quantity} ${r.unit}`}</td><td>{r.category}</td><td>{r.testName ?? '—'}</td><td>{r.labOrderId ?? '—'}</td><td>{r.actorId}</td><td>{r.reason ?? r.note ?? '—'}</td><td>{r.movementId ?? '—'}</td><td>{r.remainingQuantity ?? '—'}</td></tr>)}
  </tbody></table>{filtered.length === 0 && <p className="lab-stock-empty">No consumption records found.</p>}</div>
  <div className="lab-stock-pagination"><button className="btn" disabled={page === 0} onClick={() => setPage(page - 1)}>Previous</button><span>Page {page + 1} of {Math.max(1, Math.ceil(filtered.length / 10))}</span><button className="btn" disabled={(page + 1) * 10 >= filtered.length} onClick={() => setPage(page + 1)}>Next</button></div></section>;
}
