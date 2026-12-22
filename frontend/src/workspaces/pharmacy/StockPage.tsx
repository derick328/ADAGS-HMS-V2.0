import { Tabs } from '../../shared/components/Tabs';
import { FeedbackState } from '../../shared/components/FeedbackState';
import { EmptyState } from '../../shared/components/EmptyState';
import { PackageOpen } from 'lucide-react';
import { PageHeader } from '../../shared/components/PageHeader';
import { SearchField } from '../../shared/components/SearchField';
import { DropdownSelect } from '../../shared/components/DropdownSelect';
import { QueryState } from '../../shared/components/WorkspacePage';
import { TableRegion } from '../../shared/components/TableRegion';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Fragment, useState } from 'react';
import { fetchCurrentStock, fetchStockValuation, fetchUnpricedStock, type CurrentStockResponse } from '../../shared/api/stockReports';
import { fetchStockAlerts, fetchStockMinimum, setStockMinimum } from '../../shared/api/stockAlerts';
import { searchItems, type ItemSearchResultResponse } from '../../shared/api/items';
import { Combobox } from '../../shared/components/Combobox';
import { fetchStockReceipts } from '../../shared/api/stockReceipts';
import { fetchStockMovements } from '../../shared/api/stockMovements';
import { fetchAuthorizedStockStores } from '../../shared/api/stores';
import { useAuth } from '../../shared/auth/AuthProvider';
import { usePermission } from '../../shared/auth/usePermission';
import { formatDate } from '../../shared/format/date';
import { formatMoney } from '../../shared/format/money';
import { formatDateTime } from '../../shared/format/date';
import { StockInPage } from './StockInPage';
import { StockDetailsEditor } from './StockDetailsEditor';
import { StockAdjustmentsPage } from './StockAdjustmentsPage';
import { stockPackageTotals, stockTotalDisplay } from './stockDisplay';
import { decimalQuantity } from '../../shared/quantity';
import { ApiError } from '../../shared/api/client';
import { requestStockAdjustment } from '../../shared/api/stockAdjustments';

type Tab = 'current' | 'unpriced' | 'stockIn' | 'movements' | 'low' | 'expiring' | 'expired' | 'history' | 'adjustments' | 'valuation';

const TABS: { key: Tab; label: string }[] = [
  { key: 'current', label: 'Current stock' },
  { key: 'unpriced', label: 'Unpriced stock' },
  { key: 'stockIn', label: 'Stock in' },
  { key: 'movements', label: 'Movements' },
  { key: 'low', label: 'Low stock' },
  { key: 'expiring', label: 'Expiring (90d)' },
  { key: 'expired', label: 'Expired medicines' },
  { key: 'history', label: 'Receiving history' },
  { key: 'adjustments', label: 'Adjustments' },
  { key: 'valuation', label: 'Valuation' },
];

// 12-pharmacist.md §7: current stock / low-stock alerts / batches expiring
// within 90 days / stock valuation, plus the restock form (§7.2).
export function StockPage() {
  const [tab, setTab] = useState<Tab>('current');
  const [visited, setVisited] = useState<Partial<Record<Tab, boolean>>>({ current: true });
  const canRestock = usePermission('STOCK_RESTOCK');
  const selectTab = (next: Tab) => {
    setVisited((current) => current[next] ? current : { ...current, [next]: true });
    setTab(next);
  };

  return (
    <div className="stock-workspace">
      <PageHeader title={<>Stock</>} description={<>Review available batches, expiry dates, and incoming stock.</>} />

      <label className="stock-mobile-view">Stock view
        <select className="clinical-control" value={tab} onChange={(event) => selectTab(event.target.value as Tab)}>
          {TABS.map(({ key, label }) => <option key={key} value={key} disabled={key === 'stockIn' && !canRestock}>{label}</option>)}
        </select>
      </label>

      <Tabs aria-label="Stock views" variant="underline" value={tab} onChange={(value) => selectTab(value as Tab)}
        items={TABS.map(({ key, label }) => ({ id: key, label, disabled: key === 'stockIn' && !canRestock, content: visited[key] ? {
          current: <CurrentStockView onStockIn={() => selectTab('stockIn')} canRestock={canRestock} />,
          unpriced: <UnpricedStockView />,
          stockIn: canRestock ? <StockInPage /> : <FeedbackState>Stock receiving is unavailable for this account.</FeedbackState>, movements: <MovementsView />,
          low: <LowStockView canRestock={canRestock} />, expiring: <ExpiringView />, expired: <ExpiredView />, history: <ReceivingHistoryView />,
          adjustments: <StockAdjustmentsPage />,
          valuation: <ValuationView />,
        }[key] : null }))} />

    </div>
  );
}

