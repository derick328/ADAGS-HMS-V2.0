import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { MemoryRouter } from 'react-router-dom';
import { PricingPage } from './PricingPage';
import { archiveCatalogItem, createCatalogItem, deactivateSelectedCatalogItems, searchCatalogItems, updateCatalogItem } from '../../shared/api/catalogImport';
import { fetchUnpricedStock } from '../../shared/api/stockReports';

vi.mock('../../shared/auth/AuthProvider', () => ({ useAuth: () => ({ accessToken: 'test-token' }) }));
vi.mock('../../shared/auth/usePermission', () => ({ usePermission: () => true }));
vi.mock('../../shared/auth/useMe', () => ({ useMe: () => ({ data: { username: 'admin' } }) }));
vi.mock('../../shared/api/pricing', () => ({
  fetchPendingPharmacyItemProposals: vi.fn().mockResolvedValue([]), reviewPharmacyItemProposal: vi.fn(),
}));
vi.mock('../../shared/api/medicinePackaging', () => ({
  fetchPendingMedicinePackaging: vi.fn().mockResolvedValue([]), approveMedicinePackaging: vi.fn(), rejectMedicinePackaging: vi.fn(),
}));
vi.mock('../../shared/api/stockReports', () => ({ fetchUnpricedStock: vi.fn().mockResolvedValue([
  { itemCode: 'DRG42', availableQuantity: 6, baseUnit: 'TABLET' },
]) }));
vi.mock('../../shared/api/catalogImport', async importOriginal => ({
  ...await importOriginal<typeof import('../../shared/api/catalogImport')>(),
  searchCatalogItems: vi.fn(), listCatalogImports: vi.fn().mockResolvedValue([]),
  createCatalogItem: vi.fn().mockResolvedValue({ id: 'new', itemCode: 123, productCode: 'LAB0123' }),
  updateCatalogItem: vi.fn().mockResolvedValue(undefined),
  deactivateSelectedCatalogItems: vi.fn().mockResolvedValue({ deactivatedCount: 2 }),
  archiveCatalogItem: vi.fn().mockResolvedValue(undefined),
}));

function renderPage() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  render(<MemoryRouter><QueryClientProvider client={client}><PricingPage /></QueryClientProvider></MemoryRouter>);
}

const item = { id: 'item-1', code: 'LAB0001', originalCode: 'LAB0001', itemCode: 1,
  name: 'Original test', type: 'LABORATORY', billingCategory: 'DIAGNOSTIC_EXAMINATIONS',
  classification: 'Chemistry', currentCashPriceMinor: null, currencyCode: 'TZS', isActive: true };

describe('admin catalogue items', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(searchCatalogItems).mockResolvedValue({ page: 0, pageSize: 50, totalCount: 1, items: [item] });
  });

  it('creates an unpriced item when the optional price is blank', async () => {
    renderPage();
    fireEvent.click(await screen.findByRole('button', { name: /add.*item/i }));
    fireEvent.change(screen.getByLabelText('Product name'), { target: { value: 'New test' } });
    expect(screen.getByLabelText('CASH price (TZS, optional)')).not.toBeRequired();
    fireEvent.click(screen.getByRole('button', { name: 'Create item' }));
    await waitFor(() => expect(createCatalogItem).toHaveBeenCalledWith(expect.objectContaining({
      name: 'New test', priceMinor: null,
    }), 'test-token'));
  });

  it('filters the catalogue to items without an assigned CASH price', async () => {
    renderPage();
    fireEvent.click(await screen.findByLabelText('Unassigned CASH price only'));
    await waitFor(() => expect(searchCatalogItems).toHaveBeenCalledWith(
      expect.objectContaining({ unpricedOnly: true, page: 0 }), 'test-token'));
  });

  it('shows stocked pharmacy items with missing CASH prices and their available quantity', async () => {
    vi.mocked(searchCatalogItems).mockResolvedValue({ page: 0, pageSize: 50, totalCount: 1, items: [{
      ...item, id: 'drug-1', code: 'DRG42', name: 'Test medicine', type: 'PHARMACY',
    }] });
    renderPage();
    fireEvent.click(await screen.findByLabelText('Pharmacy stock without CASH price'));
    await waitFor(() => expect(searchCatalogItems).toHaveBeenCalledWith(
      expect.objectContaining({ stockedUnpricedOnly: true, page: 0 }), 'test-token'));
    expect(await screen.findByText('6 TABLET')).toBeInTheDocument();
    expect(fetchUnpricedStock).toHaveBeenCalledWith('test-token');
  });

  it('opens an unpriced item and saves all editable fields with the original snapshot', async () => {
    renderPage();
    fireEvent.click(await screen.findByRole('button', { name: 'Edit' }));
    const dialog = within(screen.getByRole('dialog', { name: 'Edit catalogue item' }));
    fireEvent.change(dialog.getByLabelText('Product name'), { target: { value: 'Updated test' } });
    fireEvent.change(dialog.getByLabelText('Type'), { target: { value: 'RADIOLOGY' } });
    fireEvent.change(dialog.getByLabelText('Billing category'), { target: { value: 'OTHER_CHARGES' } });
    fireEvent.change(dialog.getByLabelText('Classification (optional)'), { target: { value: 'Imaging' } });
    fireEvent.change(dialog.getByLabelText('Status'), { target: { value: 'inactive' } });
    fireEvent.change(dialog.getByLabelText('CASH price (TZS, optional)'), { target: { value: '1500' } });
    fireEvent.click(dialog.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(updateCatalogItem).toHaveBeenCalledWith('item-1', {
      name: 'Original test', type: 'LABORATORY', billingCategory: 'DIAGNOSTIC_EXAMINATIONS',
      classification: 'Chemistry', isActive: true, priceMinor: null,
    }, { name: 'Updated test', type: 'RADIOLOGY', billingCategory: 'OTHER_CHARGES',
      classification: 'Imaging', isActive: false, priceMinor: 1500 }, 'test-token'));
  });

  it('deactivates checked catalogue items together', async () => {
    vi.mocked(searchCatalogItems).mockResolvedValue({ page: 0, pageSize: 50, totalCount: 2,
      items: [item, { ...item, id: 'item-2', name: 'Second test' }] });
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(true);
    renderPage();
    fireEvent.click(await screen.findByLabelText('Select all active items on this page'));
    fireEvent.click(screen.getByRole('button', { name: 'Deactivate selected (2)' }));
    await waitFor(() => expect(deactivateSelectedCatalogItems).toHaveBeenCalledWith(['item-1', 'item-2'], 'test-token'));
    confirm.mockRestore();
  });
  it('deletes an inactive item from the catalogue after confirmation', async () => {
    let archived = false;
    vi.mocked(searchCatalogItems).mockImplementation(async () => archived
      ? { page: 0, pageSize: 50, totalCount: 0, items: [] }
      : { page: 0, pageSize: 50, totalCount: 1, items: [{ ...item, isActive: false }] });
    vi.mocked(archiveCatalogItem).mockImplementationOnce(async () => { archived = true; });
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(true);
    renderPage();
    fireEvent.click(await screen.findByLabelText('Active only'));
    fireEvent.click(await screen.findByRole('button', { name: 'Delete' }));
    await waitFor(() => expect(archiveCatalogItem).toHaveBeenCalledWith('item-1', 'test-token'));
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Delete' })).not.toBeInTheDocument());
    confirm.mockRestore();
  });
});
