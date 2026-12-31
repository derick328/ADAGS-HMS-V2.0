import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, within, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { PharmacyItemsPage } from './PharmacyItemsPage';
import { searchItems } from '../../shared/api/items';
import { fetchMedicinePackagingCatalogue, proposeMedicinePackaging } from '../../shared/api/medicinePackaging';
import { ApiError } from '../../shared/api/client';
import { addCustomDosageForm } from '../../shared/api/dosageForms';
import { dosageForm, dosageFormLabel, isAutomaticForm } from '../doctor/prescriptionQuantity';

vi.mock('../../shared/auth/AuthProvider', () => ({ useAuth: () => ({ accessToken: 'test-token' }) }));
vi.mock('../../shared/auth/usePermission', () => ({ usePermission: () => true }));
vi.mock('../../shared/api/items', () => ({ searchItems: vi.fn() }));
vi.mock('../../shared/api/medicinePackaging', () => ({
  fetchMedicinePackaging: vi.fn().mockResolvedValue([]),
  fetchMedicinePackagingCatalogue: vi.fn().mockResolvedValue({ items: [], hasMore: false }),
  fetchPendingMedicinePackaging: vi.fn().mockResolvedValue([]),
  proposeMedicinePackaging: vi.fn().mockResolvedValue({}),
}));
vi.mock('../../shared/api/pharmacyItemProposals', () => ({
  proposeNewItem: vi.fn().mockResolvedValue({}),
  proposePriceChange: vi.fn().mockResolvedValue({}),
}));
vi.mock('../../shared/api/dosageForms', async () => {
  const { useQuery } = await import('@tanstack/react-query');
  return {
    useDosageFormCatalogue: () => useQuery({ queryKey: ['dosage-forms'], queryFn: async () => [] }),
    addCustomDosageForm: vi.fn().mockResolvedValue({ code: 'APPLICATOR', label: 'Applicator' }),
  };
});

it('adds a dosage form and offers it for new items and packaging', async () => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(<QueryClientProvider client={client}><PharmacyItemsPage /></QueryClientProvider>);
  fireEvent.click(screen.getByRole('tab', { name: 'Dosage forms' }));
  fireEvent.change(within(screen.getByRole('tabpanel')).getByLabelText('Dosage form name'),
    { target: { value: 'Applicator' } });
  fireEvent.click(within(screen.getByRole('tabpanel')).getByRole('button', { name: 'Add dosage form' }));
  await waitFor(() => expect(addCustomDosageForm).toHaveBeenCalledWith('Applicator', 'test-token'));
  await waitFor(() => expect(dosageForm('Applicator')).toBe('APPLICATOR'));
  expect(dosageFormLabel('APPLICATOR')).toBe('Applicator');
  expect(isAutomaticForm('APPLICATOR')).toBe(false);
  fireEvent.click(screen.getByRole('tab', { name: 'New item' }));
  expect(within(screen.getByRole('tabpanel')).getByRole('option', { name: 'Applicator' })).toBeInTheDocument();
  fireEvent.click(screen.getByRole('tab', { name: 'Packaging' }));
  expect(within(screen.getByRole('tabpanel')).getByRole('option', { name: 'Applicator' })).toBeInTheDocument();
});

