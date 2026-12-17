import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { StockPage } from './StockPage';

const requestAdjustment = vi.hoisted(() => vi.fn(async () => ({ id: 'request-1' })));
vi.mock('../../shared/auth/AuthProvider', () => ({ useAuth: () => ({ accessToken: 'token' }) }));
vi.mock('../../shared/auth/usePermission', () => ({ usePermission: (code: string) => code === 'STOCK_ADJUST_REQUEST' }));
vi.mock('../../shared/api/stockAdjustments', () => ({ requestStockAdjustment: requestAdjustment }));
vi.mock('../../shared/api/stockReports', () => ({ fetchCurrentStock: async () => [
  { itemId: 'item-1', itemName: 'Amoxicillin', itemCode: 'AMX', batchId: 'batch-1', batchNumber: 'B1',
    storeId: 'store-1', storeName: 'Main pharmacy', quantity: 10, baseUnit: 'TABLET', stockStatus: 'ACTIVE' },
  { itemId: 'item-1', itemName: 'Amoxicillin', itemCode: 'AMX', batchId: 'batch-2', batchNumber: 'B2',
    storeId: 'store-1', storeName: 'Main pharmacy', quantity: 5, baseUnit: 'TABLET', stockStatus: 'ACTIVE' },
] }));

describe('current stock count request', () => {
  it('submits a desired total for admin approval without changing the displayed balance', async () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(<QueryClientProvider client={client}><StockPage /></QueryClientProvider>);
    fireEvent.click(await screen.findByRole('button', { name: 'Edit stock for Amoxicillin, batch B1' }));
    fireEvent.change(screen.getByLabelText('New total (TABLET)'), { target: { value: '12' } });
    fireEvent.change(screen.getByLabelText('Reason for change'), { target: { value: 'Physical count' } });
    fireEvent.click(screen.getByRole('button', { name: 'Submit for admin approval' }));
    await waitFor(() => expect(requestAdjustment).toHaveBeenCalledWith(expect.objectContaining({
      batchId: 'batch-1', type: 'PHYSICAL_COUNT', quantityDelta: -3,
      expectedQuantity: 10, expectedStoreTotal: 15, reason: 'Physical count',
    }), 'token'));
    expect(screen.getAllByText('15 TABLET').length).toBeGreaterThan(0);
  });
  it('requests admin approval before removing a batch from current stock', async () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(<QueryClientProvider client={client}><StockPage /></QueryClientProvider>);
    fireEvent.click(await screen.findByRole('button', { name: 'Delete stock for Amoxicillin, batch B1' }));
    fireEvent.change(screen.getByLabelText('Reason for change'), { target: { value: 'Duplicate entry' } });
    fireEvent.click(screen.getByRole('button', { name: 'Submit for admin approval' }));
    await waitFor(() => expect(requestAdjustment).toHaveBeenCalledWith(expect.objectContaining({
      batchId: 'batch-1', storeId: 'store-1', type: 'DELETE_BATCH', quantityDelta: -10,
      expectedQuantity: 10, expectedStoreTotal: 15, reason: 'Duplicate entry',
    }), 'token'));
    expect(screen.getAllByText('15 TABLET').length).toBeGreaterThan(0);
  });
});
