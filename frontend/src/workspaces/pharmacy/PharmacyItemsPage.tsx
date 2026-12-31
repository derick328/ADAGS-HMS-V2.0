import { DoctorMedicationSuggestions } from './DoctorMedicationSuggestions';
import { measuredUnit } from '../../shared/quantity';
import { Tabs } from '../../shared/components/Tabs';
import { PageHeader } from '../../shared/components/PageHeader';
import { FormField as Field } from '../../shared/components/FormField';
import { zodResolver } from '@hookform/resolvers/zod';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { z } from 'zod';
import { Combobox } from '../../shared/components/Combobox';
import { TableRegion } from '../../shared/components/TableRegion';
import { searchItems, type ItemSearchResultResponse } from '../../shared/api/items';
import { proposeNewItem, proposePriceChange } from '../../shared/api/pharmacyItemProposals';
import { allDosageForms, baseUnitForForm, dosageForm, dosageFormLabel, isAutomaticForm, isLiquidOralForm, registerCustomDosageForms } from '../doctor/prescriptionQuantity';
import { addCustomDosageForm, useDosageFormCatalogue } from '../../shared/api/dosageForms';
import { useAuth } from '../../shared/auth/AuthProvider';
import { usePermission } from '../../shared/auth/usePermission';
import { fetchMedicinePackaging, fetchMedicinePackagingCatalogue, proposeMedicinePackaging,
  type PackagingConfigurationFilter, type MedicinePackaging, type MedicinePackagingCatalogueItem } from '../../shared/api/medicinePackaging';
import { ApiError } from '../../shared/api/client';
import { fetchMedicineSupplyRule, proposeMedicineSupplyRule, type MedicineSupplyRule } from '../../shared/api/medicineSupplyRules';
import './StockInPage.css';

type Tab = 'overview' | 'newItem' | 'priceChange' | 'packaging' | 'dosageForms';
type PackagingEdit = { item: MedicinePackagingCatalogueItem; pack: MedicinePackaging };
type PackageType = 'BLISTER_PACK' | 'BOTTLE' | 'VIAL' | 'AMPOULE' | 'TUBE' | 'SACHET' | 'OTHER';
const namedPackageTypes = ['BOTTLE', 'VIAL', 'AMPOULE', 'TUBE', 'SACHET'] as const;

function packageTypeFor(unit: string): PackageType {
  return namedPackageTypes.find((type) => unit.toUpperCase() === type || unit.toUpperCase().startsWith(`${type}_`)) ?? 'OTHER';
}

function suggestedPackageName(type: PackageType, quantity: string): string {
  return quantity ? `${type}_${quantity}` : type;
}

function cannotConfigurePackaging(option: ItemSearchResultResponse) {
  return !option.id || !option.unit || option.regulatorySchedule === 'CONTROLLED' ||
    option.regulatorySchedule === 'UNCLASSIFIED';
}

// 12-pharmacist.md §9.2: new items and price changes both go through admin
// approval — a pharmacist can never set a live price or activate an item
// directly (root CLAUDE.md "Billing": "nobody types a price"). Category
// and type are forced to MEDICINES AND CONSUMABLES / PHARMACY server-side.
export function PharmacyItemsPage() {
  useDosageFormCatalogue();
  const [tab, setTab] = useState<Tab>('overview');
  const [packagingEdit, setPackagingEdit] = useState<PackagingEdit | null>(null);
  const [packagingNotice, setPackagingNotice] = useState('');

  return (
    <div className="staff-page-stack pharmacy-items-page">
      <PageHeader title={<>Pharmacy items</>} description={<>View and configure medicine packaging.</>} />
      {packagingNotice && <p role="status">{packagingNotice}</p>}

      <Tabs aria-label="Proposal type" variant="underline" value={tab} onChange={(value) => setTab(value as Tab)} items={[
        { id: 'overview', label: 'Configured packaging', content: <PackagingOverview onEdit={(item, pack) => {
          setPackagingNotice('');
          setPackagingEdit({ item, pack }); setTab('packaging');
        }} /> },
        { id: 'newItem', label: 'New item', content: <NewItemForm /> },
        { id: 'priceChange', label: 'Price change', content: <PriceChangeForm /> },
        { id: 'packaging', label: 'Packaging', content: <PackagingProposalForm key={packagingEdit?.pack.id ?? 'new'}
          edit={packagingEdit} onCancelEdit={() => setPackagingEdit(null)} onEditedSubmitted={() => {
            setPackagingEdit(null);
            setPackagingNotice('Packaging updated and ready to use.');
            setTab('overview');
          }} /> },
        { id: 'dosageForms', label: 'Dosage forms', content: <AddDosageForm /> },
      ]} />
      <DoctorMedicationSuggestions />

    </div>
  );
}

