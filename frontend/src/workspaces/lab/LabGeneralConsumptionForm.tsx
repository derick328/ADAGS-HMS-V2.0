import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useAuth } from '../../shared/auth/AuthProvider';
import { fetchMyStore } from '../../shared/api/stores';
import { confirmLabConsumption, fetchLabStock, type LabStockRow } from '../../shared/api/labInventory';

export function LabGeneralConsumptionForm() {
  const {accessToken}=useAuth();const qc=useQueryClient();
  const store=useQuery({queryKey:['stores','mine'],queryFn:() => fetchMyStore(accessToken as string),enabled:!!accessToken});
  const stock=useQuery({queryKey:['lab-inventory','stock',store.data?.id],queryFn:() => fetchLabStock(store.data?.id as string,accessToken as string),enabled:!!store.data?.id && !!accessToken});
  const [category,setCategory]=useState<'GENERAL'|'WASTAGE'>('GENERAL');const [batchId,setBatchId]=useState('');
  const [quantity,setQuantity]=useState('');const [reason,setReason]=useState('');
  const rows=(stock.data ?? []).filter((r:LabStockRow):r is LabStockRow & {batchId:string} =>
    r.batchId!=null && r.batchStatus==='ACTIVE' && r.quantity>0 && (!r.expiryDate || r.expiryDate>new Date().toISOString().slice(0,10)));
  const batch=rows.find(r => r.batchId===batchId);
  const send=useMutation({mutationFn:() => confirmLabConsumption({idempotencyKey:crypto.randomUUID(),storeId:store.data?.id as string,
    category,reason,lines:[{itemId:batch?.itemId as string,batchId,quantity:Number(quantity)}]},accessToken as string),
    onSuccess:() => {setBatchId('');setQuantity('');setReason('');qc.invalidateQueries({queryKey:['lab-inventory']});}});
  return <form className="lab-stock-form" onSubmit={e => {e.preventDefault();if(!send.isPending) send.mutate();}}><h3>Record general consumption or wastage</h3>
    <div className="lab-stock-form-grid"><label>Category<select className="clinical-control" value={category} onChange={e => setCategory(e.target.value as 'GENERAL'|'WASTAGE')}><option value="GENERAL">General consumption</option><option value="WASTAGE">Wastage</option></select></label>
      <label>Item and batch<select className="clinical-control" required value={batchId} onChange={e => setBatchId(e.target.value)}><option value="">Select batch</option>{rows.map(r => <option value={r.batchId} key={r.batchId}>{r.itemName} · {r.batchNumber} · {r.quantity} {r.unit}</option>)}</select></label>
      <label>Quantity<input className="clinical-control" required type="number" step="any" min="0.000001" max={batch?.quantity} value={quantity} onChange={e => setQuantity(e.target.value)} /></label>
      <label>Reason<input className="clinical-control" required value={reason} onChange={e => setReason(e.target.value)} /></label></div>
    <button className="btn btn-primary" type="submit" disabled={send.isPending || !batch || !reason.trim() || Number(quantity)<=0 || Number(quantity)>batch.quantity}>{send.isPending?'Recording…':'Confirm deduction'}</button>
    {send.isSuccess && <p role="status">Consumption recorded and laboratory stock updated.</p>}
    {send.isError && <p role="alert">Could not record consumption. Check the available batch quantity.</p>}
  </form>;
}
