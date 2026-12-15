import { authFetch } from './client';

export interface LabStockRow {
  itemId: string; itemCode: string; itemName: string; category: string; unit: string;
  minimumLevel: number; batchId: string | null; batchNumber: string | null; expiryDate: string | null;
  batchStatus: string | null; quantity: number; receivedAt: string | null;
}
export interface LabItemAssociation {
  itemId: string; testId: string; testName: string; defaultQuantity: number | null;
}
export interface LabConsumptionLine { itemId: string; batchId: string; quantity: number; note?: string; }
export interface LabConsumptionCommand {
  idempotencyKey: string; storeId: string; labOrderId?: string; specimenId?: string;
  category: 'TEST' | 'GENERAL' | 'WASTAGE' | 'NONE_USED'; reason?: string;
  lines: LabConsumptionLine[];
}
export interface LabHistoryRow {
  occurredAt: string; eventId: string; category: string; itemName: string | null;
  itemCode: string | null; batchNumber: string | null; quantity: number | null;
  unit: string | null; testName: string | null; labOrderId: string | null;
  actorId: string; reason: string | null; note: string | null;
  movementId: string | null; remainingQuantity: number | null;
}
export interface LabItemProfile {
  itemId: string; code: string; name: string; category: string; description: string | null;
  baseUnit: string; receivingUnit: string; baseUnitsPerPackage: number;
  minimumStockLevel: number; storageRequirements: string | null; active: boolean;
}
export interface LabItemInput {
  code: string; name: string; category: string; baseUnit: string;
}
export interface LabReceiptInput {
  idempotencyKey: string; storeId: string; source: string; sourceName: string;
  supplierId?: string; deliveryNoteNumber?: string; receivedDate: string; notes?: string;
  lines: { itemId: string; quantity: number; receivingUnit: string; batchNumber?: string;
    expiryDate?: string | null; unitPurchaseCostMinor?: number | null; notes?: string }[];
}
export const fetchLabItems = (storeId: string, token: string): Promise<LabItemProfile[]> =>
  authFetch(`/api/lab-inventory/items?storeId=${storeId}`, token);
export interface LabRequestItem {id:string;code:string;name:string;unit:string}
export const searchLabRequestItems = (storeId:string,q:string,token:string):Promise<LabRequestItem[]> =>
  authFetch(`/api/lab-inventory/request-items?storeId=${storeId}&q=${encodeURIComponent(q)}`,token);
export const createLabItem = (storeId: string, input: LabItemInput, token: string): Promise<LabItemProfile> =>
  authFetch(`/api/lab-inventory/items?storeId=${storeId}`, token, { method: 'POST', body: JSON.stringify(input) });
export type LabItemProfileUpdate = Pick<LabItemProfile, 'description' | 'receivingUnit' | 'baseUnitsPerPackage' | 'minimumStockLevel' | 'storageRequirements'>;
export const updateLabItemProfile = (storeId: string, itemId: string, input: LabItemProfileUpdate, token: string): Promise<LabItemProfile> =>
  authFetch(`/api/lab-inventory/items/${itemId}/profile?storeId=${storeId}`, token, { method: 'PUT', body: JSON.stringify(input) });
export const confirmLabReceipt = (input: LabReceiptInput, token: string): Promise<{ receiptId: string; receiptNumber: string }> =>
  authFetch('/api/lab-inventory/receipts', token, { method: 'POST', body: JSON.stringify(input) });

export const fetchLabStock = (storeId: string, token: string): Promise<LabStockRow[]> =>
  authFetch(`/api/lab-inventory/stock?storeId=${storeId}`, token);
export const fetchLabAlerts = (storeId:string,token:string):Promise<{lowStock:{itemId:string;itemName:string;availableQuantity:number;effectiveMinimum:number}[];
  expiringBatches:{batchId:string;itemName:string;batchNumber:string;expiryDate:string}[]}> =>
  authFetch(`/api/lab-inventory/alerts?storeId=${storeId}`,token);
export const fetchLabAssociations = (storeId: string, testId: string, token: string): Promise<LabItemAssociation[]> =>
  authFetch(`/api/lab-inventory/associations?storeId=${storeId}&testId=${testId}`, token);
export const replaceLabAssociations = (storeId: string, itemId: string,
  input: { testId: string; defaultQuantity: number | null }[], token: string): Promise<LabItemAssociation[]> =>
  authFetch(`/api/lab-inventory/items/${itemId}/associations?storeId=${storeId}`, token,
    { method: 'PUT', body: JSON.stringify(input) });
export const fetchLabItemAssociations = (storeId: string, itemId: string, token: string): Promise<LabItemAssociation[]> =>
  authFetch(`/api/lab-inventory/items/${itemId}/associations?storeId=${storeId}`, token);
export const confirmLabConsumption = (input: LabConsumptionCommand, token: string): Promise<{ id: string }> =>
  authFetch('/api/lab-inventory/consumption', token, { method: 'POST', body: JSON.stringify(input) });
export const fetchLabConsumption = (storeId: string, token: string): Promise<LabHistoryRow[]> =>
  authFetch(`/api/lab-inventory/consumption?storeId=${storeId}`, token);
export const fetchLabConsumptionAttempt = (storeId:string,specimenId:string,token:string):Promise<{eventId:string;category:string}|null> =>
  authFetch(`/api/lab-inventory/consumption/attempt?storeId=${storeId}&specimenId=${specimenId}`,token);

export interface LabInventoryReport {
  consumption: {occurredAt:string;itemName:string;batchNumber:string;quantity:number;unit:string;category:string;
    testName:string|null;technician:string;orderReference:string|null;reason:string|null;estimatedCostMinor:number|null}[];
  receipts: {receivedAt:string;receiptNumber:string;source:string|null;itemName:string;batchNumber:string;
    quantity:number;unit:string;costMinor:number|null}[];
  testCoverage: {testName:string;recorded:number;noneUsed:number;unrecorded:number}[];
  discrepancies:{receivedAt:string;requestId:string;releasedQuantity:number;receivedQuantity:number;note:string}[];
  requests:{requestedAt:string;requestId:string;itemName:string;requestedQuantity:number;issuedQuantity:number;receivedQuantity:number;status:string}[];
  adjustmentRows:{requestedAt:string;batchNumber:string;itemName:string;type:string;quantityDelta:number;reason:string;status:string}[];
  stockRequests:number;adjustments:number;totalReceiptCostMinor:number|null;costsComplete:boolean;
}
export const fetchAdminLabStores = (token:string):Promise<{id:string;name:string;facilityId:string}[]> =>
  authFetch('/api/lab-inventory/admin/stores',token);
export const fetchAdminLabReport = (storeId:string,from:string,to:string,token:string):Promise<LabInventoryReport> =>
  authFetch(`/api/lab-inventory/admin/report?storeId=${storeId}&from=${from}&to=${to}`,token);
export async function exportAdminLabReport(storeId:string,from:string,to:string,token:string):Promise<Blob> {
  const response=await fetch(`/api/lab-inventory/admin/export?storeId=${storeId}&from=${from}&to=${to}`,
    {credentials:'include',headers:{Authorization:`Bearer ${token}`}});
  if(!response.ok) throw new Error('Could not export laboratory inventory report');
  return response.blob();
}
