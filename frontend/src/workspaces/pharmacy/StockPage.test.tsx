import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { StockPage } from './StockPage';
import { fetchCurrentStock } from '../../shared/api/stockReports';

vi.mock('../../shared/auth/AuthProvider', () => ({ useAuth: () => ({ accessToken: 'test-token' }) }));
vi.mock('../../shared/auth/usePermission', () => ({ usePermission: () => false }));
vi.mock('../../shared/api/stockReports', () => ({
  fetchCurrentStock: vi.fn(async () => Array.from({ length: 16 }, (_, index) => ({
    itemId: `item-${index}`, itemCode: `DRG${index}`, itemName: `Medicine ${index + 1}`,
    batchId: `batch-${index}`, batchNumber: `B${index}`, expiryDate: '2030-12-01',
    storeId: 'store-1', storeName: 'Main store', quantity: index === 0 ? 25 : 10, availableQuantity: index === 0 ? 25 : 10,
    purchaseUnit: index === 0 ? 'PACK_10' : undefined, packageFactor: index === 0 ? 10 : undefined,
    baseUnit: 'TABLET', stockStatus: 'ACTIVE',
  }))),
  fetchUnpricedStock: async () => [{ itemId: 'unpriced-1', itemCode: 'DRG42', itemName: 'Unpriced medicine',
    strength: '10 mg', form: 'Tablet', baseUnit: 'TABLET', availableQuantity: 12 }],
}));

describe('current stock pagination', () => {
  it('filters unrelated stock and shows one row for separate cost entries of one batch', async () => {
    vi.mocked(fetchCurrentStock).mockResolvedValueOnce([
      ...['11111111-a', '22222222-b'].map((batchId) => ({
        itemId: 'azuma', itemCode: 'DRG0212', itemName: 'Azithromycin (Azuma)',
        batchId, batchNumber: '001', expiryDate: '2029-08-01', storeId: 'store-1',
        storeName: 'Main store', quantity: 10, availableQuantity: 10, baseUnit: 'TABLET', stockStatus: 'ACTIVE',
      })),
      { itemId: 'orodar', itemCode: 'DRG2049', itemName: 'Orodar', batchId: 'other', batchNumber: '0002',
        expiryDate: '2029-05-01', storeId: 'store-1', storeName: 'Main store', quantity: 4,
        availableQuantity: 4, baseUnit: 'TABLET', stockStatus: 'ACTIVE' },
    ] as Awaited<ReturnType<typeof fetchCurrentStock>>);
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(<QueryClientProvider client={client}><StockPage /></QueryClientProvider>);
    const table = await screen.findByRole('table', { name: 'Stock report' });
    await waitFor(() => expect(within(table).getAllByRole('row')).toHaveLength(3));
    fireEvent.change(screen.getByPlaceholderText('Name or code'), { target: { value: '  azuma  ' } });
    expect(within(table).getAllByRole('row')).toHaveLength(2);
    expect(within(table).queryByText('Orodar')).not.toBeInTheDocument();
    expect(within(table).getAllByText('20 TABLET').length).toBeGreaterThan(0);
    fireEvent.click(within(table).getByRole('button', { name: 'Show 2 entries' }));
    expect(within(table).getAllByRole('row')).toHaveLength(3);
    expect(within(table).getByText(/ID 11111111/)).toBeInTheDocument();
    expect(within(table).getByText(/ID 22222222/)).toBeInTheDocument();
  });
  it('shows 15 stock rows and pages the filtered rows', async () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(<QueryClientProvider client={client}><StockPage /></QueryClientProvider>);
    const table = await screen.findByRole('table', { name: 'Stock report' });
    await waitFor(() => expect(within(table).getAllByRole('row')).toHaveLength(16));
    expect(within(table).queryByText('Medicine 16')).not.toBeInTheDocument();
    fireEvent.click(within(screen.getByRole('navigation', { name: 'Current stock pages' })).getByRole('button', { name: 'Next' }));
    expect(within(table).getAllByRole('row')).toHaveLength(2);
    expect(within(table).getByText('Medicine 16')).toBeInTheDocument();
  });

  it('shows whole packages and loose units for an item in current stock', async () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(<QueryClientProvider client={client}><StockPage /></QueryClientProvider>);
    const section = await screen.findByRole('region', { name: 'Item package totals' });
    await waitFor(() => expect(within(section).getByText('PACK_10 = 10 TABLET')).toBeInTheDocument());
    expect(within(section).getByText('5 TABLET')).toBeInTheDocument();
    expect(within(section).getByText('25 TABLET')).toBeInTheDocument();
  });
});

describe('unpriced stock', () => {
  it('shows available stock without a CASH selling price', async () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(<QueryClientProvider client={client}><StockPage /></QueryClientProvider>);
    fireEvent.click(screen.getByRole('tab', { name: 'Unpriced stock' }));
    expect(await screen.findByText('Unpriced medicine')).toBeInTheDocument();
    expect(screen.getByText('12 TABLET')).toBeInTheDocument();
  });
});