function UnpricedStockView() {
  const { accessToken } = useAuth();
  const [search, setSearch] = useState('');
  const { data, isLoading, isError, refetch } = useQuery({
    queryKey: ['stock-reports', 'unpriced-stock'],
    queryFn: () => fetchUnpricedStock(accessToken as string), enabled: !!accessToken,
  });
  const rows = (data ?? []).filter((row) => `${row.itemName} ${row.itemCode}`.toLowerCase().includes(search.toLowerCase()));
  return <>
    <p>Items in available stock without a current CASH selling price. Ask the admin to assign a price before billing.</p>
    <div className="stock-toolbar"><label>Search item <SearchField value={search} onChange={(event) => setSearch(event.target.value)}
      onClear={() => setSearch('')} placeholder="Name or code" /></label></div>
    <TableShell isLoading={isLoading} isError={isError} onRetry={() => void refetch()}
      isEmpty={rows.length === 0} emptyMessage="No unpriced items in available stock.">
      <thead><tr><th>Item</th><th>Strength</th><th>Form</th><th>Available quantity</th></tr></thead>
      <tbody>{rows.map((row) => <tr key={row.itemCode}>
        <td>{row.itemName} <span style={{ color: 'var(--text-muted)' }}>· {row.itemCode}</span></td>
        <td>{row.strength ?? '—'}</td><td>{row.form ?? '—'}</td>
        <td className="tabular">{row.availableQuantity} {row.baseUnit}</td>
      </tr>)}</tbody>
    </TableShell>
  </>;
}

function MovementsView() {
  const { accessToken } = useAuth();
  const [selectedStoreId, setSelectedStoreId] = useState('');
  const { data: stores } = useQuery({ queryKey: ['stores', 'authorized-stock'],
    queryFn: () => fetchAuthorizedStockStores(accessToken as string), enabled: accessToken != null });
  const storeId = selectedStoreId || stores?.[0]?.id || '';
  const { data, isLoading, isError, refetch } = useQuery({ queryKey: ['stock-movements', storeId],
    queryFn: () => fetchStockMovements(storeId, accessToken as string),
    enabled: accessToken != null && !!storeId });
  const rows = data ?? [];
  return <><StorePicker stores={stores ?? []} value={storeId} onChange={setSelectedStoreId} />
  <TableShell isLoading={isLoading} isError={isError} onRetry={() => void refetch()} isEmpty={rows.length === 0} emptyMessage="No movements recorded.">
    <thead><tr><th>Date</th><th>Medicine</th><th>Batch</th><th>Movement</th><th>Base units</th></tr></thead>
    <tbody>{rows.map((row) => <tr key={row.id}><td>{formatDateTime(row.occurredAt)}</td>
      <td>{row.itemName} · {row.itemCode}</td><td>{row.batchNumber}</td><td>{row.movementType}</td>
      <td className="tabular">{row.quantityDelta > 0 ? '+' : ''}{row.quantityDelta}</td></tr>)}</tbody>
  </TableShell></>;
}

