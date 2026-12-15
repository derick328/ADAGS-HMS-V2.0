import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { PageHeader } from '../../shared/components/PageHeader';
import { FeedbackState } from '../../shared/components/FeedbackState';
import { useAuth } from '../../shared/auth/AuthProvider';
import { fetchMyStore } from '../../shared/api/stores';
import { fetchPhysicalBatches, fetchStockAdjustments, requestStockAdjustment } from '../../shared/api/stockAdjustments';

export function LabStockAdjustmentsPage() {
  const {accessToken}=useAuth();const qc=useQueryClient();
  const store=useQuery({queryKey:['stores','mine'],queryFn:() => fetchMyStore(accessToken as string),enabled:!!accessToken});
  const batches=useQuery({queryKey:['lab-inventory','adjust-batches',store.data?.id],queryFn:() => fetchPhysicalBatches(store.data?.id as string,accessToken as string),enabled:!!store.data?.id && !!accessToken});
  const adjustments=useQuery({queryKey:['lab-inventory','adjustments',store.data?.id],queryFn:() => fetchStockAdjustments(store.data?.id as string,accessToken as string),enabled:!!store.data?.id && !!accessToken});
  const [batchId,setBatchId]=useState('');const [type,setType]=useState('DAMAGED');const [quantity,setQuantity]=useState('');const [reason,setReason]=useState('');
  const send=useMutation({mutationFn:() => requestStockAdjustment({batchId,storeId:store.data?.id,type,quantityDelta:type==='QUARANTINE'?0:-Number(quantity),reason,idempotencyKey:crypto.randomUUID()},accessToken as string),
    onSuccess:() => {setBatchId('');setQuantity('');setReason('');qc.invalidateQueries({queryKey:['lab-inventory']});}});
  if(store.isLoading || batches.isLoading || adjustments.isLoading) return <FeedbackState loading>Loading adjustments…</FeedbackState>;
  if(store.isError || batches.isError || adjustments.isError) return <FeedbackState>Could not load stock adjustments.</FeedbackState>;
  return <section><PageHeader title={<>Stock Adjustments</>} description={<>Request an audited correction or quarantine. Approval is required before stock changes.</>} />
    <form className="lab-stock-form" onSubmit={e => {e.preventDefault();if(!send.isPending) send.mutate();}}><div className="lab-stock-form-grid">
      <label>Batch<select className="clinical-control" required value={batchId} onChange={e => setBatchId(e.target.value)}><option value="">Select batch</option>{(batches.data ?? []).map(b => <option value={b.batchId} key={b.batchId}>{b.itemName} · {b.batchNumber} · {b.quantity} {b.baseUnit}</option>)}</select></label>
      <label>Adjustment type<select className="clinical-control" value={type} onChange={e => setType(e.target.value)}><option value="DAMAGED">Damaged</option><option value="EXPIRED">Expired</option><option value="LOST">Lost</option></select></label>
      {type!=='QUARANTINE' && <label>Quantity to remove<input className="clinical-control" required type="number" min="0.000001" step="any" value={quantity} onChange={e => setQuantity(e.target.value)} /></label>}
      <label>Reason<input className="clinical-control" required value={reason} onChange={e => setReason(e.target.value)} /></label></div>
      <button className="btn btn-primary" disabled={send.isPending || !batchId || !reason.trim() || (type!=='QUARANTINE' && Number(quantity)<=0)} type="submit">{send.isPending?'Submitting…':'Request adjustment'}</button>
      {send.isSuccess && <p role="status">Adjustment sent for approval.</p>}{send.isError && <p role="alert">Could not request adjustment.</p>}</form>
    <h3>Adjustment history</h3><div className="lab-stock-table-wrap"><table className="lab-stock-table"><thead><tr><th>Date</th><th>Batch</th><th>Type</th><th>Quantity change</th><th>Reason</th><th>Status</th></tr></thead><tbody>{(adjustments.data ?? []).map(a => <tr key={a.id}><td>{new Date(a.requestedAt).toLocaleString()}</td><td>{a.batchId}</td><td>{a.type}</td><td>{a.quantityDelta}</td><td>{a.reason}</td><td>{a.status}</td></tr>)}</tbody></table>{adjustments.data?.length===0 && <p className="lab-stock-empty">No adjustment requests.</p>}</div>
  </section>;
}