const PACKAGING_PAGE_SIZE = 50;

function AddDosageForm() {
  const { accessToken } = useAuth();
  const queryClient = useQueryClient();
  const canPropose = usePermission('PHARMACY_ITEM_PROPOSE');
  const [label, setLabel] = useState('');
  const [error, setError] = useState('');
  const add = useMutation({ mutationFn: () => addCustomDosageForm(label.trim(), accessToken as string),
    onSuccess: (created) => {
      const current = queryClient.getQueryData<Array<{ code: string; label: string }>>(['dosage-forms']) ?? [];
      const updated = [...current, created].sort((a, b) => a.label.localeCompare(b.label));
      registerCustomDosageForms(updated);
      queryClient.setQueryData(['dosage-forms'], updated);
      setLabel(''); setError('');
    },
    onError: (cause) => setError(cause instanceof ApiError ? cause.message : 'Could not add dosage form.'),
  });
  if (!canPropose) return <p>Adding dosage forms requires PHARMACY_ITEM_PROPOSE permission.</p>;
  return <section className="stock-in-card pharmacy-proposal-form">
    <h3>Add dosage form</h3>
    <p>New forms appear in the pharmacy dropdowns immediately. Their supply quantity is entered manually.</p>
    <form onSubmit={event => { event.preventDefault(); if (label.trim()) add.mutate(); }}>
      <label>Dosage form name <input className="clinical-control" value={label} maxLength={80} required
        onChange={event => setLabel(event.target.value)} placeholder="e.g. Applicator" /></label>
      <button type="submit" className="btn btn-primary" disabled={add.isPending || !label.trim()}>Add dosage form</button>
    </form>
    {error && <p role="alert">{error}</p>}
    {add.isSuccess && !error && <p role="status">Dosage form added and available in the dropdowns.</p>}
  </section>;
}

