import { authFetch } from './client';

export interface LowStockAlert {
  itemId: string;
  itemCode: string;
  itemName: string;
  baseUnit: string;
  storeId: string;
  storeName: string;
  availableQuantity: number;
  referenceQuantity: number | null;
  minimumQuantity: number | null;
  effectiveMinimum: number;
  thirtyPercentLow: boolean;
  belowMinimum: boolean;
}

export interface ExpiringAlert {
  batchId: string;
  itemId: string;
  itemCode: string;
  itemName: string;
  baseUnit: string;
  storeId: string;
  storeName: string;
  batchNumber: string;
  expiryDate: string;
  availableQuantity: number;
}

export interface StockAlerts {
  lowStock: LowStockAlert[];
  expiringBatches: ExpiringAlert[];
}

export interface StockMinimum {
  reorderLevel: number;
  minimumQuantity: number | null;
  effectiveMinimum: number;
}

export function fetchStockAlerts(accessToken: string): Promise<StockAlerts> {
  return authFetch('/api/stock-alerts', accessToken);
}

export function setStockMinimum(itemId: string, storeId: string, minimumQuantity: number,
                                accessToken: string): Promise<void> {
  return authFetch('/api/stock-alerts/minimum', accessToken, {
    method: 'PUT', body: JSON.stringify({ itemId, storeId, minimumQuantity }),
  });
}

export function fetchStockMinimum(itemId: string, storeId: string, accessToken: string): Promise<StockMinimum> {
  return authFetch(`/api/stock-alerts/minimum?itemId=${encodeURIComponent(itemId)}&storeId=${encodeURIComponent(storeId)}`,
    accessToken);
}