function ReceivingHistoryView() {
  const { accessToken } = useAuth();
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [selectedStoreId, setSelectedStoreId] = useState('');
  const { data: stores } = useQuery({ queryKey: ['stores', 'authorized-stock'],
    queryFn: () => fetchAuthorizedStockStores(accessToken as string), enabled: accessToken != null });
  const storeId = selectedStoreId || stores?.[0]?.id || '';
  const { data, isLoading, isError, refetch } = useQuery({ queryKey: ['stock-receipts', storeId],
    queryFn: () => fetchStockReceipts(storeId, accessToken as string),
    enabled: accessToken != null && !!storeId });
  const rows = data ?? [];
  const selected = rows.find((row) => row.id === selectedId);
  return <>
    <StorePicker stores={stores ?? []} value={storeId} onChange={(id) => { setSelectedStoreId(id); setSelectedId(null); }} />
    <TableShell isLoading={isLoading} isError={isError} onRetry={() => void refetch()} isEmpty={rows.length === 0} emptyMessage="No confirmed deliveries.">
      <thead><tr><th>Receipt</th><th>Supplier</th><th>Invoice</th><th>Delivery note</th><th>Delivery date</th><th>Confirmed</th><th>Received by</th><th>Lines</th><th>Value</th><th>Status</th></tr></thead>
      <tbody>{rows.map((row) => <tr key={row.id}>
        <td><button type="button" className="btn btn-ghost" onClick={() => setSelectedId(row.id)}>{row.receiptNumber}</button></td>
        <td>{row.supplierName}</td><td>{row.invoiceNumber}</td><td>{row.deliveryNoteNumber}</td>
        <td>{formatDate(row.deliveryDate)}</td><td>{formatDateTime(row.confirmedAt)}</td><td>{row.receivedByName ?? row.receivedBy}</td>
        <td className="tabular">{row.lines.length}</td><td className="money">{row.totalReceivedCostMinor == null ? 'Unknown' : formatMoney(row.totalReceivedCostMinor, row.currencyCode)}</td>
        <td><span className="badge badge-success">Confirmed</span></td></tr>)}</tbody>
    </TableShell>
    {selected && <section className="stock-in-card" aria-label="Receipt detail">
      <div className="stock-in-section-heading"><h3>{selected.receiptNumber}</h3>
        <button type="button" className="btn btn-secondary" onClick={() => window.print()}>Print receipt</button></div>
      <p>{selected.supplierName} · Invoice {selected.invoiceNumber} ({formatDate(selected.invoiceDate)})
        {' '}· Delivery note {selected.deliveryNoteNumber} · Delivered {formatDate(selected.deliveryDate)}
        {' '}· Received by {selected.receivedByName ?? selected.receivedBy}</p>
      {selected.notes && <p>Notes: {selected.notes}</p>}
      <TableRegion label="Receipt lines"><table className="table"><thead><tr><th>Medicine</th><th>Batch</th><th>Purchased unit</th><th>Cost per purchase unit</th><th>Ordered</th><th>Received</th><th>Accepted base</th><th>Rejected base</th><th>Missing</th><th>Reason</th><th>Accepted value</th></tr></thead>
        <tbody>{selected.lines.map((line) => <tr key={line.id}>
          <td>{line.itemName}</td><td>{line.batchNumber} · exp {formatDate(line.expiryDate)}</td>
          <td>{line.purchaseUnit} = {line.factor} {line.baseUnit}{line.blistersPerPack != null && line.unitsPerBlister != null && <div>{line.blistersPerPack} blisters × {line.unitsPerBlister} {line.baseUnit} per blister</div>}</td><td>{line.unitPurchaseCostMinor == null ? 'Unknown' : formatMoney(line.unitPurchaseCostMinor, selected.currencyCode)}</td><td>{line.orderedQuantity ?? '—'}</td><td>{line.receivedQuantity}</td>
          <td>{line.acceptedBaseQuantity} {line.baseUnit}</td><td>{line.rejectedBaseQuantity} {line.baseUnit}</td><td>{line.missingQuantity}</td>
          <td>{line.discrepancyReason ?? '—'}</td>
          <td>{line.acceptedCostMinor == null ? 'Unknown' : formatMoney(line.acceptedCostMinor, selected.currencyCode)}</td>
        </tr>)}</tbody></table></TableRegion>
      <p>Accepted inventory value: {selected.totalAcceptedCostMinor == null ? 'Unknown' : formatMoney(selected.totalAcceptedCostMinor, selected.currencyCode)}</p>
    </section>}
  </>;
}

function StorePicker({ stores, value, onChange }: { stores: { id?: string; name?: string }[];
  value: string; onChange: (id: string) => void }) {
  return <label className="stock-store-picker">
    Store <select className="clinical-control" value={value} onChange={(e) => onChange(e.target.value)}>
      {stores.map((store) => <option key={store.id} value={store.id}>{store.name}</option>)}
    </select>
  </label>;
}

