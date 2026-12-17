import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { StockDetailsEditor } from './StockDetailsEditor';

const amend = vi.hoisted(() => vi.fn(async () => undefined));
vi.mock('../../shared/auth/AuthProvider', () => ({ useAuth: () => ({ accessToken: 'token' }) }));
vi.mock('../../shared/api/suppliers', () => ({ fetchSuppliers: async () => [
  { id: 'supplier-1', name: 'Original', active: true },
  { id: 'supplier-2', name: 'New supplier', active: true },
], createSupplier: async () => ({ id: 'supplier-3', name: 'Created supplier', active: true }) }));
vi.mock('../../shared/api/stockReceipts', () => ({
  fetchStockReceiptForBatch: async () => ({ lineId: 'line-1', receipt: {
    id: 'receipt-1', receiptNumber: 'SR-1', revision: 2, supplierId: 'supplier-1',
    invoiceNumber: 'INV-1', deliveryNoteNumber: 'DN-1', invoiceDate: '2026-01-01',
    deliveryDate: '2026-01-02', notes: 'Original note', lines: [{
      id: 'line-1', itemName: 'Amoxicillin', purchaseUnit: 'PACK', batchNumber: 'B1',
      expiryDate: '2027-01-01', orderedQuantity: 4, receivedQuantity: 4,
      acceptedQuantity: 4, rejectedQuantity: 0, unitPurchaseCostMinor: 1000,
      discrepancyReason: null, notes: null,
    }],
  } }),
  amendStockReceiptDetails: amend,
}));

describe('stock receiving details editor', () => {
  it('sends supplier, delivery and batch corrections with a reason and revision', async () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(<QueryClientProvider client={client}><StockDetailsEditor batchId="batch-1" /></QueryClientProvider>);
    fireEvent.change(await screen.findByLabelText('Supplier'), { target: { value: 'supplier-2' } });
    fireEvent.change(screen.getByLabelText('Batch number'), { target: { value: 'B2' } });
    fireEvent.change(screen.getByLabelText('Reason for correction'), { target: { value: 'Supplier paperwork corrected' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save receiving details' }));
    await waitFor(() => expect(amend).toHaveBeenCalledWith('receipt-1', 'line-1',
      expect.objectContaining({ supplierId: 'supplier-2', batchNumber: 'B2',
        expectedRevision: 2, amendmentReason: 'Supplier paperwork corrected' }), 'token'));
  });
});
