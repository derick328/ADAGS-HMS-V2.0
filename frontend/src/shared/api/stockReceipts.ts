import { authFetch, authFetchVoid } from './client';

export interface StockReceiptDraft {
  id: string;
  storeId: string;
  revision: number;
  updatedAt: string;
  formState: Record<string, unknown>;
}

export function fetchStockReceiptDrafts(storeId: string, token: string): Promise<StockReceiptDraft[]> {
  return authFetch(`/api/stock-receipts/drafts?storeId=${encodeURIComponent(storeId)}`, token);
}

export function fetchStockReceiptDraft(id: string, token: string): Promise<StockReceiptDraft> {
  return authFetch(`/api/stock-receipts/drafts/${id}`, token);
}

export function saveStockReceiptDraft(id: string, storeId: string, expectedRevision: number | null,
  formState: Record<string, unknown>, token: string): Promise<StockReceiptDraft> {
  return authFetch(`/api/stock-receipts/drafts/${id}`, token, {
    method: 'PUT', body: JSON.stringify({ storeId, expectedRevision, formState }),
  });
}

export function deleteStockReceiptDraft(id: string, token: string): Promise<void> {
  return authFetchVoid(`/api/stock-receipts/drafts/${id}`, token, { method: 'DELETE' });
}

export interface StockReceiptLineRequest {
  itemId: string;
  purchaseUnit: string;
  blistersPerPack?: number;
  unitsPerBlister?: number;
  orderedQuantity?: number;
  receivedQuantity: number;
  acceptedQuantity: number;
  rejectedQuantity: number;
  batchNumber: string;
  expiryDate: string;
  unitPurchaseCostMinor?: number;
  discrepancyReason?: string;
  notes?: string;
}

export interface StockReceiptRequest {
  supplierId: string;
  storeId: string;
  invoiceNumber: string;
  deliveryNoteNumber: string;
  invoiceDate: string;
  deliveryDate: string;
  notes?: string;
  idempotencyKey: string;
  lines: StockReceiptLineRequest[];
}

export interface StockReceiptLine {
  id: string;
  itemId: string;
  itemName: string;
  baseUnit: string;
  purchaseUnit: string;
  factor: number;
  blistersPerPack: number | null;
  unitsPerBlister: number | null;
  receivedQuantity: number;
  acceptedQuantity: number;
  rejectedQuantity: number;
  missingQuantity: number;
  acceptedBaseQuantity: number;
  rejectedBaseQuantity: number;
  receivedCostMinor: number | null;
  acceptedCostMinor: number | null;
  batchNumber: string;
  expiryDate: string;
  orderedQuantity: number | null;
  unitPurchaseCostMinor: number | null;
  discrepancyReason: string | null;
  notes: string | null;
}

export interface StockReceipt {
  id: string;
  receiptNumber: string;
  facilityId: string;
  storeId: string;
  supplierId: string;
  supplierName: string;
  receivedBy: string;
  receivedByName: string | null;
  invoiceNumber: string;
  deliveryNoteNumber: string;
  invoiceDate: string;
  deliveryDate: string;
  notes: string | null;
  totalReceivedCostMinor: number | null;
  totalAcceptedCostMinor: number | null;
  currencyCode: string;
  confirmedAt: string;
  revision: number;
  lines: StockReceiptLine[];
}

export function confirmStockReceipt(body: StockReceiptRequest, token: string): Promise<StockReceipt> {
  return authFetch('/api/stock-receipts', token, { method: 'POST', body: JSON.stringify(body) });
}

export function fetchStockReceipts(storeId: string, token: string): Promise<StockReceipt[]> {
  return authFetch(`/api/stock-receipts?storeId=${encodeURIComponent(storeId)}`, token);
}

export function fetchStockReceipt(id: string, token: string): Promise<StockReceipt> {
  return authFetch(`/api/stock-receipts/${id}`, token);
}

export function fetchStockReceiptForBatch(batchId: string, token: string): Promise<{ receipt: StockReceipt; lineId: string }> {
  return authFetch(`/api/stock-receipts/for-batch/${batchId}`, token);
}

export interface StockReceiptDetails {
  supplierId: string; invoiceNumber: string; deliveryNoteNumber: string;
  invoiceDate: string; deliveryDate: string; receiptNotes: string;
  batchNumber: string; expiryDate: string; discrepancyReason: string; lineNotes: string;
  orderedQuantity: number | null; unitPurchaseCostMinor: number | null;
  expectedRevision: number;
  amendmentReason: string;
}

export function amendStockReceiptDetails(receiptId: string, lineId: string,
  details: StockReceiptDetails, token: string): Promise<void> {
  return authFetchVoid(`/api/stock-receipts/${receiptId}/lines/${lineId}/details`, token,
    { method: 'PUT', body: JSON.stringify(details) });
}