function CurrentStockView({ onStockIn, canRestock }: { onStockIn: () => void; canRestock: boolean }) {
  const { accessToken } = useAuth();
  const canRequest = usePermission('STOCK_ADJUST_REQUEST');
  const queryClient = useQueryClient();
  const [editing, setEditing] = useState<CurrentStockResponse | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [newTotal, setNewTotal] = useState('');
  const [reason, setReason] = useState('');
  const [requestError, setRequestError] = useState('');
  const [requestKey, setRequestKey] = useState(crypto.randomUUID());
  const [search, setSearch] = useState('');
  const [storeFilter, setStoreFilter] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [page, setPage] = useState(0);
  const [packagePage, setPackagePage] = useState(0);
  const [expandedBatch, setExpandedBatch] = useState<string | null>(null);
  const pageSize = 15;
  const { data, isLoading, isError, refetch } = useQuery({
    queryKey: ['stock-reports', 'current-stock'],
    queryFn: () => fetchCurrentStock(accessToken as string),
    enabled: accessToken != null,
  });
  const searchTerm = search.trim().toLocaleLowerCase();
  const rows = (data ?? []).filter((row) =>
    (!storeFilter || row.storeId === storeFilter) &&
    (!statusFilter || row.stockStatus === statusFilter) &&
    (!searchTerm || `${row.itemName} ${row.itemCode}`.toLocaleLowerCase().includes(searchTerm)));
  const batchGroups = new Map<string, CurrentStockResponse[]>();
  rows.forEach((row) => {
    const key = JSON.stringify([row.itemId, row.storeId, row.batchNumber, row.expiryDate, row.stockStatus]);
    batchGroups.set(key, [...(batchGroups.get(key) ?? []), row]);
  });
  const groupedRows = [...batchGroups.entries()];
  const pageCount = Math.max(1, Math.ceil(groupedRows.length / pageSize));
  const currentPage = Math.min(page, pageCount - 1);
  const pageRows = groupedRows.slice(currentPage * pageSize, (currentPage + 1) * pageSize);
  const packageTotals = stockPackageTotals(rows);
  const packagePageCount = Math.max(1, Math.ceil(packageTotals.length / pageSize));
  const currentPackagePage = Math.min(packagePage, packagePageCount - 1);
  const visiblePackageTotals = packageTotals.slice(currentPackagePage * pageSize, (currentPackagePage + 1) * pageSize);
  const totalsByItem = new Map<string, CurrentStockResponse[]>();
  (data ?? []).filter((row) => !storeFilter || row.storeId === storeFilter).forEach((row) => {
    if (row.itemId) {
      const itemRows = totalsByItem.get(row.itemId) ?? [];
      itemRows.push(row);
      totalsByItem.set(row.itemId, itemRows);
    }
  });
  const editingRows = editing ? (totalsByItem.get(editing.itemId ?? '') ?? [])
    .filter((row) => row.storeId === editing.storeId) : [];
  const currentTotal = editingRows.reduce((sum, row) =>
    decimalQuantity(sum + (row.quantity ?? 0)) ?? sum + (row.quantity ?? 0), 0);
  const requestedTotal = Number(newTotal);
  const delta = decimalQuantity(deleting ? -(editing?.quantity ?? 0) : requestedTotal - currentTotal);
  const submitCount = useMutation({ mutationFn: () => requestStockAdjustment({
    batchId: editing!.batchId!, type: deleting ? 'DELETE_BATCH' : 'PHYSICAL_COUNT', quantityDelta: delta!,
    reason: reason.trim(), idempotencyKey: requestKey, expectedQuantity: editing!.quantity!,
    expectedStoreTotal: currentTotal, storeId: editing!.storeId!,
  }, accessToken as string), onSuccess: () => {
    setEditing(null); setDeleting(false); setNewTotal(''); setReason(''); setRequestError('');
    setRequestKey(crypto.randomUUID());
    void queryClient.invalidateQueries({ queryKey: ['stock-adjustments'] });
    void queryClient.invalidateQueries({ queryKey: ['stock-reports'] });
  } });
  const openCount = (row: CurrentStockResponse, deleteBatch = false) => {
    setEditing(row); setDeleting(deleteBatch); setNewTotal(String((totalsByItem.get(row.itemId ?? '') ?? [])
      .filter((itemRow) => itemRow.storeId === row.storeId)
      .reduce((sum, itemRow) => decimalQuantity(sum + (itemRow.quantity ?? 0)) ??
        sum + (itemRow.quantity ?? 0), 0)));
    setReason(''); setRequestError(''); setRequestKey(crypto.randomUUID());
  };

  return (
    <>
    <div className="stock-toolbar">
      <label>Search medicine <SearchField value={search} onChange={(e) => { setSearch(e.target.value); setPage(0); setPackagePage(0); }} onClear={() => { setSearch(''); setPage(0); setPackagePage(0); }} placeholder="Name or code" /></label>
      <DropdownSelect label="Store" value={storeFilter} onChange={(value) => { setStoreFilter(value); setPage(0); setPackagePage(0); }} options={[{ value: '', label: 'All authorized stores' }, ...[...new Map((data ?? []).filter((row) => row.storeId).map((row) => [row.storeId, row.storeName])).entries()].map(([id, name]) => ({ value: id ?? '', label: name ?? id ?? 'Store' }))]} />
      <DropdownSelect label="Status" value={statusFilter} onChange={(value) => { setStatusFilter(value); setPage(0); setPackagePage(0); }} options={[{ value: '', label: 'All statuses' }, ...[...new Set((data ?? []).map((row) => row.stockStatus).filter((status): status is string => Boolean(status)))].map((status) => ({ value: status, label: status }))]} />
    </div>
    {editing && !deleting && editing.batchId && <StockDetailsEditor key={editing.batchId} batchId={editing.batchId} />}
    {editing && <section className="stock-in-card" aria-label={deleting ? 'Request stock deletion' : 'Edit stock'}>
      <h3>{deleting ? 'Request stock deletion' : 'Edit stock'}</h3>
      <p>{editing.itemName} · {editing.storeName}. Current total: {stockTotalDisplay(editingRows)}.
        {' '}{deleting ? 'The selected batch will be removed from current stock after approval.' : 'This correction will be assigned to'} batch {editing.batchNumber} ({editing.quantity} {editing.baseUnit}).</p>
      <div className="stock-in-grid">
        {!deleting && <label>New total ({editing.baseUnit})
          <input className="clinical-control" type="number" min="0" step="any" value={newTotal}
            onChange={(event) => setNewTotal(event.target.value)} /></label>}
        <label>Reason for change
          <textarea className="clinical-control" value={reason} onChange={(event) => setReason(event.target.value)} /></label>
      </div>
      <p>The current stock stays the same until an admin approves this request.</p>
      {(requestError || submitCount.error) && <p role="alert" className="field-error">{requestError ||
        (submitCount.error instanceof ApiError ? submitCount.error.message : 'Could not submit the request.')}</p>}
      <div className="stock-in-actions">
        <button type="button" className="btn btn-primary" disabled={submitCount.isPending} onClick={() => {
          if ((!deleting && (!newTotal.trim() || decimalQuantity(requestedTotal) == null || requestedTotal < 0)) || !reason.trim() ||
              delta == null || delta === 0 || (editing.quantity ?? 0) + delta < 0) {
            setRequestError('Enter a valid change and reason. The selected batch must hold enough stock for a decrease.'); return;
          }
          setRequestError(''); submitCount.mutate();
        }}>Submit for admin approval</button>
        <button type="button" className="btn btn-secondary" onClick={() => setEditing(null)}>Cancel</button>
      </div>
    </section>}
    <section className="stock-in-card" aria-label="Item package totals">
      <h3>Item package totals</h3>
      <p>Packages on hand across matching batches. Different pack sizes and stores are listed separately; loose units are shown alongside whole packages.</p>
      {isLoading ? <FeedbackState loading>Loading package totals…</FeedbackState> :
        isError ? <FeedbackState>Could not load package totals.</FeedbackState> :
        packageTotals.length > 0 ? <TableRegion label="Item package totals"><table className="table">
        <thead><tr><th>Item</th><th>Store</th><th>Package</th><th>Whole packages</th><th>Loose units</th><th>Total base units</th></tr></thead>
        <tbody>{visiblePackageTotals.map((total) => <tr key={`${total.itemId}-${total.storeId}-${total.purchaseUnit ?? ''}-${total.packageFactor ?? ''}`}>
          <td>{total.itemName} <span style={{ color: 'var(--text-muted)' }}>· {total.itemCode}</span></td>
          <td>{total.storeName}</td>
          <td>{total.purchaseUnit ? `${total.purchaseUnit} = ${total.packageFactor} ${total.baseUnit}` : 'No package conversion recorded'}</td>
          <td className="tabular">{total.wholePackages ?? '—'}</td>
          <td className="tabular">{total.looseBase} {total.baseUnit}</td>
          <td className="tabular">{total.totalBase} {total.baseUnit}</td>
        </tr>)}</tbody>
      </table></TableRegion> : <p>No stock packages match these filters.</p>}
      {packageTotals.length > pageSize && <nav className="stock-in-actions" aria-label="Item package total pages">
        <button type="button" className="btn btn-secondary" disabled={currentPackagePage === 0} onClick={() => setPackagePage(currentPackagePage - 1)}>Previous</button>
        <span>Page {currentPackagePage + 1} of {packagePageCount}</span>
        <button type="button" className="btn btn-secondary" disabled={currentPackagePage + 1 >= packagePageCount} onClick={() => setPackagePage(currentPackagePage + 1)}>Next</button>
      </nav>}
    </section>
    <TableShell isLoading={isLoading} isError={isError} onRetry={() => void refetch()} isEmpty={groupedRows.length === 0} emptyMessage={search || storeFilter || statusFilter ? 'No stock matches these filters.' : 'No stock on hand.'} action={canRestock && !search && !storeFilter && !statusFilter ? <button type="button" className="btn btn-primary" onClick={onStockIn}>Stock in</button> : undefined}>
      <thead>
        <tr>
          <th>Item</th>
          <th>Total in stock</th>
          <th>Strength</th>
          <th>Batch</th>
          <th>Expiry</th>
          <th>Store</th>
          <th>Physical quantity</th>
          <th>Available</th>
          <th>Status</th>
          {canRequest && <th>Change</th>}
        </tr>
      </thead>
      <tbody>
        {pageRows.map(([groupKey, entries]) => {
          const r = entries[0];
          const physical = entries.reduce((sum, entry) => sum + (entry.quantity ?? 0), 0);
          const available = entries.reduce((sum, entry) => sum + (entry.availableQuantity ?? (entry.stockStatus === 'ACTIVE' ? entry.quantity ?? 0 : 0)), 0);
          return <Fragment key={groupKey}><tr>
            <td>{r.itemName} <span style={{ color: 'var(--text-muted)' }}>· {r.itemCode}</span></td>
            <td className="tabular">{stockTotalDisplay(totalsByItem.get(r.itemId ?? '') ?? [])}</td>
            <td>{r.strength ?? '—'}</td>
            <td style={{ fontFamily: 'var(--font-mono)' }}>{r.batchNumber}
              {entries.length > 1 && <button type="button" className="btn btn-ghost" style={{ display: 'block' }}
                aria-expanded={expandedBatch === groupKey} onClick={() => setExpandedBatch(expandedBatch === groupKey ? null : groupKey)}>
                {expandedBatch === groupKey ? 'Hide entries' : `Show ${entries.length} entries`}</button>}</td>
            <td className="tabular">{formatDate(r.expiryDate)}</td>
            <td>{r.storeName}</td>
            <td className="tabular">{physical} {r.baseUnit}</td>
            <td className="tabular">{available} {r.baseUnit}</td>
            <td><span className={r.stockStatus === 'ACTIVE' ? 'badge badge-success' : r.stockStatus === 'EXPIRED' ? 'badge badge-critical' : 'badge badge-warning'}>
              {r.stockStatus === 'ACTIVE' ? 'Available' : r.stockStatus}</span></td>
            {canRequest && <td>{entries.length === 1 && <><button type="button" className="btn btn-secondary" onClick={() => openCount(r)}
              aria-label={`Edit stock for ${r.itemName}, batch ${r.batchNumber}`}>Edit</button>{' '}
              <button type="button" className="btn btn-danger" onClick={() => openCount(r, true)}
                aria-label={`Delete stock for ${r.itemName}, batch ${r.batchNumber}`}>Delete</button></>}</td>}
          </tr>
          {entries.length > 1 && expandedBatch === groupKey && <tr><td colSpan={canRequest ? 10 : 9}>
            {entries.map((entry, index) => <div key={entry.batchId ?? index}>
              Entry {index + 1} · {entry.quantity} {entry.baseUnit} · ID {entry.batchId?.slice(0, 8)}
              {canRequest && <> <button type="button" className="btn btn-secondary" onClick={() => openCount(entry)}>Edit</button>{' '}
                <button type="button" className="btn btn-danger" onClick={() => openCount(entry, true)}>Delete</button></>}
            </div>)}
          </td></tr>}</Fragment>;
        })}
      </tbody>
    </TableShell>
    {groupedRows.length > pageSize && <nav className="stock-in-actions" aria-label="Current stock pages">
      <button type="button" className="btn btn-secondary" disabled={currentPage === 0} onClick={() => setPage(currentPage - 1)}>Previous</button>
      <span>Showing {currentPage * pageSize + 1}–{Math.min(groupedRows.length, (currentPage + 1) * pageSize)} of {groupedRows.length} · Page {currentPage + 1} of {pageCount}</span>
      <button type="button" className="btn btn-secondary" disabled={currentPage + 1 >= pageCount} onClick={() => setPage(currentPage + 1)}>Next</button>
    </nav>}
    </>
  );
}

