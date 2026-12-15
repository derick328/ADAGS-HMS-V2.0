import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ResultConsumptionSection } from './ResultConsumptionSection';
import { fetchMyStore } from '../../shared/api/stores';
import { confirmLabConsumption, fetchLabAssociations, fetchLabConsumptionAttempt, fetchLabStock } from '../../shared/api/labInventory';

vi.mock('../../shared/auth/AuthProvider', () => ({ useAuth: () => ({ accessToken: 'token' }) }));
vi.mock('../../shared/api/stores', () => ({ fetchMyStore: vi.fn() }));
vi.mock('../../shared/api/labInventory', () => ({ fetchLabStock: vi.fn(), fetchLabAssociations: vi.fn(), fetchLabConsumptionAttempt: vi.fn(), confirmLabConsumption: vi.fn() }));
afterEach(() => { cleanup(); sessionStorage.clear(); vi.clearAllMocks(); });
beforeEach(() => {
  vi.mocked(fetchMyStore).mockResolvedValue({ id: 'lab-store' } as Awaited<ReturnType<typeof fetchMyStore>>);
  vi.mocked(fetchLabAssociations).mockResolvedValue([{ itemId:'antigen', testId:'test', testName:'Typhoid', defaultQuantity:1 }]);
  vi.mocked(fetchLabConsumptionAttempt).mockResolvedValue(null);
  vi.mocked(fetchLabStock).mockResolvedValue([
    {itemId:'antigen',itemCode:'A',itemName:'Antigen',category:'REAGENTS',unit:'TEST',minimumLevel:2,
      batchId:'batch-a',batchNumber:'A1',expiryDate:'2099-01-01',batchStatus:'ACTIVE',quantity:50,receivedAt:'2026-12-15T00:00:00Z'},
    {itemId:'gloves',itemCode:'G',itemName:'Gloves',category:'PROTECTIVE_EQUIPMENT',unit:'PAIR',minimumLevel:2,
      batchId:'batch-g',batchNumber:'G1',expiryDate:null,batchStatus:'ACTIVE',quantity:200,receivedAt:'2026-12-15T00:00:00Z'},
  ]);
});

function show() {
  render(<QueryClientProvider client={new QueryClient({defaultOptions:{queries:{retry:false}}})}>
    <ResultConsumptionSection labOrderId="order" specimenId="specimen" labTestId="test" />
  </QueryClientProvider>);
}

describe('optional laboratory consumption', () => {
  it('suggests an associated item without deducting until confirmation, and allows changing the quantity', async () => {
    vi.mocked(confirmLabConsumption).mockResolvedValue({id:'event'});
    show();
    const quantity=await screen.findByLabelText('Quantity used for Antigen');
    expect(quantity).toHaveValue(1);
    expect(confirmLabConsumption).not.toHaveBeenCalled();
    fireEvent.change(quantity,{target:{value:'2'}});
    fireEvent.click(screen.getByRole('button',{name:'Confirm Consumption'}));
    await waitFor(() => expect(confirmLabConsumption).toHaveBeenCalledWith(
      expect.objectContaining({category:'TEST',lines:[expect.objectContaining({itemId:'antigen',quantity:2})]}),'token'));
  });

  it('allows removing a suggestion and adding an unassociated item', async () => {
    show();
    await screen.findByText('Antigen');
    fireEvent.click(screen.getByRole('button',{name:'Remove'}));
    expect(screen.queryByLabelText('Quantity used for Antigen')).not.toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Add laboratory item'),{target:{value:'gloves'}});
    fireEvent.click(screen.getByRole('button',{name:'Add Item'}));
    expect(screen.getByLabelText('Quantity used for Gloves')).toBeInTheDocument();
    expect(confirmLabConsumption).not.toHaveBeenCalled();
  });
});
