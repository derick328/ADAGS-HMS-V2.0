import {useState} from 'react';
import {useMutation,useQuery,useQueryClient} from '@tanstack/react-query';
import {Modal} from '../../shared/components/Modal/Modal';
import {FeedbackState} from '../../shared/components/FeedbackState';
import {useAuth} from '../../shared/auth/AuthProvider';
import {useAdminFacilityId} from '../../shared/auth/useFacilityScope';
import {usePermission} from '../../shared/auth/usePermission';
import {correctHistoricalExpense,correctInvoiceLineDepartment,correctProcurementCost,
 fetchDepartmentCorrectionHistory,fetchCostHistory,fetchDiscrepancyHistory,fetchExpenseCorrectionHistory,fetchReconciliationCounts,fetchReconciliationIssues,reviewFinancialDiscrepancy,
 type ReconciliationIssue,type ReconciliationKind} from '../../shared/api/finance';
import {formatMoney} from '../../shared/format/money';

const labels:Record<ReconciliationKind,string>={
 MISSING_FACILITY:'Missing facility',DEPARTMENT_REVIEW:'Financial department review',
 UNCLASSIFIED_LINE:'Unclassified invoice lines',PENDING_COST:'Missing purchase costs',
 DISCREPANCY:'Possible duplicate expenditure',
};
const departments=[['GENERAL','General Hospital Expenses'],['PHARMACY','Pharmacy'],['LABORATORY','Laboratory'],
 ['SURGERY_PROCEDURES','Surgery & Procedures'],['WARDS','Wards'],['CONSULTATION_CLINICS','Consultation & Clinics']];

