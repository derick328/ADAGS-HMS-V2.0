import {useState} from 'react';
import {useMutation,useQuery,useQueryClient} from '@tanstack/react-query';
import {useAuth} from '../../shared/auth/AuthProvider';
import {usePermission} from '../../shared/auth/usePermission';
import {useAdminFacilityId} from '../../shared/auth/useFacilityScope';
import {FeedbackState} from '../../shared/components/FeedbackState';
import {Modal} from '../../shared/components/Modal/Modal';
import {correctProcurementCost,fetchCostHistory,fetchPendingProcurement,type Procurement} from '../../shared/api/finance';
import {formatMoney} from '../../shared/format/money';

export function PendingPurchaseCosts(){
  const {accessToken}=useAuth(); const facilityId=useAdminFacilityId();
  const canCorrect=usePermission('FINANCIAL_COST_UPDATE'); const qc=useQueryClient();
  const [page,setPage]=useState(0); const [selected,setSelected]=useState<Procurement|null>(null);
  const [includeCosted,setIncludeCosted]=useState(false);
  const [cost,setCost]=useState(''); const [reason,setReason]=useState('');
  const query=useQuery({queryKey:['finance','pending-procurement',facilityId,page,includeCosted],queryFn:()=>fetchPendingProcurement(facilityId as string,page*50,accessToken as string,includeCosted),enabled:!!facilityId&&!!accessToken});
  const history=useQuery({queryKey:['finance','cost-history',selected?.id],queryFn:()=>fetchCostHistory(selected?.id as string,accessToken as string),enabled:!!selected&&!!accessToken});
  const update=useMutation({mutationFn:()=>correctProcurementCost(selected?.id as string,Number(cost),reason,accessToken as string),onSuccess:()=>{setSelected(null);setCost('');setReason('');void qc.invalidateQueries({queryKey:['finance']});}});
  return <section className="finance-page"><h2>Pending Purchase Costs</h2><p className="finance-basis">Uncosted receipts are excluded from expenditure totals until a purchase cost is recorded.</p><label><input type="checkbox" checked={includeCosted} onChange={event=>{setIncludeCosted(event.target.checked);setPage(0);}}/> Show costed receipts for corrections</label>
    {query.isLoading&&<FeedbackState loading>Loading uncosted receipts…</FeedbackState>}
    {query.isError&&<FeedbackState>Could not load pending purchase costs.</FeedbackState>}
    {query.data&&<><div className="finance-table-wrap"><table className="finance-table"><thead><tr><th>Department</th><th>Item</th><th>Receipt</th><th>Batch</th><th>Quantity</th><th>Purchase unit</th><th>Received</th><th>Recorded by</th><th>Status</th><th>Action</th></tr></thead><tbody>{query.data.map(row=><tr key={row.id}><td>{row.department}</td><td>{row.itemName}</td><td>{row.receiptNumber}</td><td>{row.batchNumber||'—'}</td><td>{row.quantity}</td><td>{row.purchaseUnit}</td><td>{row.receivedAt.slice(0,10)}</td><td>{row.recordedBy}</td><td>{row.costingStatus}</td><td>{canCorrect&&<button type="button" className="btn btn-secondary" onClick={()=>{setSelected(row);setCost(row.unitPurchaseCostMinor===null?'':String(row.unitPurchaseCostMinor));setReason('');}}>{row.costingStatus==='PENDING_COST'?'Enter Purchase Cost':'Correct Purchase Cost'}</button>}</td></tr>)}</tbody></table>{query.data.length===0&&<p className="finance-empty">No {includeCosted?'procurement receipts':'pending purchase costs'}.</p>}</div><div className="finance-pagination"><button className="btn btn-secondary" disabled={page===0} onClick={()=>setPage(p=>p-1)}>Previous</button><span>Page {page+1}</span><button className="btn btn-secondary" disabled={query.data.length<50} onClick={()=>setPage(p=>p+1)}>Next</button></div></>}
    <Modal open={!!selected} onClose={()=>setSelected(null)} title="Enter Purchase Cost" description={selected?`${selected.itemName} · ${selected.receiptNumber}`:undefined}>
      {selected&&<form className="finance-cost-form" onSubmit={event=>{event.preventDefault();if(!update.isPending)update.mutate();}}><p>{selected.quantity} {selected.purchaseUnit} received in {selected.department}.</p><label>Purchase cost per {selected.purchaseUnit}<input className="clinical-control" type="number" min="0" step="1" required value={cost} onChange={event=>setCost(event.target.value)}/></label><p>Total procurement expenditure: {cost!==''&&Number.isFinite(Number(cost)*selected.quantity)?formatMoney(Number(cost)*selected.quantity,'TZS'):'—'}</p><label>Correction reason<textarea className="clinical-control" required minLength={5} value={reason} onChange={event=>setReason(event.target.value)}/></label>{history.data&&history.data.length>0&&<div><strong>Cost history</strong><ul>{history.data.map(change=><li key={change.correctedAt}>{change.correctedAt.slice(0,10)}: {formatMoney(change.previousTotalCostMinor,'TZS')} → {formatMoney(change.correctedTotalCostMinor,'TZS')} · {change.reason}</li>)}</ul></div>}<button className="btn btn-primary" disabled={update.isPending||cost===''||reason.trim().length<5}>Save purchase cost</button>{update.isError&&<p role="alert">Could not save the purchase cost. Check whether the period is closed.</p>}</form>}
    </Modal>
  </section>;
}