function PackagingOverview({ onEdit }: { onEdit: (item: MedicinePackagingCatalogueItem, pack: MedicinePackaging) => void }) {
  const { accessToken } = useAuth();
  const canPropose = usePermission('PACKAGING_PROPOSE');
  const [search, setSearch] = useState('');
  const [query, setQuery] = useState('');
  const [configuration, setConfiguration] = useState<PackagingConfigurationFilter>('CONFIGURED');
  const [page, setPage] = useState(0);
  const catalogue = useQuery({
    queryKey: ['medicine-packaging', 'catalogue', query, configuration, page],
    queryFn: () => fetchMedicinePackagingCatalogue(query, configuration, PACKAGING_PAGE_SIZE,
      page * PACKAGING_PAGE_SIZE, accessToken as string),
    enabled: !!accessToken,
  });
  return <section className="stock-in-card pharmacy-proposal-form">
    <h3>Medicine packaging catalogue</h3>
    <p>Approved package definitions are shown for each medicine. Use the filter to find medicines that still need packaging configured.</p>
    <label htmlFor="packaging-configuration-filter">Packaging status</label>
    <select id="packaging-configuration-filter" className="clinical-control" value={configuration}
      onChange={(event) => { setPage(0); setConfiguration(event.target.value as PackagingConfigurationFilter); }}>
      <option value="CONFIGURED">Configured</option>
      <option value="UNCONFIGURED">Not configured</option>
      <option value="ALL">All medicines</option>
    </select>
    <form onSubmit={(event) => { event.preventDefault(); setPage(0);
      const nextQuery = search.trim();
      if (nextQuery) setConfiguration('ALL');
      setQuery(nextQuery); }}>
      <label htmlFor="packaging-catalogue-search">Search by medicine name or code</label>
      <div className="stock-in-actions">
        <input id="packaging-catalogue-search" className="clinical-control" value={search}
          onChange={(event) => setSearch(event.target.value)} />
        <button type="submit" className="btn btn-secondary">Search</button>
      </div>
    </form>
    {catalogue.isLoading && <p role="status">Loading medicines…</p>}
    {catalogue.isError && <p role="alert">Could not load medicines. <button type="button" className="link-button" onClick={() => catalogue.refetch()}>Retry</button></p>}
    {catalogue.data && <>
      {catalogue.data.items.length === 0 ? <p>No medicines found.</p> :
        <TableRegion label="Medicine packaging catalogue"><table className="table">
          <thead><tr><th>Medicine</th><th>Base unit</th><th>Package unit</th><th>Blisters per pack</th>
            <th>Units per blister</th><th>Base units per package</th><th>Dispensing</th><th>Catalogue status</th><th>Action</th></tr></thead>
          <tbody>{catalogue.data.items.flatMap((item) =>
            (item.packages.length ? item.packages : [null]).map((pack) => <tr key={`${item.id}-${pack?.id ?? 'none'}`}>
            <td><strong>{item.name}</strong>{item.strength && ` · ${item.strength}`}{item.form && <div>{dosageFormLabel(item.form)}</div>}<small>{item.code}</small></td>
            <td>{item.baseUnit}</td>
            <td>{pack?.unit ?? 'No approved package'}</td>
            <td>{pack?.blistersPerPack ?? '—'}</td>
            <td>{pack?.unitsPerBlister ?? '—'}</td>
            <td>{pack?.factor ?? '—'}</td>
            <td>{pack ? (pack.canSplit ? 'Can split' : 'Whole package only') : '—'}</td>
            <td>{item.active ? 'Active' : 'Inactive'}</td>
            <td>{pack && canPropose && <button type="button" className="btn btn-secondary"
              onClick={() => onEdit(item, pack)} aria-label={`Edit ${item.name} ${pack.unit}`}>Edit</button>}</td>
          </tr>))}</tbody>
        </table></TableRegion>}
      <div className="stock-in-actions">
        <button type="button" className="btn btn-secondary" disabled={page === 0 || catalogue.isFetching}
          onClick={() => setPage(value => value - 1)}>Previous</button>
        <span>Page {page + 1}</span>
        <button type="button" className="btn btn-secondary" disabled={!catalogue.data.hasMore || catalogue.isFetching}
          onClick={() => setPage(value => value + 1)}>Next</button>
      </div>
    </>}
  </section>;
}