function LowStockView({ canRestock }: { canRestock: boolean }) {
  const { accessToken } = useAuth();
  const { data, isLoading, isError, refetch } = useQuery({
    queryKey: ['stock-alerts'],
    queryFn: () => fetchStockAlerts(accessToken as string),
    enabled: accessToken != null,
  });
  const rows = data?.lowStock ?? [];

  return (
    <>
    {canRestock && <StockMinimumEditor />}
    <TableShell isLoading={isLoading} isError={isError} onRetry={() => void refetch()} isEmpty={rows.length === 0} emptyMessage="No medicines are below their low-stock thresholds.">
      <thead>
        <tr>
          <th>Item</th>
          <th>On hand</th>
          <th>Store</th>
          <th>30% threshold</th>
          <th>Minimum</th>
          <th>Reason</th>
        </tr>
      </thead>
      <tbody>
        {rows.map((r) => (
          <tr key={`${r.itemId}-${r.storeId}`} className="row-warning">
            <td>{r.itemName} <span style={{ color: 'var(--text-muted)' }}>· {r.itemCode}</span></td>
            <td className="tabular">{r.availableQuantity} {r.baseUnit}</td>
            <td>{r.storeName}</td>
            <td className="tabular">{r.referenceQuantity == null ? '—' : r.referenceQuantity * 0.3}</td>
            <td className="tabular">{r.effectiveMinimum}</td>
            <td>{[r.thirtyPercentLow && '30% of stock reference', r.belowMinimum && 'Below minimum'].filter(Boolean).join(' · ')}</td>
          </tr>
        ))}
      </tbody>
    </TableShell>
    </>
  );
}

