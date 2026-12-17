import { useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { PageHeader } from '../../shared/components/PageHeader';
import { FeedbackState } from '../../shared/components/FeedbackState';
import { useAdminFacilityId } from '../../shared/auth/useFacilityScope';
import { useAuth } from '../../shared/auth/AuthProvider';
import { fetchFinancialOverview, fetchFinancialTrend, fetchRecentFinancialTransactions } from '../../shared/api/finance';
import { formatMoney } from '../../shared/format/money';
import './FinancialOverviewPage.css';

const names:Record<string,string>={PHARMACY:'Pharmacy',LABORATORY:'Laboratory',SURGERY_PROCEDURES:'Surgery & Procedures',WARDS:'Wards',CONSULTATION_CLINICS:'Consultation & Clinics'};
const localDate=(date:Date) => new Intl.DateTimeFormat('en-CA',{timeZone:'Africa/Dar_es_Salaam',year:'numeric',month:'2-digit',day:'2-digit'}).format(date);
function dates(preset:string,from:string,to:string) {
  const now=new Date(); const current=localDate(now); const first=current.slice(0,8)+'01';
  if(preset==='TODAY') return {from:current,to:current};
  if(preset==='MONTH') return {from:first,to:current};
  if(preset==='PREVIOUS_MONTH') {const d=new Date(`${first}T12:00:00Z`);d.setUTCDate(0);return {from:localDate(new Date(Date.UTC(d.getUTCFullYear(),d.getUTCMonth(),1,12))),to:localDate(d)};}
  if(preset==='YEAR') return {from:current.slice(0,4)+'-01-01',to:current};
  if(preset==='WEEK') {const d=new Date();d.setDate(d.getDate()-6);return {from:localDate(d),to:current};}
  return {from,to};
}
export function FinancialOverviewPage({mode='overview'}:{mode?:'overview'|'expenses'|'profit'|'monthly'}) {
  const {accessToken}=useAuth(); const facilityId=useAdminFacilityId();
  const [preset,setPreset]=useState('MONTH'); const [customFrom,setCustomFrom]=useState(localDate(new Date())); const [customTo,setCustomTo]=useState(localDate(new Date()));
  const [selected,setSelected]=useState('ALL');
  const range=useMemo(()=>dates(preset,customFrom,customTo),[preset,customFrom,customTo]);
  const report=useQuery({queryKey:['finance','overview',facilityId,range],queryFn:()=>fetchFinancialOverview(facilityId as string,range.from,range.to,accessToken as string),enabled:!!facilityId&&!!accessToken});
  const trend=useQuery({queryKey:['finance','trend',facilityId,range],queryFn:()=>fetchFinancialTrend(facilityId as string,range.from,range.to,accessToken as string),enabled:!!facilityId&&!!accessToken});
  const recent=useQuery({queryKey:['finance','recent',facilityId],queryFn:()=>fetchRecentFinancialTransactions(facilityId as string,accessToken as string),enabled:!!facilityId&&!!accessToken});
  const title={overview:'Financial Overview',expenses:'Expenses',profit:'Profit & Loss',monthly:'Monthly Financial Reports'}[mode];
  const data=report.data;
  const selectedRow=data?.departments.find(d=>d.department===selected);
  const money=(n:number)=>formatMoney(n,'TZS');
  return <section className="finance-page"><PageHeader title={<>{title}</>} description={<>Management reporting on collected revenue and recorded expenditure, in TZS.</>}/>
    <div className="finance-filters"><label>Period<select className="clinical-control" value={preset} onChange={e=>setPreset(e.target.value)}><option value="TODAY">Today</option><option value="WEEK">This week</option><option value="MONTH">This month</option><option value="PREVIOUS_MONTH">Previous month</option><option value="YEAR">Year</option><option value="CUSTOM">Custom range</option></select></label>
      {preset==='CUSTOM'&&<><label>From<input className="clinical-control" type="date" value={customFrom} onChange={e=>setCustomFrom(e.target.value)}/></label><label>To<input className="clinical-control" type="date" value={customTo} onChange={e=>setCustomTo(e.target.value)}/></label></>}
      <label>Department<select className="clinical-control" value={selected} onChange={e=>setSelected(e.target.value)}><option value="ALL">All departments</option>{Object.entries(names).map(([key,name])=><option key={key} value={key}>{name}</option>)}</select></label></div>
    {report.isLoading&&<FeedbackState loading>Loading financial report…</FeedbackState>}
    {report.isError&&<FeedbackState>Could not load the financial report.</FeedbackState>}
    {data&&<><p className="finance-basis">{range.from} to {range.to} · {data.monthlyStatus} · Provisional cash collections less recorded expenditure</p>
      {data.pendingCostReceipts>0&&<p className="finance-warning" role="status">{data.pendingCostReceipts} stock receipt lines have pending purchase costs. Expenditure and balances are incomplete.</p>}
      {data.unclassifiedLines>0&&<p className="finance-warning" role="status">{data.unclassifiedLines} invoice lines need financial department review.</p>}
      {data.unassignedHistoricalExpenses>0&&<p className="finance-warning" role="status">{data.unassignedHistoricalExpenses} historical expenses have no confirmed facility and are excluded from this report.</p>}
      <div className="finance-cards"><div><span>Billed revenue</span><strong>{money(selectedRow?.billedMinor??data.billedMinor)}</strong></div><div><span>Collected revenue</span><strong>{money(selectedRow?.collectedMinor??data.collectedMinor)}</strong></div><div><span>Recorded expenditure</span><strong>{money(selectedRow?.expensesMinor??data.expensesMinor)}</strong></div><div><span>Provisional balance before tax</span><strong className={(selectedRow?.balanceMinor??data.provisionalBalanceMinor)<0?'finance-loss':'finance-gain'}>{money(selectedRow?.balanceMinor??data.provisionalBalanceMinor)}</strong></div></div>
      {mode==='monthly'&&<p className="finance-basis">Finalized net profit: {data.finalizedNetProfitMinor===null?'Pending Tax Calculation':money(data.finalizedNetProfitMinor)}</p>}
      <div className="finance-table-wrap"><table className="finance-table"><thead><tr><th>Department</th><th>Billed</th><th>Collected</th><th>Expenses</th><th>Balance</th><th>Revenue transactions</th></tr></thead><tbody>{data.departments.filter(d=>selected==='ALL'||selected===d.department).map(d=><tr key={d.department}><th>{names[d.department]}</th><td>{money(d.billedMinor)}</td><td>{money(d.collectedMinor)}</td><td>{money(d.expensesMinor)}</td><td className={d.balanceMinor<0?'finance-loss':'finance-gain'}>{money(d.balanceMinor)}</td><td>{d.revenueTransactions}</td></tr>)}{selected==='ALL'&&<tr><th>General Hospital Expenses</th><td>—</td><td>—</td><td>{money(data.generalExpensesMinor)}</td><td className="finance-loss">{money(-data.generalExpensesMinor)}</td><td>—</td></tr>}</tbody></table></div>
      {trend.data&&<div className="finance-table-wrap"><h3>Monthly performance</h3><table className="finance-table"><thead><tr><th>Month</th><th>Collected</th><th>Expenses</th><th>Balance</th></tr></thead><tbody>{trend.data.map(row=><tr key={row.month}><td>{row.month.slice(0,7)}</td><td>{money(row.collectedMinor)}</td><td>{money(row.expensesMinor)}</td><td className={row.balanceMinor<0?'finance-loss':'finance-gain'}>{money(row.balanceMinor)}</td></tr>)}</tbody></table></div>}
      {mode==='overview'&&recent.data&&<div className="finance-table-wrap"><h3>Recent financial transactions</h3><table className="finance-table"><thead><tr><th>Date</th><th>Type</th><th>Reference</th><th>Department</th><th>Amount</th></tr></thead><tbody>{recent.data.map(row=><tr key={row.id}><td>{row.occurredAt.slice(0,10)}</td><td>{row.source.replaceAll('_',' ')}</td><td>{row.reference}</td><td>{row.department?names[row.department]??'Unclassified':'Unclassified'}</td><td>{money(row.amountMinor)}</td></tr>)}</tbody></table></div>}
      {mode==='profit'&&<p className="finance-basis">This is a provisional management balance. Inventory valuation, cost of goods sold, tax and reconciliation adjustments are pending.</p>}
    </>}
  </section>;
}