function PackagingProposalForm({ edit, onCancelEdit, onEditedSubmitted }: {
  edit: PackagingEdit | null;
  onCancelEdit: () => void;
  onEditedSubmitted: () => void;
}) {
  const { accessToken } = useAuth();
  const canPropose = usePermission('PACKAGING_PROPOSE');
  const queryClient = useQueryClient();
  const [item, setItem] = useState<ItemSearchResultResponse | null>(edit ? {
    id: edit.item.id, code: edit.item.code, name: edit.item.name, unit: edit.item.baseUnit,
    strength: edit.item.strength ?? undefined, form: edit.item.form,
  } : null);
  const [selectedForm, setSelectedForm] = useState<string>(dosageForm(edit?.item.form) ?? '');
  const [correctedBaseUnit, setCorrectedBaseUnit] = useState(edit?.item.baseUnit ?? '');
  const [unit, setUnit] = useState(edit?.pack.unit ?? '');
  const [factor, setFactor] = useState(edit ? String(edit.pack.factor) : '');
  const [presentation, setPresentation] = useState<PackageType>(
    edit ? (edit.pack.blistersPerPack != null ? 'BLISTER_PACK' : packageTypeFor(edit.pack.unit)) : 'BLISTER_PACK');
  const [blistersPerPack, setBlistersPerPack] = useState(edit?.pack.blistersPerPack != null ? String(edit.pack.blistersPerPack) : '');
  const [unitsPerBlister, setUnitsPerBlister] = useState(edit?.pack.unitsPerBlister != null ? String(edit.pack.unitsPerBlister) : '');
  const [canSplit, setCanSplit] = useState(edit?.pack.canSplit ?? true);
  const [error, setError] = useState('');
  const [salePackagingId, setSalePackagingId] = useState('');
  const [saleMode, setSaleMode] = useState<MedicineSupplyRule['mode']>('PACK_ONLY');
  const [saleReason, setSaleReason] = useState('');
  const presentationNeedsApproval = !!item &&
    (selectedForm !== (dosageForm(item.form) ?? '') || correctedBaseUnit.trim().toUpperCase() !== item.unit?.trim().toUpperCase());
  const displayBaseUnit = presentationNeedsApproval ? correctedBaseUnit.trim() || 'base units' : item?.unit ?? 'base units';
  const { data: approved } = useQuery({ queryKey: ['medicine-packaging', item?.id],
    queryFn: () => fetchMedicinePackaging(item?.id as string, accessToken as string),
    enabled: item?.id != null && accessToken != null });
  const { data: sellingRule } = useQuery({ queryKey: ['medicine-supply-rule', item?.id],
    queryFn: () => fetchMedicineSupplyRule(item?.id as string, accessToken as string),
    enabled: item?.id != null && accessToken != null });
  const submitSellingRule = useMutation({ mutationFn: () => proposeMedicineSupplyRule(
    item?.id as string, salePackagingId, saleMode, saleReason, accessToken as string),
    onSuccess: () => { setSaleReason(''); queryClient.invalidateQueries({ queryKey: ['medicine-supply-rule'] }); } });
  const blisterTotal = Number(blistersPerPack) * Number(unitsPerBlister);
  const submit = useMutation({ mutationFn: () => proposeMedicinePackaging(item?.id as string,
    presentation === 'BLISTER_PACK'
      ? { unit: `PACK_${blisterTotal}`, quantityInBaseUnits: blisterTotal, canSplit,
          blistersPerPack: Number(blistersPerPack), unitsPerBlister: Number(unitsPerBlister),
          replacesPackagingId: edit?.pack.id ?? undefined,
          proposedForm: presentationNeedsApproval ? selectedForm : undefined,
          proposedBaseUnit: presentationNeedsApproval ? correctedBaseUnit.trim().toUpperCase() : undefined }
      : { unit: unit.trim().toUpperCase(), quantityInBaseUnits: Number(factor), canSplit,
          replacesPackagingId: edit?.pack.id ?? undefined,
          proposedForm: presentationNeedsApproval ? selectedForm : undefined,
          proposedBaseUnit: presentationNeedsApproval ? correctedBaseUnit.trim().toUpperCase() : undefined }, accessToken as string),
    onSuccess: () => { if (!edit) { setUnit(presentation !== 'BLISTER_PACK' && presentation !== 'OTHER' ? presentation : ''); setFactor(''); setBlistersPerPack(''); setUnitsPerBlister(''); }
      queryClient.invalidateQueries({ queryKey: ['medicine-packaging', item?.id] });
      queryClient.invalidateQueries({ queryKey: ['medicine-packaging', 'catalogue'] });
      queryClient.invalidateQueries({ queryKey: ['medicine-packaging', 'pending'] });
      if (edit) onEditedSubmitted(); } });
  if (!canPropose) return <p>Packaging proposals require PACKAGING_PROPOSE permission.</p>;
  return <div className="stock-in-card pharmacy-proposal-form">
    <h3>{edit ? `Edit ${edit.item.name} packaging` : 'Configure how this medicine is packaged'}</h3>
    <p>Enter the package counts here. Saved packaging is available immediately in Stock In and dispensing.</p>
    {edit && <button type="button" className="btn btn-secondary" onClick={onCancelEdit}>Cancel edit</button>}
    {!edit && <Combobox<ItemSearchResultResponse> label="Medicine" placeholder="Search catalogue"
      search={(query) => searchItems(query, accessToken as string)} getKey={(option) => option.id as string}
      renderOption={(option) => <span>{option.name} {option.strength} {cannotConfigurePackaging(option) && ` — ${!option.unit ? 'Price catalogue only; inventory medicine record required' : option.unselectableReason ?? 'Base unit not configured'}`}</span>}
      isOptionDisabled={cannotConfigurePackaging}
      onSelect={(selected) => {
        setItem(selected);
        setSelectedForm(dosageForm(selected.form) ?? '');
        setCorrectedBaseUnit(['UNIT', '—', '-'].includes(selected.unit?.trim().toUpperCase() ?? '') ? '' : selected.unit ?? '');
        setPresentation(isAutomaticForm(selected.form) ? 'BLISTER_PACK' : 'OTHER');
        setUnit(''); setFactor(''); setBlistersPerPack(''); setUnitsPerBlister('');
        setCanSplit(isAutomaticForm(selected.form));
        setError('');
      }} />}
    {item && <><p>Selected medicine: <strong>{item.name}{item.strength ? ` · ${item.strength}` : ''}</strong></p>
      <p>Base unit: <strong>{item.unit ?? 'Not configured'}</strong></p>
      <p>Approved packages: {(approved ?? []).map((p) => `${p.unit} = ${p.factor} ${item.unit}`).join(' · ') || 'none'}</p></>}
    <div className="stock-in-grid">
      <label>Dosage form <select className="clinical-control" value={selectedForm} onChange={(event) => {
        const nextForm = event.target.value;
        setSelectedForm(nextForm);
        if (isAutomaticForm(nextForm) || ['PIECE', 'PAIR', 'ROLL', 'SET', 'PACK', 'SYRINGE', 'INHALER', 'CANNULA', 'TUBE'].includes(nextForm)) setCorrectedBaseUnit(baseUnitForForm(nextForm) ?? '');
        else if (['UNIT', 'TABLET', 'CAPSULE', 'CAPLET'].includes(correctedBaseUnit.trim().toUpperCase())) setCorrectedBaseUnit('');
        setPresentation(isAutomaticForm(nextForm) ? 'BLISTER_PACK' : 'OTHER');
        setCanSplit(isAutomaticForm(nextForm));
        setError('');
      }} disabled={!item}>
        <option value="">Select dosage form</option>
        {allDosageForms().map(form => <option key={form} value={form}>{dosageFormLabel(form)}</option>)}
      </select></label>
    </div>
    {presentationNeedsApproval && <p>Dosage form and base unit correction will be included in this packaging proposal. Admin reviews both together.</p>}
    <div className="stock-in-grid">
      <label>Base inventory unit for selected form <input className="clinical-control" value={correctedBaseUnit}
        onChange={event => setCorrectedBaseUnit(event.target.value)} disabled={!item}
        placeholder="e.g. TABLET, ML, VIAL, G" /></label>
      {item && <small>Base unit changes require a new product once approved packaging, stock, or prescriptions exist. Rejected proposals can be corrected and resubmitted.</small>}
      <label>Package type <select className="clinical-control" value={presentation} onChange={(e) => {
        const nextType = e.target.value as PackageType;
        setPresentation(nextType);
        if (nextType !== 'BLISTER_PACK' && nextType !== 'OTHER') setUnit(suggestedPackageName(nextType, factor));
      }}>
        <option value="BLISTER_PACK">Pack containing blisters</option>
        {namedPackageTypes.map((type) => <option key={type} value={type}>{type.charAt(0) + type.slice(1).toLowerCase()}</option>)}
        <option value="OTHER">Other package</option>
      </select></label>
      {presentation === 'BLISTER_PACK' ? <>
        <label>Blisters per pack <input className="clinical-control" type="number" min="1" step="1" value={blistersPerPack} onChange={(e) => setBlistersPerPack(e.target.value)} /></label>
        <label>{item ? displayBaseUnit : 'Tablets/capsules'} per blister <input className="clinical-control" type="number" min="1" step="1" value={unitsPerBlister} onChange={(e) => setUnitsPerBlister(e.target.value)} /></label>
      </> : <>
        <label>Package name <input className="clinical-control" value={unit} onChange={(e) => setUnit(e.target.value)}
          placeholder={presentation !== 'OTHER' ? `${presentation}_100` : isLiquidOralForm(selectedForm) ? 'BOTTLE_100' : selectedForm === 'INJECTION' ? 'VIAL_10' :
            ['CREAM', 'GEL', 'LOTION', 'PASTE'].includes(selectedForm) ? 'TUBE_30' : 'PACK_50'} /></label>
        <label>{item ? displayBaseUnit : 'Base units'} per package <input className="clinical-control" type="number" min={measuredUnit(displayBaseUnit) ? 0.000001 : 1} step={measuredUnit(displayBaseUnit) ? 'any' : 1} value={factor} onChange={(e) => {
          if (presentation !== 'OTHER' && unit === suggestedPackageName(presentation, factor)) {
            setUnit(suggestedPackageName(presentation, e.target.value));
          }
          setFactor(e.target.value);
        }} /></label>
      </>}
      <label><input type="checkbox" checked={canSplit} onChange={(e) => setCanSplit(e.target.checked)} /> May dispense individual base units from this package</label>
    </div>
    {presentation === 'BLISTER_PACK' && <p className="stock-in-calculation" role="status">
      {blistersPerPack || '0'} blisters × {unitsPerBlister || '0'} {item ? displayBaseUnit : 'units'} per blister = <strong>{Number.isSafeInteger(blisterTotal) ? blisterTotal : 'Invalid'} {item ? displayBaseUnit : 'units'} per pack</strong>
    </p>}
    {error && <p className="field-error" role="alert">{error}</p>}
    {submit.error && <p className="field-error" role="alert">
      {submit.error instanceof ApiError
        ? submit.error.status === 403
          ? 'You do not have permission to propose packaging.'
          : submit.error.body?.detail ?? `Could not submit packaging proposal (HTTP ${submit.error.status}).`
        : 'Could not submit packaging proposal. Check your connection and try again.'}
    </p>}
    {submit.isSuccess && <p role="status">Packaging saved and ready to use.</p>}
    <button type="button" className="btn btn-primary" disabled={submit.isPending || !item?.id || !selectedForm} onClick={() => {
      const invalidBlister = presentation === 'BLISTER_PACK' &&
        (!Number.isSafeInteger(Number(blistersPerPack)) || Number(blistersPerPack) < 1 ||
         !Number.isSafeInteger(Number(unitsPerBlister)) || Number(unitsPerBlister) < 1 ||
         !Number.isSafeInteger(blisterTotal) || blisterTotal < 1);
      const invalidOther = presentation !== 'BLISTER_PACK' &&
        (!unit.trim() || (presentation !== 'OTHER' && packageTypeFor(unit) !== presentation) ||
         (!measuredUnit(displayBaseUnit) && !Number.isSafeInteger(Number(factor))) ||
         !Number.isFinite(Number(factor)) || Number(factor) <= 0 || !/^\d+(?:\.\d{1,6})?$/.test(factor));
      if (!item?.id || !item.unit) { setError('Select a medicine from the search results.'); return; }
      if (!selectedForm) { setError('Select a dosage form for this medicine.'); return; }
      const baseUnit = correctedBaseUnit.trim().toUpperCase();
      if (!baseUnit || ['UNIT', '—', '-'].includes(baseUnit)) { setError('Enter a specific base inventory unit.'); return; }
      const solid = ['TABLET', 'CAPSULE', 'CAPLET'].includes(baseUnit);
      if ((isAutomaticForm(selectedForm) && baseUnit !== baseUnitForForm(selectedForm)) || (!isAutomaticForm(selectedForm) && solid)) {
        setError('The base unit does not match the dosage form.'); return;
      }
      if (invalidBlister) { setError('Enter positive whole numbers for blisters per pack and units per blister.'); return; }
      if (presentation !== 'BLISTER_PACK' && presentation !== 'OTHER' && packageTypeFor(unit) !== presentation) {
        setError(`Package name must start with ${presentation}.`); return;
      }
      if (invalidOther) { setError('Enter a package name and a positive quantity with up to six decimal places per package.'); return; }
      setError(''); submit.mutate();
    }}>{edit ? 'Save edited packaging' : 'Save packaging'}</button>
    {item && <section>
      <h4>How this medicine is sold</h4>
      <p>Without an approved selling rule, each {item.unit} is priced individually. Packaging alone does not change the patient's charge.</p>
      {sellingRule?.[0] && <p>Approved: {sellingRule[0].mode === 'PACK_ONLY' ? 'Full packs only' : 'Pills or full packs'} · {sellingRule[0].unit}</p>}
      <form onSubmit={event => { event.preventDefault(); if (salePackagingId && saleReason.trim()) submitSellingRule.mutate(); }}>
        <label>Pack size <select className="clinical-control" value={salePackagingId} onChange={event => setSalePackagingId(event.target.value)} required>
          <option value="">Choose approved pack</option>
          {(approved ?? []).filter(pack => pack.status === 'APPROVED' && pack.factor > 1).map(pack =>
            <option key={pack.id} value={pack.id as string}>{pack.unit} · {pack.factor} {item.unit}</option>)}
        </select></label>
        <label>Dispensing rule <select className="clinical-control" value={saleMode} onChange={event => setSaleMode(event.target.value as MedicineSupplyRule['mode'])}>
          <option value="PACK_ONLY">Full packs only</option><option value="PILLS_OR_PACKS">Pills or full packs</option>
        </select></label>
        <label>Reason <input className="clinical-control" value={saleReason} onChange={event => setSaleReason(event.target.value)} required /></label>
        <button type="submit" className="btn btn-secondary" disabled={!salePackagingId || !saleReason.trim() || submitSellingRule.isPending}>Propose selling rule</button>
        {submitSellingRule.isSuccess && <p role="status">Selling rule submitted for admin approval.</p>}
        {submitSellingRule.isError && <p role="alert" className="field-error">Could not submit selling rule.</p>}
      </form>
    </section>}
  </div>;
}

