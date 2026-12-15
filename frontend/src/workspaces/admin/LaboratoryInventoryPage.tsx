import { useState } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import { PageHeader } from '../../shared/components/PageHeader';
import { FeedbackState } from '../../shared/components/FeedbackState';
import { useAuth } from '../../shared/auth/AuthProvider';
import { usePermission } from '../../shared/auth/usePermission';
import { exportAdminLabReport, fetchAdminLabReport, fetchAdminLabStores, fetchLabStock } from '../../shared/api/labInventory';
import '../lab/LabStockManagementPage.css';

export function LaboratoryInventoryPage() {
  const {accessToken}=useAuth();
  const canExport=usePermission('LAB_INVENTORY_EXPORT');
  const [storeId,setStoreId]=useState('');
  const [range,setRange]=useState('monthly');
  const [from,setFrom]=useState(new Date(new Date().getFullYear(),new Date().getMonth(),1).toISOString().slice(0,10));
  const [to,setTo]=useState(new Date().toISOString().slice(0,10));
  const stores=useQuery({queryKey:['lab-inventory','admin-stores'],queryFn:() => fetchAdminLabStores(accessToken as string),enabled:!!accessToken});
  const activeStore=storeId || stores.data?.[0]?.id || '';
  const report=useQuery({queryKey:['lab-inventory','admin-report',activeStore,from,to],
    queryFn:() => fetchAdminLabReport(activeStore,from,to,accessToken as string),enabled:!!activeStore && !!accessToken});
  const stock=useQuery({queryKey:['lab-inventory','stock',activeStore],queryFn:() => fetchLabStock(activeStore,accessToken as string),enabled:!!activeStore && !!accessToken});
  const exportFile=useMutation({mutationFn:() => exportAdminLabReport(activeStore,from,to,accessToken as string),
    onSuccess:blob => {const url=URL.createObjectURL(blob);const link=document.createElement('a');link.href=url;
      link.download=`lab-inventory-${from}-${to}.xlsx`;link.click();URL.revokeObjectURL(url);}});
  const chooseRange=(value:string) => {setRange(value);const now=new Date();const end=now.toISOString().slice(0,10);
    if(value==='daily') setFrom(end);
    if(value==='weekly') setFrom(new Date(now.getTime()-6*86_400_000).toISOString().slice(0,10));
    if(value==='monthly') setFrom(new Date(now.getFullYear(),now.getMonth(),1).toISOString().slice(0,10));
    setTo(end);};
  return <section><PageHeader title={<>Laboratory Inventory</>} description={<>Monitor laboratory stock activity and recorded material costs.</>} />
    <div className="lab-stock-filters"><select className="clinical-control" aria-label="Laboratory store" value={activeStore} onChange={e => setStoreId(e.target.value)}>{(stores.data ?? []).map(s => <option key={s.id} value={s.id}>{s.name} · {s.facilityId}</option>)}</select>
      <select className="clinical-control" aria-label="Date range" value={range} onChange={e => chooseRange(e.target.value)}><option value="daily">Today</option><option value="weekly">Last seven days</option><option value="monthly">This month</option><option value="custom">Custom</option></select>
      <label>From<input className="clinical-control" type="date" value={from} onChange={e => {setRange('custom');setFrom(e.target.value);}} /></label>
      <label>To<input className="clinical-control" type="date" value={to} onChange={e => {setRange('custom');setTo(e.target.value);}} /></label>
      {canExport && <button className="btn btn-primary" type="button" disabled={!activeStore || exportFile.isPending} onClick={() => exportFile.mutate()}>{exportFile.isPending?'Exporting…':'Export Excel'}</button>}</div>
    {stores.isLoading || report.isLoading ? <FeedbackState loading>Loading report…</FeedbackState> : stores.isError || report.isError ? <FeedbackState>Could not load laboratory report.</FeedbackState> : !activeStore ? <FeedbackState>No laboratory store is available.</FeedbackState> : <>
      <div className="lab-stock-metrics"><div className="lab-stock-card"><span>Stock requests</span><strong>{report.data?.stockRequests}</strong></div><div className="lab-stock-card"><span>Adjustment requests</span><strong>{report.data?.adjustments}</strong></div><div className="lab-stock-card"><span>Receipt expense, TZS minor units</span><strong>{report.data?.totalReceiptCostMinor ?? 'Unknown'}</strong></div></div>
      <h2>Current stock by batch</h2><div className="lab-stock-table-wrap"><table className="lab-stock-table"><thead><tr><th>Item</th><th>Code</th><th>Batch</th><th>Quantity</th><th>Unit</th><th>Minimum</th><th>Expiry</th><th>Batch status</th></tr></thead><tbody>{(stock.data ?? []).map((r,i) => <tr key={`${r.itemId}-${i}`}><td>{r.itemName}</td><td>{r.itemCode}</td><td>{r.batchNumber ?? '—'}</td><td>{r.quantity}</td><td>{r.unit}</td><td>{r.minimumLevel}</td><td>{r.expiryDate ?? '—'}</td><td>{r.batchStatus ?? 'No batch'}</td></tr>)}</tbody></table></div>
      <h2>Consumption by test</h2><div className="lab-stock-table-wrap"><table className="lab-stock-table"><thead><tr><th>Test</th><th>Recorded consumption</th><th>Explicitly no items used</th><th>Unrecorded consumption</th><th>Estimated cost per recorded test (TZS minor units)</th></tr></thead><tbody>{(report.data?.testCoverage ?? []).map(r => {
        const lines=(report.data?.consumption ?? []).filter(c => c.category==='TEST' && c.testName===r.testName);
        const estimate=r.recorded>0 && lines.length>0 && lines.every(c => c.estimatedCostMinor!=null)
          ? Math.round(lines.reduce((sum,c) => sum+(c.estimatedCostMinor ?? 0),0)/r.recorded) : null;
        return <tr key={r.testName}><td>{r.testName}</td><td>{r.recorded}</td><td>{r.noneUsed}</td><td>{r.unrecorded}</td><td>{estimate ?? 'Unknown'}</td></tr>;
      })}</tbody></table></div>
      <h2>Consumption</h2><div className="lab-stock-table-wrap"><table className="lab-stock-table"><thead><tr><th>Date</th><th>Item</th><th>Batch</th><th>Quantity</th><th>Category</th><th>Test</th><th>Technician</th><th>Estimated cost</th></tr></thead><tbody>{(report.data?.consumption ?? []).map((r,i) => <tr key={i}><td>{r.occurredAt}</td><td>{r.itemName}</td><td>{r.batchNumber}</td><td>{r.quantity} {r.unit}</td><td>{r.category}</td><td>{r.testName ?? '—'}</td><td>{r.technician}</td><td>{r.estimatedCostMinor ?? 'Unknown'}</td></tr>)}</tbody></table></div>
      <h2>Receipts</h2><div className="lab-stock-table-wrap"><table className="lab-stock-table"><thead><tr><th>Date</th><th>Receipt</th><th>Source</th><th>Item</th><th>Batch</th><th>Quantity</th><th>Cost</th></tr></thead><tbody>{(report.data?.receipts ?? []).map((r,i) => <tr key={i}><td>{r.receivedAt}</td><td>{r.receiptNumber}</td><td>{r.source ?? 'Supplier'}</td><td>{r.itemName}</td><td>{r.batchNumber}</td><td>{r.quantity} {r.unit}</td><td>{r.costMinor ?? 'Unknown'}</td></tr>)}</tbody></table></div>
      <h2>Transfer receipt discrepancies</h2><div className="lab-stock-table-wrap"><table className="lab-stock-table"><thead><tr><th>Date</th><th>Request</th><th>Issued</th><th>Physically received</th><th>Reported discrepancy</th></tr></thead><tbody>{(report.data?.discrepancies ?? []).map((r,i) => <tr key={i}><td>{r.receivedAt}</td><td>{r.requestId}</td><td>{r.releasedQuantity}</td><td>{r.receivedQuantity}</td><td>{r.note}</td></tr>)}</tbody></table></div>
      <h2>Stock requests</h2><div className="lab-stock-table-wrap"><table className="lab-stock-table"><thead><tr><th>Date</th><th>Item</th><th>Requested</th><th>Issued</th><th>Received</th><th>Status</th></tr></thead><tbody>{(report.data?.requests ?? []).map(r => <tr key={r.requestId}><td>{r.requestedAt}</td><td>{r.itemName}</td><td>{r.requestedQuantity}</td><td>{r.issuedQuantity}</td><td>{r.receivedQuantity}</td><td>{r.status}</td></tr>)}</tbody></table></div>
      <h2>Stock adjustments</h2><div className="lab-stock-table-wrap"><table className="lab-stock-table"><thead><tr><th>Date</th><th>Item</th><th>Batch</th><th>Type</th><th>Change</th><th>Reason</th><th>Status</th></tr></thead><tbody>{(report.data?.adjustmentRows ?? []).map((r,i) => <tr key={i}><td>{r.requestedAt}</td><td>{r.itemName}</td><td>{r.batchNumber}</td><td>{r.type}</td><td>{r.quantityDelta}</td><td>{r.reason}</td><td>{r.status}</td></tr>)}</tbody></table></div>
    </>}
    {exportFile.isError && <p role="alert">Could not export the report.</p>}
  </section>;
}