function StockMinimumEditor() {
  const { accessToken } = useAuth();
  const queryClient = useQueryClient();
  const [item, setItem] = useState<ItemSearchResultResponse | null>(null);
  const [storeId, setStoreId] = useState('');
  const [minimum, setMinimum] = useState('');
  const stores = useQuery({ queryKey: ['stores', 'authorized-stock'],
    queryFn: () => fetchAuthorizedStockStores(accessToken as string), enabled: accessToken != null });
  const pharmacyStores = (stores.data ?? []).filter((store) => store.type === 'MAIN_PHARMACY' && store.id);
  const selectedStoreId = storeId || pharmacyStores[0]?.id || '';
  const current = useQuery({ queryKey: ['stock-alert-minimum', item?.id, selectedStoreId],
    queryFn: () => fetchStockMinimum(item?.id as string, selectedStoreId, accessToken as string),
    enabled: !!item?.id && !!selectedStoreId && accessToken != null });
  const parsed = Number(minimum);
  const valid = /^\d+(?:\.\d{1,6})?$/.test(minimum) && Number.isFinite(parsed) && parsed < 1e14;
  const save = useMutation({
    mutationFn: () => setStockMinimum(item?.id as string, selectedStoreId, parsed, accessToken as string),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['stock-alerts'] });
      queryClient.invalidateQueries({ queryKey: ['stock-alert-minimum', item?.id, selectedStoreId] });
    },
  });

  return <section className="stock-in-card" aria-label="Set low-stock minimum">
    <h3>Set low-stock minimum</h3>
    <div className="stock-in-grid">
      <div><Combobox<ItemSearchResultResponse> label="Medicine" placeholder="Search medicine"
        search={(query) => searchItems(query, accessToken as string)} getKey={(option) => option.id as string}
        renderOption={(option) => option.name} isOptionDisabled={(option) => option.selectable === false}
        onSelect={(selected) => { setItem(selected); setMinimum(''); }} />
        {item && <p className="stock-in-selected">Selected: {item.name} · base unit {item.unit}</p>}
      </div>
      <label>Pharmacy store <select className="clinical-control" value={selectedStoreId}
        onChange={(event) => { setStoreId(event.target.value); setMinimum(''); }}>
        {pharmacyStores.map((store) => <option key={store.id} value={store.id}>{store.name}</option>)}
      </select></label>
      <label>Minimum quantity (base units) <input className="clinical-control" inputMode="decimal"
        value={minimum} onChange={(event) => setMinimum(event.target.value)} placeholder="e.g. 300" /></label>
    </div>
    {item && current.data && <p>Current minimum: {current.data.effectiveMinimum} {item.unit}
      {current.data.minimumQuantity == null ? ' (catalogue default)' : ''}.</p>}
    {current.isError && <p role="alert">Could not load the current minimum.</p>}
    {save.isError && <p role="alert">Could not save the minimum.</p>}
    {save.isSuccess && <p role="status">Minimum saved for this medicine and store.</p>}
    <button type="button" className="btn btn-secondary" disabled={!item || !selectedStoreId || !valid || save.isPending}
      onClick={() => save.mutate()}>{save.isPending ? 'Saving…' : 'Save minimum'}</button>
  </section>;
}