const newItemSchema = z.object({
  proposedName: z.string().min(1, 'Enter an item name'),
  proposedClassification: z.string().min(1, 'Enter a classification'),
  proposedForm: z.string().refine(value => !!dosageForm(value), 'Select a dosage form'),
  proposedUnit: z.string().min(1, 'Enter a unit'),
  proposedPriceMinor: z.coerce.number({ invalid_type_error: 'Enter a price' }).min(0, 'Enter a price'),
  justification: z.string().min(1, 'Enter a justification'),
});
type NewItemValues = z.infer<typeof newItemSchema>;

function NewItemForm() {
  const { accessToken } = useAuth();
  const {
    register,
    handleSubmit,
    reset,
    formState: { errors },
  } = useForm<NewItemValues>({ resolver: zodResolver(newItemSchema) });

  const submit = useMutation({
    mutationFn: (values: NewItemValues) => proposeNewItem(values, accessToken as string),
    onSuccess: () => reset(),
  });

  return (
    <form className="pharmacy-proposal-form"
      onSubmit={handleSubmit((v) => submit.mutate(v))}
      noValidate
    >
      {submit.isSuccess && (
        <div style={{ background: 'var(--green-100)', color: 'var(--green-800)', padding: 'var(--space-3)', borderRadius: 'var(--radius)' }}>
          Proposal submitted for review.
        </div>
      )}

      <Field label="Item name" error={errors.proposedName?.message}>
        <input className="clinical-control" {...register('proposedName')} style={inputStyle} />
      </Field>
      <div className="clinical-grid" style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 'var(--space-3)' }}>
        <Field label="Classification" error={errors.proposedClassification?.message}>
          <input aria-label="e.g. Antibiotic" className="clinical-control" placeholder="e.g. Antibiotic" {...register('proposedClassification')} style={inputStyle} />
        </Field>
        <Field label="Form" error={errors.proposedForm?.message}>
          <select aria-label="Dosage form" className="clinical-control" {...register('proposedForm')} style={inputStyle}>
            <option value="">Select dosage form</option>
            {allDosageForms().map(form => <option key={form} value={form}>{dosageFormLabel(form)}</option>)}
          </select>
        </Field>
        <Field label="Unit" error={errors.proposedUnit?.message}>
          <input aria-label="e.g. tablet, ml" className="clinical-control" placeholder="e.g. tablet, ml" {...register('proposedUnit')} style={inputStyle} />
        </Field>
        <Field label="Proposed price (TZS minor units)" error={errors.proposedPriceMinor?.message}>
          <input className="clinical-control" type="text" inputMode="numeric" {...register('proposedPriceMinor')} style={inputStyle} />
        </Field>
      </div>
      <Field label="Justification" error={errors.justification?.message}>
        <textarea className="clinical-control" rows={2} {...register('justification')} style={inputStyle} />
      </Field>

      {submit.error && <div className="form-error">Something went wrong. Try again.</div>}

      <button type="submit" className="btn btn-primary" disabled={submit.isPending} style={{ alignSelf: 'flex-start' }}>
        {submit.isPending ? 'Submitting…' : 'Submit proposal'}
      </button>
    </form>
  );
}