export function HistoricalReconciliation(){
 const {accessToken}=useAuth();const facilityId=useAdminFacilityId();const qc=useQueryClient();
 const canMap=usePermission('FINANCIAL_MAPPING_MANAGE');const canCost=usePermission('FINANCIAL_COST_UPDATE');
 const [kind,setKind]=useState<ReconciliationKind>('DEPARTMENT_REVIEW');const [page,setPage]=useState(0);
 const [selected,setSelected]=useState<ReconciliationIssue|null>(null);const [reason,setReason]=useState('');
 const [targetFacility,setTargetFacility]=useState('');const [department,setDepartment]=useState('GENERAL');
 const [unitCost,setUnitCost]=useState('');
 const [decision,setDecision]=useState<'FALSE_POSITIVE'|'CONFIRMED_DUPLICATE'>('CONFIRMED_DUPLICATE');
 const counts=useQuery({queryKey:['finance','reconciliation','counts',facilityId],
  queryFn:()=>fetchReconciliationCounts(facilityId as string,accessToken as string),enabled:!!facilityId&&!!accessToken});
 const accessible=kind!=='MISSING_FACILITY'||counts.data?.MISSING_FACILITY!==undefined;
 const issues=useQuery({queryKey:['finance','reconciliation',kind,facilityId,page],
  queryFn:()=>fetchReconciliationIssues(kind,kind==='MISSING_FACILITY'?null:facilityId as string,page*50,accessToken as string),
  enabled:!!facilityId&&!!accessToken&&accessible});
 const history=useQuery({queryKey:['finance','reconciliation','history',selected?.id],
  queryFn:()=>fetchExpenseCorrectionHistory(selected!.id,accessToken as string),
  enabled:!!selected&&['MISSING_FACILITY','DEPARTMENT_REVIEW'].includes(selected.kind)&&!!accessToken});
 const lineHistory=useQuery({queryKey:['finance','reconciliation','line-history',selected?.id],
  queryFn:()=>fetchDepartmentCorrectionHistory(selected!.id,accessToken as string),
  enabled:!!selected&&selected.kind==='UNCLASSIFIED_LINE'&&!!accessToken});
 const costHistory=useQuery({queryKey:['finance','reconciliation','cost-history',selected?.id],
  queryFn:()=>fetchCostHistory(selected!.id,accessToken as string),
  enabled:!!selected&&selected.kind==='PENDING_COST'&&!!accessToken});
 const discrepancyHistory=useQuery({queryKey:['finance','reconciliation','discrepancy-history',selected?.id,selected?.relatedId],
  queryFn:()=>fetchDiscrepancyHistory(selected!.id,selected!.relatedId as string,accessToken as string),
  enabled:!!selected&&selected.kind==='DISCREPANCY'&&!!selected.relatedId&&!!accessToken});
 const correct=useMutation({mutationFn:async()=>{
  if(!selected) return;
  if(selected.kind==='MISSING_FACILITY'||selected.kind==='DEPARTMENT_REVIEW')
   await correctHistoricalExpense(selected.id,targetFacility,department,reason,accessToken as string);
  else if(selected.kind==='UNCLASSIFIED_LINE')
   await correctInvoiceLineDepartment(selected.id,department,reason,accessToken as string);
  else if(selected.kind==='PENDING_COST')
   await correctProcurementCost(selected.id,Number(unitCost),reason,accessToken as string);
  else if(selected.relatedId)
   await reviewFinancialDiscrepancy(selected.id,selected.relatedId,decision,reason,accessToken as string);
 },onSuccess:()=>{setSelected(null);setReason('');void qc.invalidateQueries({queryKey:['finance']});}});
 const open=(issue:ReconciliationIssue)=>{setSelected(issue);setReason('');setTargetFacility(issue.facilityId??facilityId??'');
  setDepartment(issue.department??(issue.kind==='UNCLASSIFIED_LINE'?'PHARMACY':'GENERAL'));setUnitCost('');};
 const allowed=selected?.kind==='PENDING_COST'?canCost:canMap;
 return <section className="finance-page" aria-label="Historical Reconciliation">
  <h2>Historical Reconciliation</h2>
  <p className="finance-basis">Unresolved records can make financial reports incomplete. Review source documents before assigning a facility, department or purchase cost. A possible duplicate stays unresolved until an administrator records a reasoned review.</p>
  {counts.isLoading&&<FeedbackState loading>Loading reconciliation counts…</FeedbackState>}
  {counts.isError&&<FeedbackState>Could not load reconciliation counts.</FeedbackState>}
  <div className="finance-tabs" role="tablist" aria-label="Reconciliation issues">
   {(Object.keys(labels) as ReconciliationKind[]).filter(key=>key!=='MISSING_FACILITY'||counts.data?.MISSING_FACILITY!==undefined).map(key=><button key={key} type="button" role="tab" aria-selected={kind===key}
    className={kind===key?'btn btn-primary':'btn btn-secondary'} onClick={()=>{setKind(key);setPage(0);}}>{labels[key]}{counts.data?.[key]!==undefined?` (${counts.data[key]})`:''}</button>)}
  </div>
  {issues.isLoading&&<FeedbackState loading>Loading unresolved records…</FeedbackState>}
  {issues.isError&&<FeedbackState>Could not load unresolved records.</FeedbackState>}
  {issues.data&&<><div className="finance-table-wrap"><table className="finance-table"><thead><tr><th>Date</th><th>Reference</th><th>Record</th><th>Department</th><th>Amount</th><th>Action</th></tr></thead><tbody>
   {issues.data.map(issue=><tr key={`${issue.kind}-${issue.id}-${issue.relatedId??''}`}><td>{issue.financialDate}</td><td>{issue.reference??'—'}</td><td>{issue.description}</td><td>{issue.department??'Unclassified'}</td><td>{issue.amountMinor===null?'Pending':formatMoney(issue.amountMinor,'TZS')}</td><td>{(issue.kind==='PENDING_COST'?canCost:canMap)&&<button className="btn btn-secondary" onClick={()=>open(issue)}>Review</button>}</td></tr>)}
  </tbody></table>{issues.data.length===0&&<p className="finance-empty">No unresolved records in this group.</p>}</div>
  <div className="finance-pagination"><button className="btn btn-secondary" disabled={page===0} onClick={()=>setPage(p=>p-1)}>Previous</button><span>Page {page+1}</span><button className="btn btn-secondary" disabled={issues.data.length<50} onClick={()=>setPage(p=>p+1)}>Next</button></div></>}
  <Modal open={!!selected} onClose={()=>setSelected(null)} title="Review financial record" description="Check the source record before saving an audited correction.">
   {selected&&<form className="finance-cost-form" onSubmit={event=>{event.preventDefault();correct.mutate();}}>
    <p>Record: {selected.description} · {selected.reference??selected.id}</p>
    {['MISSING_FACILITY','DEPARTMENT_REVIEW'].includes(selected.kind)&&<label>Confirmed facility ID<input className="clinical-control" required value={targetFacility} onChange={e=>setTargetFacility(e.target.value)} placeholder="Facility UUID from the source document"/></label>}
    {['MISSING_FACILITY','DEPARTMENT_REVIEW','UNCLASSIFIED_LINE'].includes(selected.kind)&&<label>Financial department<select className="clinical-control" value={department} onChange={e=>setDepartment(e.target.value)}>{departments.filter(([id])=>selected.kind!=='UNCLASSIFIED_LINE'||id!=='GENERAL').map(([id,name])=><option key={id} value={id}>{name}</option>)}</select></label>}
    {selected.kind==='PENDING_COST'&&<label>Purchase cost per purchase unit (TZS)<input className="clinical-control" type="number" min="0" step="1" required value={unitCost} onChange={e=>setUnitCost(e.target.value)}/></label>}
    {selected.kind==='DISCREPANCY'&&<label>Review decision<select className="clinical-control" value={decision} onChange={e=>setDecision(e.target.value as typeof decision)}><option value="CONFIRMED_DUPLICATE">Confirmed duplicate — remains unresolved until expense is voided</option><option value="FALSE_POSITIVE">Separate legitimate expenditure — remove discrepancy warning</option></select></label>}
    <label>Correction or review reason<textarea className="clinical-control" required minLength={5} value={reason} onChange={e=>setReason(e.target.value)}/></label>
    {discrepancyHistory.data?.some(review=>review.decision==='CONFIRMED_DUPLICATE')&&<p className="finance-warning">Confirmed duplicate remains unresolved. Void the duplicate manual expense through the existing approval workflow.</p>}
    <button className="btn btn-primary" disabled={!allowed||correct.isPending||reason.trim().length<5||selected.kind==='PENDING_COST'&&unitCost===''||selected.kind==='DISCREPANCY'&&!!discrepancyHistory.data?.length}>Save review</button>
    {correct.isError&&<p role="alert">Could not save. Check facility access, source details and monthly closing status.</p>}
    {history.data&&<div><h3>Correction history</h3>{history.data.length===0?<p>No prior corrections.</p>:<ul>{history.data.map(change=><li key={change.id}>{change.correctedAt}: {change.previousFacilityId??'Unassigned'} → {change.correctedFacilityId}; {change.previousDepartment??'Unclassified'} → {change.correctedDepartment}. {change.reason} ({change.correctedBy})</li>)}</ul>}</div>}
    {lineHistory.data&&<div><h3>Department history</h3>{lineHistory.data.length===0?<p>No prior corrections.</p>:<ul>{lineHistory.data.map((change,index)=><li key={index}>{change.correctedAt}: {change.previousDepartment??'Unclassified'} → {change.correctedDepartment}. {change.reason} ({change.correctedBy})</li>)}</ul>}</div>}
    {costHistory.data&&<div><h3>Purchase cost history</h3>{costHistory.data.length===0?<p>No prior corrections.</p>:<ul>{costHistory.data.map((change,index)=><li key={index}>{change.correctedAt}: {change.previousUnitCostMinor??'Unknown'} → {change.correctedUnitCostMinor} TZS per purchase unit. {change.reason} ({change.correctedBy})</li>)}</ul>}</div>}
    {discrepancyHistory.data&&<div><h3>Discrepancy review history</h3>{discrepancyHistory.data.length===0?<p>No prior review.</p>:<ul>{discrepancyHistory.data.map((review,index)=><li key={index}>{review.reviewedAt}: {review.decision.replaceAll('_',' ')}. {review.reason} ({review.reviewedBy})</li>)}</ul>}</div>}
   </form>}
  </Modal>
 </section>;
}