describe('pharmacy medicine packaging', () => {
  it.each(['BOTTLE', 'VIAL', 'AMPOULE', 'TUBE', 'SACHET'] as const)(
    'offers %s as a package type and proposes a named package', async packageType => {
      vi.mocked(proposeMedicinePackaging).mockClear();
      vi.mocked(searchItems).mockResolvedValue([{ id: 'powder-1', name: 'Example powder', form: 'POWDER', unit: 'G',
        regulatorySchedule: 'PRESCRIPTION_ONLY', selectable: true }]);
      const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
      render(<QueryClientProvider client={client}><PharmacyItemsPage /></QueryClientProvider>);
      fireEvent.click(screen.getByRole('tab', { name: 'Packaging' }));
      const panel = screen.getByRole('tabpanel');
      fireEvent.change(within(panel).getByRole('combobox', { name: 'Medicine' }), { target: { value: 'Example' } });
      fireEvent.mouseDown(await within(panel).findByRole('option', { name: /Example powder/ }));
      for (const form of ['Effervescent Powder', 'Powder', 'Powder for Oral Solution']) {
        expect(within(panel).getByRole('option', { name: form })).toBeInTheDocument();
      }
      fireEvent.change(within(panel).getByLabelText('Package type'), { target: { value: packageType } });
      fireEvent.change(within(panel).getByLabelText('G per package'), { target: { value: '10' } });
      expect(within(panel).getByLabelText('Package name')).toHaveValue(`${packageType}_10`);
      fireEvent.click(within(panel).getByRole('button', { name: 'Save packaging' }));
      await waitFor(() => expect(proposeMedicinePackaging).toHaveBeenCalledWith('powder-1',
        expect.objectContaining({ unit: `${packageType}_10`, quantityInBaseUnits: 10 }), 'test-token'));
    },
  );

  it.each(['12.5', '0.5'])('accepts %s grams per Calamine package', async amount => {
    vi.mocked(searchItems).mockResolvedValue([{ id: 'calamine', name: 'Calamine lotion', form: 'LOTION', unit: 'G',
      regulatorySchedule: 'PRESCRIPTION_ONLY', selectable: true }]);
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(<QueryClientProvider client={client}><PharmacyItemsPage /></QueryClientProvider>);
    fireEvent.click(screen.getByRole('tab', { name: 'Packaging' }));
    const panel = screen.getByRole('tabpanel');
    fireEvent.change(within(panel).getByRole('combobox', { name: 'Medicine' }), { target: { value: 'Calamine' } });
    fireEvent.mouseDown(await within(panel).findByRole('option', { name: /Calamine lotion/ }));
    const input = within(panel).getByLabelText('G per package');
    expect(input).toHaveAttribute('step', 'any');
    fireEvent.change(within(panel).getByLabelText('Package name'), { target: { value: 'BOTTLE' } });
    fireEvent.change(input, { target: { value: amount } });
    fireEvent.click(within(panel).getByRole('button', { name: 'Save packaging' }));
    await waitFor(() => expect(proposeMedicinePackaging).toHaveBeenCalledWith('calamine',
      expect.objectContaining({ unit: 'BOTTLE', quantityInBaseUnits: Number(amount) }), 'test-token'));
  });

  it('saves dosage form and packaging together without approval', async () => {
    vi.mocked(proposeMedicinePackaging).mockClear();
    vi.mocked(searchItems).mockResolvedValue([{ id: 'medicine-1', name: 'Amoxicillin', form: '—', unit: 'unit',
      regulatorySchedule: 'PRESCRIPTION_ONLY', selectable: false }]);
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(<QueryClientProvider client={client}><PharmacyItemsPage /></QueryClientProvider>);
    expect(screen.queryByRole('tab', { name: 'Dosage form correction' })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('tab', { name: 'Packaging' }));
    const panel = screen.getByRole('tabpanel');
    fireEvent.change(within(panel).getByRole('combobox', { name: 'Medicine' }), { target: { value: 'Amox' } });
    fireEvent.mouseDown(await within(panel).findByRole('option', { name: /Amoxicillin/ }));
    fireEvent.change(within(panel).getByLabelText('Dosage form'), { target: { value: 'TABLET' } });
    for (const label of ['Tablet', 'Suspension', 'Oral Suspension']) {
      expect(within(panel).getByRole('option', { name: label })).toBeInTheDocument();
    }
    expect(within(panel).getByLabelText('Base inventory unit for selected form')).toHaveValue('TABLET');
    fireEvent.change(within(panel).getByLabelText('Blisters per pack'), { target: { value: '5' } });
    fireEvent.change(within(panel).getByLabelText('TABLET per blister'), { target: { value: '10' } });
    expect(within(panel).queryByLabelText('Reason and manufacturer specification')).not.toBeInTheDocument();
    fireEvent.click(within(panel).getByRole('button', { name: 'Save packaging' }));
    await waitFor(() => expect(proposeMedicinePackaging).toHaveBeenCalledWith('medicine-1',
      expect.objectContaining({ proposedForm: 'TABLET', proposedBaseUnit: 'TABLET',
        unit: 'PACK_50', quantityInBaseUnits: 50 }), 'test-token'));
  });

  it('sets tablet and suspension packaging defaults from the selected form', async () => {
    vi.mocked(searchItems).mockResolvedValue([{ id: 'medicine-1', name: 'Example medicine', form: '—', unit: 'unit',
      regulatorySchedule: 'PRESCRIPTION_ONLY', selectable: false }]);
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(<QueryClientProvider client={client}><PharmacyItemsPage /></QueryClientProvider>);
    fireEvent.click(screen.getByRole('tab', { name: 'Packaging' }));
    const panel = screen.getByRole('tabpanel');
    fireEvent.change(within(panel).getByRole('combobox', { name: 'Medicine' }), { target: { value: 'Example' } });
    fireEvent.mouseDown(await within(panel).findByRole('option', { name: /Example medicine/ }));
    fireEvent.change(within(panel).getByLabelText('Dosage form'), { target: { value: 'TABLET' } });
    expect(within(panel).getByLabelText('Base inventory unit for selected form')).toHaveValue('TABLET');
    expect(within(panel).getByLabelText('Package type')).toHaveValue('BLISTER_PACK');
    fireEvent.change(within(panel).getByLabelText('Dosage form'), { target: { value: 'ORAL_SUSPENSION' } });
    expect(within(panel).getByLabelText('Package type')).toHaveValue('OTHER');
    expect(within(panel).getByPlaceholderText('BOTTLE_100')).toBeInTheDocument();
  });

  it('offers countable forms and suggests their matching base unit', async () => {
    vi.mocked(searchItems).mockResolvedValue([{ id: 'supply-1', name: 'Bandage', form: '—', unit: 'unit',
      regulatorySchedule: 'PRESCRIPTION_ONLY', selectable: false }]);
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(<QueryClientProvider client={client}><PharmacyItemsPage /></QueryClientProvider>);
    fireEvent.click(screen.getByRole('tab', { name: 'Packaging' }));
    const panel = screen.getByRole('tabpanel');
    fireEvent.change(within(panel).getByRole('combobox', { name: 'Medicine' }), { target: { value: 'Bandage' } });
    fireEvent.mouseDown(await within(panel).findByRole('option', { name: /Bandage/ }));
    for (const form of ['Piece', 'Pair', 'Roll', 'Set', 'Pack']) {
      fireEvent.change(within(panel).getByLabelText('Dosage form'), { target: { value: form.toUpperCase() } });
      expect(within(panel).getByLabelText('Base inventory unit for selected form')).toHaveValue(form.toUpperCase());
    }
  });

  it('lists approved packaging and medicines with no approved package', async () => {
    const packaged = { id: 'medicine-1', code: 'MED-1', name: 'Amoxicillin', form: 'tablet', strength: '500 mg',
        baseUnit: 'tablet', active: true, packages: [{ id: 'pack-1', itemId: 'medicine-1', unit: 'PACK_50',
          factor: 50, canSplit: true, version: 1, status: 'APPROVED', blistersPerPack: 5, unitsPerBlister: 10 }] };
    const unpackaged = { id: 'medicine-2', code: 'MED-2', name: 'Paracetamol', form: 'tablet', strength: null,
      baseUnit: 'tablet', active: false, packages: [] };
    vi.mocked(fetchMedicinePackagingCatalogue).mockImplementation(async (_query, configuration) => ({
      items: configuration === 'CONFIGURED' ? [packaged] : configuration === 'UNCONFIGURED' ? [unpackaged] : [packaged, unpackaged],
      hasMore: false,
    }));
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(<QueryClientProvider client={client}><PharmacyItemsPage /></QueryClientProvider>);
    const panel = screen.getByRole('tabpanel');
    expect(within(panel).getByRole('heading', { name: 'Medicine packaging catalogue' })).toBeInTheDocument();
    const table = await within(panel).findByRole('table');
    expect(within(table).getByText('PACK_50')).toBeInTheDocument();
    const packagedRow = within(table).getByText('PACK_50').closest('tr') as HTMLElement;
    expect(within(packagedRow).getAllByRole('cell').slice(2).map((cell) => cell.textContent)).toEqual([
      'PACK_50', '5', '10', '50', 'Can split', 'Active', 'Edit',
    ]);
    expect(within(table).queryByText('No approved package')).not.toBeInTheDocument();
    fireEvent.change(within(panel).getByLabelText('Packaging status'), { target: { value: 'UNCONFIGURED' } });
    expect(await within(panel).findByText('No approved package')).toBeInTheDocument();
    expect(within(panel).queryByText('PACK_50')).not.toBeInTheDocument();
    fireEvent.change(within(panel).getByLabelText('Search by medicine name or code'), { target: { value: 'Amoxicillin' } });
    fireEvent.click(within(panel).getByRole('button', { name: 'Search' }));
    await waitFor(() => expect(fetchMedicinePackagingCatalogue).toHaveBeenCalledWith('Amoxicillin', 'ALL', 50, 0, 'test-token'));
  });

  it('prefills a configured package and saves its replacement', async () => {
    vi.mocked(fetchMedicinePackagingCatalogue).mockResolvedValue({ items: [{
      id: 'medicine-1', code: 'MED-1', name: 'Amoxicillin', form: 'tablet', strength: '500 mg',
      baseUnit: 'tablet', active: true, packages: [{ id: 'pack-1', itemId: 'medicine-1',
        unit: 'PACK_50', factor: 50, canSplit: true, version: 1, status: 'APPROVED',
        blistersPerPack: 5, unitsPerBlister: 10 }],
    }], hasMore: false });
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(<QueryClientProvider client={client}><PharmacyItemsPage /></QueryClientProvider>);
    fireEvent.click(await screen.findByRole('button', { name: 'Edit Amoxicillin PACK_50' }));
    const panel = screen.getByRole('tabpanel');
    expect(within(panel).getByRole('heading', { name: 'Edit Amoxicillin packaging' })).toBeInTheDocument();
    expect(within(panel).getByLabelText('Blisters per pack')).toHaveValue(5);
    expect(within(panel).getByLabelText('tablet per blister')).toHaveValue(10);
    fireEvent.change(within(panel).getByLabelText('Blisters per pack'), { target: { value: '6' } });
    fireEvent.click(within(panel).getByRole('button', { name: 'Save edited packaging' }));
    await waitFor(() => expect(proposeMedicinePackaging).toHaveBeenCalledWith('medicine-1',
      expect.objectContaining({ unit: 'PACK_60', quantityInBaseUnits: 60,
        replacesPackagingId: 'pack-1', blistersPerPack: 6, unitsPerBlister: 10 }), 'test-token'));
    expect(await screen.findByRole('status')).toHaveTextContent('Packaging updated and ready to use.');
    expect(screen.getByRole('tab', { name: 'Configured packaging' })).toHaveAttribute('aria-selected', 'true');
    expect(screen.queryByRole('button', { name: 'Save edited packaging' })).not.toBeInTheDocument();
  });

  it('searches all medicines from the configured default', async () => {
    vi.mocked(fetchMedicinePackagingCatalogue).mockResolvedValue({ items: [], hasMore: false });
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(<QueryClientProvider client={client}><PharmacyItemsPage /></QueryClientProvider>);
    const panel = screen.getByRole('tabpanel');
    await waitFor(() => expect(fetchMedicinePackagingCatalogue).toHaveBeenCalledWith('', 'CONFIGURED', 50, 0, 'test-token'));
    fireEvent.change(within(panel).getByLabelText('Search by medicine name or code'), { target: { value: 'Paracetamol' } });
    fireEvent.click(within(panel).getByRole('button', { name: 'Search' }));
    await waitFor(() => expect(fetchMedicinePackagingCatalogue).toHaveBeenCalledWith('Paracetamol', 'ALL', 50, 0, 'test-token'));
    expect(within(panel).getByLabelText('Packaging status')).toHaveValue('ALL');
  });

  it('shows blister and tablet counts and calculates units per pack', () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(<QueryClientProvider client={client}><PharmacyItemsPage /></QueryClientProvider>);
    fireEvent.click(screen.getByRole('tab', { name: 'Packaging' }));
    const panel = screen.getByRole('tabpanel');
    fireEvent.change(within(panel).getByLabelText('Blisters per pack'), { target: { value: '5' } });
    fireEvent.change(within(panel).getByLabelText('Tablets/capsules per blister'), { target: { value: '10' } });
    expect(within(panel).getByRole('status')).toHaveTextContent('5 blisters × 10');
    expect(within(panel).getByRole('status')).toHaveTextContent('50 units per pack');
    fireEvent.change(within(panel).getByLabelText('Package type'), { target: { value: 'OTHER' } });
    expect(within(panel).getByLabelText('Package name')).toBeInTheDocument();
    expect(within(panel).queryByLabelText('Blisters per pack')).not.toBeInTheDocument();
  });

  it('defaults syrup packaging to a bottle configuration', async () => {
    vi.mocked(searchItems).mockResolvedValue([{ id: 'medicine-syrup', name: 'Paracetamol syrup', form: 'SYRUP', unit: 'mL',
      regulatorySchedule: 'PRESCRIPTION_ONLY', selectable: true }]);
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(<QueryClientProvider client={client}><PharmacyItemsPage /></QueryClientProvider>);
    fireEvent.click(screen.getByRole('tab', { name: 'Packaging' }));
    const panel = screen.getByRole('tabpanel');
    fireEvent.change(within(panel).getByRole('combobox', { name: 'Medicine' }), { target: { value: 'Para' } });
    fireEvent.mouseDown(await within(panel).findByRole('option', { name: /Paracetamol syrup/ }));
    expect(within(panel).getByLabelText('Dosage form')).toHaveValue('SYRUP');
    expect(within(panel).getByLabelText('Package type')).toHaveValue('OTHER');
    expect(within(panel).getByPlaceholderText('BOTTLE_100')).toBeInTheDocument();
    expect(within(panel).getByLabelText('May dispense individual base units from this package')).not.toBeChecked();
    fireEvent.change(within(panel).getByLabelText('Package name'), { target: { value: 'BOTTLE_100' } });
    fireEvent.change(within(panel).getByLabelText('mL per package'), { target: { value: '100' } });
    fireEvent.click(within(panel).getByRole('button', { name: 'Save packaging' }));
    await waitFor(() => expect(proposeMedicinePackaging).toHaveBeenCalledWith('medicine-syrup',
      expect.objectContaining({ unit: 'BOTTLE_100', quantityInBaseUnits: 100 }), 'test-token'));
  });

  it.each([[5, 10], [1, 1]])('accepts a classified inactive medicine with %i blisters and %i units per blister', async (blisters, units) => {
    vi.mocked(searchItems).mockResolvedValue([{ id: 'medicine-1', name: 'Amoxicillin', form: 'TABLET', unit: 'tablet',
      regulatorySchedule: 'PRESCRIPTION_ONLY', selectable: false, unselectableReason: 'Not yet active in the catalogue.' }]);
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(<QueryClientProvider client={client}><PharmacyItemsPage /></QueryClientProvider>);
    fireEvent.click(screen.getByRole('tab', { name: 'Packaging' }));
    const panel = screen.getByRole('tabpanel');
    fireEvent.change(within(panel).getByRole('combobox', { name: 'Medicine' }), { target: { value: 'Amox' } });
    const medicine = await within(panel).findByRole('option', { name: /Amoxicillin/ });
    expect(medicine).not.toHaveAttribute('aria-disabled', 'true');
    fireEvent.mouseDown(medicine);
    expect(within(panel).getByText(/Selected medicine:/)).toHaveTextContent('Amoxicillin');
    fireEvent.change(within(panel).getByLabelText('Blisters per pack'), { target: { value: String(blisters) } });
    fireEvent.change(within(panel).getByLabelText('tablet per blister'), { target: { value: String(units) } });
    fireEvent.click(within(panel).getByRole('button', { name: 'Save packaging' }));
    await waitFor(() => expect(proposeMedicinePackaging).toHaveBeenCalledWith('medicine-1',
      expect.objectContaining({ unit: `PACK_${blisters * units}`, quantityInBaseUnits: blisters * units,
        blistersPerPack: blisters, unitsPerBlister: units }), 'test-token'));
  });

  it('shows the server reason when a packaging proposal is rejected', async () => {
    vi.mocked(searchItems).mockResolvedValue([{ id: 'medicine-1', name: 'Amoxicillin', form: 'TABLET', unit: 'tablet',
      regulatorySchedule: 'PRESCRIPTION_ONLY', selectable: true }]);
    vi.mocked(proposeMedicinePackaging).mockRejectedValueOnce(new ApiError(400,
      { detail: 'A proposal for PACK_1 is already awaiting approval' }));
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(<QueryClientProvider client={client}><PharmacyItemsPage /></QueryClientProvider>);
    fireEvent.click(screen.getByRole('tab', { name: 'Packaging' }));
    const panel = screen.getByRole('tabpanel');
    fireEvent.change(within(panel).getByRole('combobox', { name: 'Medicine' }), { target: { value: 'Amox' } });
    fireEvent.mouseDown(await within(panel).findByRole('option', { name: /Amoxicillin/ }));
    fireEvent.change(within(panel).getByLabelText('Blisters per pack'), { target: { value: '1' } });
    fireEvent.change(within(panel).getByLabelText('tablet per blister'), { target: { value: '1' } });
    fireEvent.click(within(panel).getByRole('button', { name: 'Save packaging' }));
    expect(await within(panel).findByRole('alert')).toHaveTextContent('A proposal for PACK_1 is already awaiting approval');
  });
});
