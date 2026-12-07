import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';
import { DashboardPage } from './DashboardPage';

vi.mock('../../shared/auth/AuthProvider', () => ({ useAuth: () => ({ accessToken: 'test-token' }) }));
vi.mock('../../shared/auth/usePermission', () => ({ usePermission: () => true }));
vi.mock('../../shared/api/prescriptions', () => ({ fetchPrescriptionQueue: async () => [] }));
vi.mock('../../shared/api/stockAlerts', () => ({ fetchStockAlerts: async () => ({
  lowStock: [{ itemId: 'item-1', itemCode: 'DRG1', itemName: 'Amoxicillin', baseUnit: 'TABLET', storeId: 'store-1',
    storeName: 'Main pharmacy', availableQuantity: 300, referenceQuantity: 1000,
    minimumQuantity: 250, effectiveMinimum: 250, thirtyPercentLow: true, belowMinimum: false }],
  expiringBatches: [{ batchId: 'batch-2', itemId: 'item-2', itemCode: 'DRG2',
    itemName: 'Ibuprofen', baseUnit: 'TABLET', storeId: 'store-1', storeName: 'Main pharmacy', batchNumber: 'LOT-2',
    expiryDate: '2030-03-01', availableQuantity: 20 }],
}) }));
vi.mock('../../shared/components/QueueShell', () => ({ QueueShell: () => <div>Prescription queue</div> }));

describe('pharmacy dashboard stock notifications', () => {
  it('shows low-stock and upcoming-expiry details with a link to Stock', async () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(<MemoryRouter><QueryClientProvider client={client}><DashboardPage /></QueryClientProvider></MemoryRouter>);

    expect((await screen.findByText('Low stock: Amoxicillin')).closest('p')).toHaveTextContent('300 TABLET available');
    expect(screen.getByText('Expiring soon: Ibuprofen').closest('p')).toHaveTextContent('LOT-2');
    expect(screen.getByRole('link', { name: 'Open Stock' })).toHaveAttribute('href', '/pharmacy/stock');
  });
});