function ExpiringView() {
  const { accessToken } = useAuth();
  const { data, isLoading, isError, refetch } = useQuery({
    queryKey: ['stock-alerts'],
    queryFn: () => fetchStockAlerts(accessToken as string),
    enabled: accessToken != null,
  });
  const rows = data?.expiringBatches ?? [];

  return (
    <TableShell isLoading={isLoading} isError={isError} onRetry={() => void refetch()} isEmpty={rows.length === 0} emptyMessage="Nothing expiring within 90 days.">
      <thead>
        <tr>
          <th>Item</th>
          <th>Batch</th>
          <th>Expiry</th>
          <th>Store</th>
          <th>Quantity</th>
        </tr>
      </thead>
      <tbody>
        {rows.map((r) => (
          <tr key={`${r.batchId}-${r.storeId}`} className="row-warning">
            <td>{r.itemName} <span style={{ color: 'var(--text-muted)' }}>· {r.itemCode}</span></td>
            <td style={{ fontFamily: 'var(--font-mono)' }}>{r.batchNumber}</td>
            <td className="tabular">{formatDate(r.expiryDate)}</td>
            <td>{r.storeName}</td>
            <td className="tabular">{r.availableQuantity} {r.baseUnit}</td>
          </tr>
        ))}
      </tbody>
    </TableShell>
  );
}