const priceChangeSchema = z.object({
  itemId: z.string().min(1, 'Select an item'),
  proposedPriceMinor: z.coerce.number({ invalid_type_error: 'Enter a price' }).min(0, 'Enter a price'),
  justification: z.string().min(1, 'Enter a justification — required so the approving admin has something to approve on'),
});
type PriceChangeValues = z.infer<typeof priceChangeSchema>;

function PriceChangeForm() {
  const { accessToken } = useAuth();
  const [selectedItem, setSelectedItem] = useState<ItemSearchResultResponse | null>(null);
  const {
    register,
    handleSubmit,
    reset,
    setValue,
    formState: { errors },
  } = useForm<PriceChangeValues>({ resolver: zodResolver(priceChangeSchema) });

  const submit = useMutation({
    mutationFn: (values: PriceChangeValues) => proposePriceChange(values, accessToken as string),
    onSuccess: () => {
      reset();
      setSelectedItem(null);
    },
  });

  return (
    <form className="pharmacy-proposal-form"
      onSubmit={handleSubmit((v) => submit.mutate(v))}
      noValidate
    >
      {submit.isSuccess && (
        <div style={{ background: 'var(--green-100)', color: 'var(--green-800)', padding: 'var(--space-3)', borderRadius: 'var(--radius)' }}>
          Proposal submitted for review.
        </div>
      )}

      <div>
        <Combobox<ItemSearchResultResponse>
          label="Item"
          placeholder="Search the formulary"
          search={(q) => searchItems(q, accessToken as string)}
          getKey={(i) => i.id as string}
          renderOption={(i) => (
            <span>
              {i.name} {i.strength && <span style={{ color: 'var(--text-muted)' }}>· {i.strength}</span>}
            </span>
          )}
          onSelect={(i) => {
            setSelectedItem(i);
            setValue('itemId', i.id as string, { shouldValidate: true });
          }}
          clearOnSelect={false}
        />
        {selectedItem && <div style={{ fontSize: 'var(--text-sm)', color: 'var(--text-secondary)', marginTop: 4 }}>Selected: {selectedItem.name}</div>}
        {errors.itemId && <span className="field-error">{errors.itemId.message}</span>}
      </div>

      <Field label="Proposed price (TZS minor units)" error={errors.proposedPriceMinor?.message}>
        <input className="clinical-control" type="text" inputMode="numeric" {...register('proposedPriceMinor')} style={inputStyle} />
      </Field>
      <Field label="Justification" error={errors.justification?.message}>
        <textarea className="clinical-control" rows={2} {...register('justification')} style={inputStyle} />
      </Field>

      {submit.error && <div className="form-error">Something went wrong. Try again.</div>}

      <button type="submit" className="btn btn-primary" disabled={submit.isPending} style={{ alignSelf: 'flex-start' }}>
        {submit.isPending ? 'Submitting…' : 'Submit proposal'}
      </button>
    </form>
  );
}

const inputStyle: React.CSSProperties = {
  width: '100%',
  padding: 'var(--space-2)',
  border: '1px solid var(--border-strong)',
  borderRadius: 'var(--radius)',
  font: 'inherit',
};
