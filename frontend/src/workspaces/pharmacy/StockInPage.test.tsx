import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { StockInPage } from './StockInPage';

const selection = vi.hoisted(() => ({ current: { id: 'medicine-1', name: 'Medicine 1',
  strength: '500 mg', form: 'tablet', unit: 'TABLET' } }));
const supplierFixture = vi.hoisted(() => ({ names: [] as { id: string; code: string; name: string }[] }));

vi.mock('../../shared/auth/AuthProvider', () => ({ useAuth: () => ({ accessToken: 'test-token' }) }));
vi.mock('../../shared/auth/useMe', () => ({ useMe: () => ({ data: { username: 'pharmacist' } }) }));
vi.mock('../../shared/api/stores', () => ({ fetchMyPharmacyStore: async () => ({ id: 'store-1', name: 'Main pharmacy' }) }));
vi.mock('../../shared/api/suppliers', () => ({
  fetchSuppliers: async () => [...supplierFixture.names],
  createSupplier: vi.fn(async ({ name }: { name: string }) => {
    const supplier = { id: 'supplier-1', code: 'SUP-ACME', name };
    supplierFixture.names.push(supplier);
    return supplier;
  }),
}));
vi.mock('../../shared/api/medicinePurchaseCost', () => ({ fetchMedicinePurchaseCost: async () => null }));
vi.mock('../../shared/api/medicinePackaging', () => ({ fetchMedicinePackaging: async (itemId: string) => itemId === 'medicine-syrup'
  ? [{ id: 'bottle-1', itemId, unit: 'BOTTLE_100', factor: 100, canSplit: true,
    version: 1, status: 'APPROVED' }]
  : [{ id: 'pack-1', itemId, unit: 'PACK_50', factor: 50, canSplit: true,
    version: 1, status: 'APPROVED', blistersPerPack: 5, unitsPerBlister: 10 }] }));
vi.mock('../../shared/components/Combobox', () => ({
  Combobox: ({ label, onSelect }: { label: string; onSelect: (value: unknown) => void }) =>
    <button type="button" onClick={() => onSelect(selection.current)}>{label}</button>,
}));

describe('pharmacy stock in pack counts', () => {
  it('saves a typed supplier immediately and makes it available on a later visit', async () => {
    supplierFixture.names = [];
    const firstClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const firstVisit = render(<QueryClientProvider client={firstClient}><StockInPage /></QueryClientProvider>);

    expect(screen.getByLabelText('Supplier')).toHaveValue('');
    fireEvent.change(screen.getByLabelText('New supplier name'), { target: { value: 'Acme Medical' } });
    fireEvent.click(screen.getByRole('button', { name: 'Add supplier to list' }));
    await waitFor(() => expect(screen.getByLabelText('Supplier')).toHaveValue('supplier-1'));
    expect(screen.getByRole('option', { name: 'Acme Medical' })).toBeInTheDocument();

    firstVisit.unmount();
    const laterClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(<QueryClientProvider client={laterClient}><StockInPage /></QueryClientProvider>);
    await waitFor(() => expect(screen.getByRole('option', { name: 'Acme Medical' })).toBeInTheDocument());
    fireEvent.change(screen.getByLabelText('Supplier'), { target: { value: 'supplier-1' } });
    expect(screen.getByLabelText('Supplier')).toHaveValue('supplier-1');
  });

  it('shows blister and pill fields for the selected medicine pack and calculates accepted units', async () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(<QueryClientProvider client={client}><StockInPage /></QueryClientProvider>);

    const medicine = screen.getByRole('heading', { name: 'Medicine 1' }).closest('.stock-in-line');
    expect(medicine).not.toBeNull();
    fireEvent.click(within(medicine as HTMLElement).getByRole('button', { name: 'Medicine' }));
    await waitFor(() => expect(within(medicine as HTMLElement).getByLabelText('Purchase unit')).toHaveTextContent('PACK_50'));
    fireEvent.change(within(medicine as HTMLElement).getByLabelText('Purchase unit'), { target: { value: 'PACK_50' } });

    expect(within(medicine as HTMLElement).getByLabelText('Blisters per pack')).toHaveValue(5);
    expect(within(medicine as HTMLElement).getByLabelText('Pills per blister (TABLET)')).toHaveValue(10);
    fireEvent.change(within(medicine as HTMLElement).getByLabelText('Accepted'), { target: { value: '2' } });
    expect(within(medicine as HTMLElement).getByText(/100 TABLET/)).toBeInTheDocument();
    expect(within(medicine as HTMLElement).getByText(/10 blisters/)).toBeInTheDocument();
  });

  it('requires an explicit bottle selection for liquid stock', async () => {
    selection.current = { id: 'medicine-syrup', name: 'Syrup', strength: '100 mg', form: 'SYRUP', unit: 'ML' };
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(<QueryClientProvider client={client}><StockInPage /></QueryClientProvider>);
    const medicine = screen.getByRole('heading', { name: 'Medicine 1' }).closest('.stock-in-line') as HTMLElement;
    fireEvent.click(within(medicine).getByRole('button', { name: 'Medicine' }));
    expect(within(medicine).getByLabelText('Purchase unit')).toHaveValue('');
    expect(within(medicine).getByText('Select the approved bottle package to count this stock as bottles.')).toBeInTheDocument();
    await waitFor(() => expect(within(medicine).getByLabelText('Purchase unit')).toHaveTextContent('BOTTLE_100'));
    fireEvent.change(within(medicine).getByLabelText('Purchase unit'), { target: { value: 'BOTTLE_100' } });
    expect(within(medicine).getByLabelText('Purchase unit')).toHaveValue('BOTTLE_100');
    selection.current = { id: 'medicine-1', name: 'Medicine 1', strength: '500 mg', form: 'tablet', unit: 'TABLET' };
  });
});