function ExpiredView() {
  const { accessToken } = useAuth();
  const [search, setSearch] = useState('');
  const [storeFilter, setStoreFilter] = useState('');
  const { data, isLoading, isError, refetch } = useQuery({
    queryKey: ['stock-reports', 'current-stock'],
    queryFn: () => fetchCurrentStock(accessToken as string),
    enabled: accessToken != null,
  });
  const expired = (data ?? []).filter((row) => row.stockStatus === 'EXPIRED');
  const rows = expired.filter((row) =>
    (!storeFilter || row.storeId === storeFilter) &&
    (!search || `${row.itemName} ${row.itemCode} ${row.batchNumber}`.toLowerCase().includes(search.toLowerCase())));

  return <>
    <div className="stock-toolbar">
      <label>Search medicine <SearchField value={search} onChange={(e) => setSearch(e.target.value)} onClear={() => setSearch('')} placeholder="Name, code or batch" /></label>
      <DropdownSelect label="Store" value={storeFilter} onChange={setStoreFilter} options={[{ value: '', label: 'All authorized stores' }, ...[...new Map(expired.filter((row) => row.storeId).map((row) => [row.storeId, row.storeName])).entries()].map(([id, name]) => ({ value: id ?? '', label: name ?? id ?? 'Store' }))]} />
    </div>
    <TableShell isLoading={isLoading} isError={isError} onRetry={() => void refetch()} isEmpty={rows.length === 0} emptyMessage="No expired medicines in stock.">
      <thead><tr><th>Medicine</th><th>Batch</th><th>Expiry</th><th>Store</th><th>Quantity on hand</th><th>Status</th></tr></thead>
      <tbody>{rows.map((row) => <tr key={`${row.storeId}-${row.batchId}`}>
        <td>{row.itemName} <span style={{ color: 'var(--text-muted)' }}>· {row.itemCode}</span></td>
        <td>{row.batchNumber}</td><td className="tabular">{formatDate(row.expiryDate)}</td>
        <td>{row.storeName}</td><td className="tabular">{row.quantity} {row.baseUnit}</td>
        <td><span className="badge badge-critical">Expired</span></td>
      </tr>)}</tbody>
    </TableShell>
  </>;
}

function ValuationView() {
  const { accessToken } = useAuth();
  const { data, isLoading, isError, refetch } = useQuery({
    queryKey: ['stock-reports', 'valuation'],
    queryFn: () => fetchStockValuation(accessToken as string),
    enabled: accessToken != null,
  });
  const rows = data ?? [];

  return (
    <TableShell isLoading={isLoading} isError={isError} onRetry={() => void refetch()} isEmpty={rows.length === 0} emptyMessage="No valuation to show.">
      <thead>
        <tr>
          <th>Store</th>
          <th>Total value</th>
        </tr>
      </thead>
      <tbody>
        {rows.map((r, i) => (
          <tr key={i}>
            <td>{r.storeName}</td>
            <td className="tabular">{r.totalValueAmountMinor == null ? 'Unknown cost in stock' : formatMoney(r.totalValueAmountMinor, r.currencyCode)}</td>
          </tr>
        ))}
      </tbody>
    </TableShell>
  );
}

function TableShell({ isLoading, isError, onRetry, isEmpty, emptyMessage, action, children }: { isLoading: boolean; isError: boolean; onRetry: () => void; isEmpty: boolean; emptyMessage: string; action?: React.ReactNode; children: React.ReactNode }) {
  return (
    <div className="stock-table-shell">
      {isLoading ? (
        <FeedbackState loading>Loading stock data…</FeedbackState>
      ) : isError ? (
        <QueryState title="Unable to load stock data" description="Check the connection and try again." onRetry={onRetry} />
      ) : isEmpty ? (
        <div className="stock-empty"><EmptyState icon={PackageOpen} title={emptyMessage} description={emptyMessage === 'No stock on hand.' ? 'Received and accepted medicine batches will appear here.' : undefined} />{action}</div>
      ) : (
        <TableRegion label="Stock report"><table className="table">
          <caption className="sr-only">Stock report</caption>
          {children}
        </table></TableRegion>
      )}
    </div>
  );
}
