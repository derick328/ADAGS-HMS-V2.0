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
