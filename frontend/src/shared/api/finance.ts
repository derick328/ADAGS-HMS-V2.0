import { authFetch } from './client';
import type { components } from './types';

export type ExpenseResponse = components['schemas']['ExpenseResponse'];
export type ExpenseStatus = NonNullable<ExpenseResponse['status']>;
export type RecordExpenseRequest = components['schemas']['RecordExpenseRequest'];
export type ApproveExpenseRequest = components['schemas']['ApproveExpenseRequest'];
export type VoidExpenseRequest = components['schemas']['VoidExpenseRequest'];
export type ExpenseCategoryTotal = components['schemas']['ExpenseCategoryTotal'];
export type ExpenseMonthlyTotal = components['schemas']['ExpenseMonthlyTotal'];
export type RevenueReport = components['schemas']['RevenueReport'];
export type ReceivablesOverview = components['schemas']['ReceivablesOverview'];

export function fetchExpensesByStatus(status: ExpenseStatus, accessToken: string): Promise<ExpenseResponse[]> {
  return authFetch(`/api/finance/expenses?status=${status}`, accessToken);
}

export function recordExpense(body: RecordExpenseRequest, accessToken: string): Promise<ExpenseResponse> {
  return authFetch('/api/finance/expenses', accessToken, { method: 'POST', body: JSON.stringify(body) });
}

export function submitExpense(id: string, accessToken: string): Promise<ExpenseResponse> {
  return authFetch(`/api/finance/expenses/${id}/submit`, accessToken, { method: 'POST' });
}

export function withdrawExpense(id: string, accessToken: string): Promise<ExpenseResponse> {
  return authFetch(`/api/finance/expenses/${id}/withdraw`, accessToken, { method: 'POST' });
}

export function approveExpense(
  id: string,
  body: ApproveExpenseRequest,
  accessToken: string,
): Promise<ExpenseResponse> {
  return authFetch(`/api/finance/expenses/${id}/approve`, accessToken, { method: 'POST', body: JSON.stringify(body) });
}

export function voidExpense(id: string, body: VoidExpenseRequest, accessToken: string): Promise<ExpenseResponse> {
  return authFetch(`/api/finance/expenses/${id}/void`, accessToken, { method: 'POST', body: JSON.stringify(body) });
}

export function fetchExpensesByCategory(
  from: string,
  to: string,
  accessToken: string,
): Promise<ExpenseCategoryTotal[]> {
  return authFetch(`/api/reporting/expenses/by-category?from=${from}&to=${to}`, accessToken);
}

export function fetchExpensesMonthlyTrend(
  from: string,
  to: string,
  accessToken: string,
): Promise<ExpenseMonthlyTotal[]> {
  return authFetch(`/api/reporting/expenses/monthly-trend?from=${from}&to=${to}`, accessToken);
}

export function fetchRevenueReport(
  from: string,
  to: string,
  facilityId: string,
  accessToken: string,
): Promise<RevenueReport> {
  return authFetch(
    `/api/reporting/revenue?from=${from}&to=${to}&facilityId=${facilityId}`,
    accessToken,
  );
}

export function fetchReceivablesOverview(
  facilityId: string,
  accessToken: string,
): Promise<ReceivablesOverview> {
  return authFetch(`/api/reporting/receivables-overview?facilityId=${facilityId}`, accessToken);
}

