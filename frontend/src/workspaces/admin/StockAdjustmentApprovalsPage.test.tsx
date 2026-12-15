import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { StockAdjustmentApprovalsPage } from './StockAdjustmentApprovalsPage';

const review = vi.hoisted(() => vi.fn(async () => ({ status: 'APPROVED' })));
vi.mock('../../shared/auth/AuthProvider', () => ({ useAuth: () => ({ accessToken: 'token' }) }));
vi.mock('../../shared/auth/useMe', () => ({ useMe: () => ({ data: { userId: 'admin-1' } }) }));
vi.mock('../../shared/auth/usePermission', () => ({ usePermission: () => true }));
vi.mock('../../shared/api/stockReports', () => ({ fetchCurrentStock: async () => [{
  itemId: 'item-1', batchId: 'batch-1', batchNumber: 'B1', itemName: 'Amoxicillin',
  storeId: 'store-1', storeName: 'Main pharmacy', baseUnit: 'TABLET', quantity: 10,
}] }));
vi.mock('../../shared/api/stockAdjustments', () => ({
  fetchPendingStockAdjustments: async () => [{
    id: 'request-1', batchId: 'batch-1', storeId: 'store-1', requestedBy: 'pharmacist-1',
    requestedAt: '2026-12-09T08:00:00Z', quantityDelta: -3, expectedQuantity: 10, expectedStoreTotal: 15,
    reason: 'Physical count', status: 'PENDING',
  }], reviewStockAdjustment: review,
}));

describe('stock approval queue', () => {
  it('shows the proposed quantity and sends an approval', async () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(<QueryClientProvider client={client}><StockAdjustmentApprovalsPage /></QueryClientProvider>);
    expect(await screen.findByText('15 → 12 TABLET')).toBeInTheDocument();
    expect(screen.getByText('Physical count')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Approve' }));
    await waitFor(() => expect(review).toHaveBeenCalledWith('request-1', true, '', 'token'));
  });
});