export type DepartmentSummary = {department:string;billedMinor:number;collectedMinor:number;outstandingMinor:number;expensesMinor:number;balanceMinor:number;revenueTransactions:number;expenseTransactions:number};
export type FinancialOverview = {from:string;to:string;currencyCode:string;billedMinor:number;collectedMinor:number;outstandingMinor:number;expensesMinor:number;provisionalBalanceMinor:number;generalExpensesMinor:number;pendingCostReceipts:number;unclassifiedLines:number;unassignedHistoricalExpenses:number;monthlyStatus:string;finalizedNetProfitMinor:number|null;departments:DepartmentSummary[]};
export type Expense = {id:string;title:string;category:string;department:string;amountMinor:number;expenseDate:string;paidTo:string;status:string};
export function fetchFinancialOverview(facilityId:string,from:string,to:string,token:string) {
  const query=new URLSearchParams({facilityId,from,to});
  return authFetch<FinancialOverview>(`/api/finance/overview?${query}`,token);
}
export function fetchExpenses(facilityId:string,status:string,token:string) {
  const query=new URLSearchParams({facilityId,status});
  return authFetch<Expense[]>(`/api/finance/overview/manual-expenses?${query}`,token);
}
export function createExpense(input:Record<string,unknown>,token:string) {
  return authFetch<Expense>('/api/finance/expenses',token,{method:'POST',body:JSON.stringify(input)});
}
export type Procurement = {id:string;department:string;itemName:string;receiptNumber:string;batchNumber:string;supplier:string|null;quantity:number;purchaseUnit:string;unitPurchaseCostMinor:number|null;totalCostMinor:number|null;costingStatus:string;receivedAt:string;recordedBy:string};
export function fetchProcurement(facilityId:string,token:string) {
  return authFetch<Procurement[]>(`/api/finance/overview/procurement?facilityId=${facilityId}`,token);
}
export type MonthlyTrend = {month:string;collectedMinor:number;expensesMinor:number;balanceMinor:number};
export type RecentTransaction = {source:string;id:string;reference:string;department:string|null;amountMinor:number;occurredAt:string};
export function fetchFinancialTrend(facilityId:string,from:string,to:string,token:string){
 const query=new URLSearchParams({facilityId,from,to});return authFetch<MonthlyTrend[]>(`/api/finance/overview/trend?${query}`,token);
}
export function fetchRecentFinancialTransactions(facilityId:string,token:string){return authFetch<RecentTransaction[]>(`/api/finance/overview/recent?facilityId=${facilityId}`,token);}
export function fetchPendingProcurement(facilityId:string,offset:number,token:string,includeCosted=false) {
  const query=new URLSearchParams({facilityId,limit:'50',offset:String(offset)});
  if(!includeCosted) query.set('status','PENDING_COST');
  return authFetch<Procurement[]>(`/api/finance/overview/procurement?${query}`,token);
}
export function correctProcurementCost(id:string,unitPurchaseCostMinor:number,reason:string,token:string) {
  return authFetch<{procurementId:string;unitPurchaseCostMinor:number;totalCostMinor:number;costingStatus:string}>(
    `/api/finance/overview/procurement/${id}/cost`,token,
    {method:'PUT',body:JSON.stringify({unitPurchaseCostMinor,reason})});
}
export type CostChange = {previousUnitCostMinor:number|null;correctedUnitCostMinor:number;previousTotalCostMinor:number|null;correctedTotalCostMinor:number;reason:string;correctedBy:string;correctedAt:string};
export function fetchCostHistory(id:string,token:string) {
  return authFetch<CostChange[]>(`/api/finance/overview/procurement/${id}/cost-history`,token);
}
export type FinancialTransaction = {source:string;id:string;reference:string;title:string;department:string|null;amountMinor:number;occurredAt:string};
export function fetchFinancialTransactions(facilityId:string,from:string,to:string,department:string|null,offset:number,token:string){
  const query=new URLSearchParams({facilityId,from,to,limit:'50',offset:String(offset)});
  if(department)query.set('department',department);
  return authFetch<FinancialTransaction[]>(`/api/finance/overview/transactions?${query}`,token);
}
export type ClinicPerformance = {clinicalDepartmentId:string|null;clinicName:string;billedMinor:number;collectedMinor:number;revenueTransactions:number};
export function fetchClinicPerformance(facilityId:string,from:string,to:string,token:string){
  const query=new URLSearchParams({facilityId,from,to});
  return authFetch<ClinicPerformance[]>(`/api/finance/overview/clinics?${query}`,token);
}
export type MonthReport = {month:string;collectedRevenueMinor:number;expenditureMinor:number;provisionalBalanceMinor:number;taxStatus:string;finalizedNetProfitMinor:number|null;status:string;pendingCosts:number;unclassifiedRevenue:number;unassignedHistoricalExpenses:number;pendingAdjustments:number;appliedRefundsMinor:number;reconciliationStatus:string};
export type MonthReview = {id:string;reviewedBy:string;reviewedAt:string;pendingCosts:number;unclassifiedRevenue:number;unassignedExpenses:number;unresolvedAdjustments:number;note:string};
export function fetchFinancialMonths(facilityId:string,year:number,token:string){
 const query=new URLSearchParams({facilityId,year:String(year)});
 return authFetch<MonthReport[]>(`/api/finance/months?${query}`,token);
}
export function fetchFinancialMonthReviews(facilityId:string,month:string,token:string){
 return authFetch<MonthReview[]>(`/api/finance/months/${month}/reviews?facilityId=${facilityId}`,token);
}
export function reviewFinancialMonth(facilityId:string,month:string,note:string,token:string){
 return authFetch<{reviewId:string;report:MonthReport}>(`/api/finance/months/${month}/reviews`,token,{method:'POST',body:JSON.stringify({facilityId,note})});
}
export type CatalogueMapping = {serviceItemId:string;code:string;name:string;category:string;department:string|null;override:boolean};
export type InvoiceLineMapping = {invoiceLineId:string;invoiceNumber:string;itemName:string;department:string|null;billedMinor:number;createdAt:string};
export function fetchFinancialMappings(search:string,department:string,unclassified:boolean,offset:number,token:string){
 const query=new URLSearchParams({search,unclassified:String(unclassified),limit:'50',offset:String(offset)});
 if(department)query.set('department',department);
 return authFetch<CatalogueMapping[]>(`/api/finance/overview/mappings?${query}`,token);
}
export function saveFinancialMapping(serviceItemId:string,department:string,reason:string,token:string){
 return authFetch<CatalogueMapping>(`/api/finance/overview/mappings/${serviceItemId}`,token,
 {method:'PUT',body:JSON.stringify({serviceItemId,department,reason})});
}
export function fetchInvoiceLineMappings(facilityId:string,search:string,unclassified:boolean,offset:number,token:string){
 const query=new URLSearchParams({facilityId,search,unclassified:String(unclassified),limit:'50',offset:String(offset)});
 return authFetch<InvoiceLineMapping[]>(`/api/finance/overview/invoice-lines?${query}`,token);
}
export function correctInvoiceLineDepartment(id:string,department:string,reason:string,token:string){
 return authFetch<void>(`/api/finance/overview/invoice-lines/${id}/department`,token,
 {method:'PUT',body:JSON.stringify({department,reason})});
}
export type ReconciliationKind = 'MISSING_FACILITY'|'DEPARTMENT_REVIEW'|'UNCLASSIFIED_LINE'|'PENDING_COST'|'DISCREPANCY';
export type ReconciliationIssue = {kind:ReconciliationKind;id:string;relatedId:string|null;facilityId:string|null;reference:string|null;description:string;department:string|null;amountMinor:number|null;financialDate:string};
export type ExpenseCorrectionHistory = {id:string;expenseId:string;previousFacilityId:string|null;correctedFacilityId:string;previousDepartment:string|null;correctedDepartment:string;reason:string;correctedBy:string;correctedAt:string};
export function fetchReconciliationCounts(facilityId:string,token:string){
 return authFetch<Partial<Record<ReconciliationKind,number>>>(`/api/finance/reconciliation/counts?facilityId=${facilityId}`,token);
}
export function fetchReconciliationIssues(kind:ReconciliationKind,facilityId:string|null,offset:number,token:string){
 const query=new URLSearchParams({kind,limit:'50',offset:String(offset)});
 if(facilityId) query.set('facilityId',facilityId);
 return authFetch<ReconciliationIssue[]>(`/api/finance/reconciliation?${query}`,token);
}
export function fetchExpenseCorrectionHistory(id:string,token:string){
 return authFetch<ExpenseCorrectionHistory[]>(`/api/finance/reconciliation/expenses/${id}/history`,token);
}
export type DepartmentCorrectionHistory = {previousDepartment:string|null;correctedDepartment:string;reason:string;correctedBy:string;correctedAt:string};
export function fetchDepartmentCorrectionHistory(id:string,token:string){
 return authFetch<DepartmentCorrectionHistory[]>(`/api/finance/overview/invoice-lines/${id}/department-history`,token);
}
export function correctHistoricalExpense(id:string,facilityId:string,department:string,reason:string,token:string){
 return authFetch<ExpenseCorrectionHistory>(`/api/finance/reconciliation/expenses/${id}`,token,
  {method:'PUT',body:JSON.stringify({facilityId,department,reason})});
}
export function reviewFinancialDiscrepancy(expenseId:string,receiptId:string,decision:'FALSE_POSITIVE'|'CONFIRMED_DUPLICATE',reason:string,token:string){
 return authFetch<void>(`/api/finance/reconciliation/discrepancies/${expenseId}/${receiptId}/review`,token,
  {method:'POST',body:JSON.stringify({decision,reason})});
}
export type DiscrepancyReview = {decision:string;reason:string;reviewedBy:string;reviewedAt:string};
export function fetchDiscrepancyHistory(expenseId:string,receiptId:string,token:string){
 return authFetch<DiscrepancyReview[]>(`/api/finance/reconciliation/discrepancies/${expenseId}/${receiptId}/review`,token);
}
export type FinancialExportType = 'DEPARTMENT_REVENUE'|'DEPARTMENT_EXPENSE'|'PHARMACY_PROCUREMENT'|'LABORATORY_PROCUREMENT'|'GENERAL_EXPENSE'|'PROFIT_LOSS'|'MONTHLY_REPORTS';
export async function downloadFinancialExport(facilityId:string,from:string,to:string,type:FinancialExportType,format:'csv'|'xlsx',department:string|null,token:string){
 const query=new URLSearchParams({facilityId,from,to,type,format});if(department)query.set('department',department);
 const response=await fetch(`/api/finance/exports?${query}`,{headers:{Authorization:`Bearer ${token}`},credentials:'include'});
 if(!response.ok)throw new Error(`Export failed: ${response.status}`);
 const blob=await response.blob();const url=URL.createObjectURL(blob);
 const anchor=document.createElement('a');anchor.href=url;anchor.download=`adags-finance-${type.toLowerCase()}-${from}-${to}.${format}`;
 document.body.append(anchor);anchor.click();anchor.remove();URL.revokeObjectURL(url);
}
