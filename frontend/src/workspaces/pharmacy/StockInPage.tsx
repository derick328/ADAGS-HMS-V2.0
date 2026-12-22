import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';
import { Combobox } from '../../shared/components/Combobox';
import { FeedbackState } from '../../shared/components/FeedbackState';
import { TableRegion } from '../../shared/components/TableRegion';
import { ApiError } from '../../shared/api/client';
import { searchItems, type ItemSearchResultResponse } from '../../shared/api/items';
import { fetchMedicinePackaging, type MedicinePackaging } from '../../shared/api/medicinePackaging';
import { fetchMedicinePurchaseCost } from '../../shared/api/medicinePurchaseCost';
import { confirmStockReceipt, deleteStockReceiptDraft, fetchStockReceiptDraft, fetchStockReceiptDrafts,
  saveStockReceiptDraft, type StockReceiptDraft, type StockReceipt,
  type StockReceiptLineRequest } from '../../shared/api/stockReceipts';
import { fetchMyPharmacyStore } from '../../shared/api/stores';
import { createSupplier, fetchSuppliers, type SupplierResponse } from '../../shared/api/suppliers';
import { useAuth } from '../../shared/auth/AuthProvider';
import { useMe } from '../../shared/auth/useMe';
import { formatMoney } from '../../shared/format/money';
import { calculateDeliveryLine } from './packagingMath';
import { isLiquidOralForm } from '../doctor/prescriptionQuantity';
import './StockInPage.css';

interface DeliveryLine {
  key: string;
  item: ItemSearchResultResponse | null;
  unit: string;
  factor: number;
  blistersPerPack: string;
  unitsPerBlister: string;
  approvedBlistersPerPack: number | null;
  approvedUnitsPerBlister: number | null;
  ordered: string;
  received: string;
  accepted: string;
  rejected: string;
  batch: string;
  expiry: string;
  unitCost: string;
  discrepancyReason: string;
  notes: string;
}

interface DraftForm {
  supplierChoice: string; invoiceNumber: string; deliveryNoteNumber: string;
  invoiceDate: string; deliveryDate: string; notes: string; newSupplierName: string; lines: DeliveryLine[];
  idempotencyKey: string;
}

const freshLine = (): DeliveryLine => ({ key: crypto.randomUUID(), item: null, unit: '', factor: 0,
  blistersPerPack: '', unitsPerBlister: '', approvedBlistersPerPack: null, approvedUnitsPerBlister: null,
  ordered: '', received: '', accepted: '', rejected: '', batch: '', expiry: '', unitCost: '',
  discrepancyReason: '', notes: '' });

function facilityDate(offset = 0): string {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: 'Africa/Dar_es_Salaam', year: 'numeric', month: '2-digit', day: '2-digit',
  }).formatToParts(new Date(Date.now() + offset * 86_400_000));
  const part = (type: string) => parts.find((p) => p.type === type)?.value ?? '';
  return `${part('year')}-${part('month')}-${part('day')}`;
}

function whole(value: string, allowZero = false): number | null {
  if (!/^\d+$/.test(value)) return null;
  const result = Number(value);
  return Number.isSafeInteger(result) && (allowZero ? result >= 0 : result > 0) ? result : null;
}

export function StockInPage() {
  const { accessToken } = useAuth();
  const { data: me } = useMe();
  const queryClient = useQueryClient();
  const [supplierChoice, setSupplierChoice] = useState('');
  const [newSupplierName, setNewSupplierName] = useState('');
  const [invoiceNumber, setInvoiceNumber] = useState('');
  const [deliveryNoteNumber, setDeliveryNoteNumber] = useState('');
  const [invoiceDate, setInvoiceDate] = useState(facilityDate());
  const [deliveryDate, setDeliveryDate] = useState(facilityDate());
  const [notes, setNotes] = useState('');
  const [lines, setLines] = useState<DeliveryLine[]>([freshLine()]);
  const [reviewing, setReviewing] = useState(false);
  const [error, setError] = useState('');
  const [key, setKey] = useState<string>(crypto.randomUUID());
  const [confirmed, setConfirmed] = useState<StockReceipt | null>(null);
  const [draftId, setDraftId] = useState<string | null>(null);
  const [draftRevision, setDraftRevision] = useState<number | null>(null);
  const [editCount, setEditCount] = useState(0);
  const [saveStatus, setSaveStatus] = useState('');
  const [lineErrors, setLineErrors] = useState<Record<string, string>>({});
  const saveQueue = useRef<Promise<unknown>>(Promise.resolve());
  const draftRevisionRef = useRef<number | null>(null);
  const draftIdRef = useRef<string | null>(null);

  const { data: store, isError: storeError, isLoading: storeLoading } = useQuery({ queryKey: ['stores', 'mine-pharmacy'],
    queryFn: () => fetchMyPharmacyStore(accessToken as string), enabled: accessToken != null });
  const { data: suppliers, isError: suppliersError, isLoading: suppliersLoading } = useQuery({ queryKey: ['suppliers'],
    queryFn: () => fetchSuppliers(accessToken as string), enabled: accessToken != null });
  const { data: drafts = [], refetch: refetchDrafts } = useQuery({
    queryKey: ['stock-receipt-drafts', store?.id],
    queryFn: () => fetchStockReceiptDrafts(store!.id as string, accessToken as string),
    enabled: !!store?.id && !!accessToken,
  });

  const snapshot = (): DraftForm => ({ supplierChoice, invoiceNumber, deliveryNoteNumber,
    invoiceDate, deliveryDate, notes, newSupplierName, lines, idempotencyKey: key });

  function saveDraft(form: DraftForm): Promise<StockReceiptDraft> {
    if (!store || !accessToken) return Promise.reject(new Error('Receiving store unavailable'));
    const id = draftIdRef.current ?? crypto.randomUUID();
    draftIdRef.current = id;
    setDraftId(id);
    setSaveStatus('Saving draft…');
    const task = saveQueue.current.catch(() => undefined).then(() =>
      saveStockReceiptDraft(id, store.id as string, draftRevisionRef.current,
        form as unknown as Record<string, unknown>, accessToken));
    saveQueue.current = task.then((saved) => {
      draftRevisionRef.current = saved.revision;
      setDraftRevision(saved.revision);
      setSaveStatus('Draft saved');
      void refetchDrafts();
    }, (reason: Error) => { setSaveStatus(`Draft not saved: ${reason.message}`); });
    return task;
  }

  useEffect(() => {
    if (!editCount || !store || confirmed) return;
    const form = snapshot();
    const timer = window.setTimeout(() => { void saveDraft(form).catch(() => undefined); }, 800);
    return () => window.clearTimeout(timer);
  // The edit counter represents a complete form snapshot after each user edit.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editCount, store?.id, confirmed]);

  function openDraft(draft: StockReceiptDraft) {
    const form = draft.formState as unknown as DraftForm;
    setSupplierChoice(form.supplierChoice ?? ''); setInvoiceNumber(form.invoiceNumber ?? '');
    setDeliveryNoteNumber(form.deliveryNoteNumber ?? ''); setInvoiceDate(form.invoiceDate ?? facilityDate());
    setDeliveryDate(form.deliveryDate ?? facilityDate()); setNotes(form.notes ?? '');
    setNewSupplierName(form.newSupplierName ?? '');
    setLines(Array.isArray(form.lines) && form.lines.length ? form.lines : [freshLine()]);
    setKey(form.idempotencyKey ?? crypto.randomUUID());
    draftIdRef.current = draft.id; draftRevisionRef.current = draft.revision;
    setDraftId(draft.id); setDraftRevision(draft.revision); setEditCount(0);
    setError(''); setLineErrors({}); setReviewing(false); setSaveStatus('Draft loaded');
  }

  function newDelivery() {
    setSupplierChoice(''); setInvoiceNumber(''); setDeliveryNoteNumber('');
    setInvoiceDate(facilityDate()); setDeliveryDate(facilityDate()); setNotes(''); setNewSupplierName('');
    setLines([freshLine()]); setKey(crypto.randomUUID()); setReviewing(false);
    setError(''); setLineErrors({}); setEditCount(0); setSaveStatus('');
    draftIdRef.current = null; draftRevisionRef.current = null;
    setDraftId(null); setDraftRevision(null);
  }

  const addSupplier = useMutation({
    mutationFn: () => createSupplier({ name: newSupplierName.trim() }, accessToken as string),
    onSuccess: (supplier) => {
      queryClient.setQueryData<SupplierResponse[]>(['suppliers'], (current) =>
        [...(current ?? []).filter((item) => item.id !== supplier.id), supplier]
          .sort((a, b) => (a.name ?? '').localeCompare(b.name ?? '')));
      setSupplierChoice(supplier.id as string);
      setNewSupplierName('');
      setReviewing(false);
      setError('');
      setKey(crypto.randomUUID());
      setEditCount((count) => count + 1);
      setSaveStatus('Unsaved changes');
    },
  });

  const updateLine = (key: string, change: Partial<DeliveryLine>) => {
    confirm.reset();
    setLines((current) => current.map((line) => line.key === key ? { ...line, ...change } : line));
    setReviewing(false);
    setError('');
    setKey(crypto.randomUUID());
    setEditCount((count) => count + 1);
    setSaveStatus('Unsaved changes');
    setLineErrors({});
  };

  const editDelivery = (change: () => void) => {
    confirm.reset();
    change();
    setReviewing(false);
    setError('');
    setKey(crypto.randomUUID());
    setEditCount((count) => count + 1);
    setSaveStatus('Unsaved changes');
  };

  function validate(): StockReceiptLineRequest[] | null {
    if (!store) { setError('Receiving store is unavailable. Reload the page.'); return null; }
    if (!supplierChoice || !suppliers?.some((supplier) => supplier.id === supplierChoice)) {
      setError('Select an active supplier from the list.'); return null;
    }
    if (!invoiceNumber.trim()) { setError('Enter the invoice number.'); return null; }
    if (!deliveryNoteNumber.trim()) { setError('Enter the delivery note number.'); return null; }
    if (!invoiceDate || invoiceDate > facilityDate()) { setError('Enter an invoice date that is not in the future.'); return null; }
    if (!deliveryDate || deliveryDate > facilityDate()) { setError('Enter a delivery date that is not in the future.'); return null; }
    if (!lines.length) { setError('Add at least one medicine.'); return null; }
    setLineErrors({});
    const invalid = (index: number, line: DeliveryLine, field: string, message: string): null => {
      setError(`Medicine ${index + 1}${line.item ? ` (${line.item.name})` : ''}: ${message}`);
      setLineErrors({ [line.key]: `${field}: ${message}` });
      return null;
    };
    const result: StockReceiptLineRequest[] = [];
    for (const [index, line] of lines.entries()) {
      const received = whole(line.received, true);
      const accepted = whole(line.accepted, true);
      const rejected = whole(line.rejected, true);
      const ordered = line.ordered ? whole(line.ordered) : null;
      const cost = line.unitCost.trim() === '' ? null : whole(line.unitCost, true);
      const isPack = line.unit.toUpperCase().startsWith('PACK') || line.approvedBlistersPerPack != null;
      const enteredBlisterCounts = line.blistersPerPack.trim() !== '' || line.unitsPerBlister.trim() !== '';
      const blisters = isPack ? whole(line.blistersPerPack) : null;
      const perBlister = isPack ? whole(line.unitsPerBlister) : null;
      const blisterCountsValid = !isPack ||
        (!enteredBlisterCounts && line.approvedBlistersPerPack == null) ||
        (blisters != null && perBlister != null &&
          Number.isSafeInteger(blisters * perBlister) && blisters * perBlister === line.factor &&
          (line.approvedBlistersPerPack == null || blisters === line.approvedBlistersPerPack) &&
          (line.approvedUnitsPerBlister == null || perBlister === line.approvedUnitsPerBlister));
      let calculationValid = true;
      try {
        calculateDeliveryLine(accepted ?? -1, line.factor, cost);
        calculateDeliveryLine(rejected ?? -1, line.factor, cost);
      } catch { calculationValid = false; }
      if (!line.item) return invalid(index, line, 'Medicine', 'Select a catalogue medicine.');
      if (!line.unit || line.factor <= 0) return invalid(index, line, 'Purchase unit', 'Select an approved purchase unit.');
      if (line.ordered && ordered == null) return invalid(index, line, 'Ordered quantity', 'Enter a whole number greater than zero, or leave it blank.');
      if (received == null) return invalid(index, line, 'Physically received', 'Enter a whole number of zero or more.');
      if (received === 0 && ordered == null) return invalid(index, line, 'Physically received', 'Enter stock received or an ordered quantity.');
      if (accepted == null) return invalid(index, line, 'Accepted', 'Enter a whole number of zero or more.');
      if (rejected == null) return invalid(index, line, 'Rejected or damaged', 'Enter a whole number of zero or more.');
      if (accepted + rejected !== received) return invalid(index, line, 'Quantities',
        `Accepted (${accepted}) plus rejected (${rejected}) must equal physically received (${received}).`);
      if (!line.batch.trim()) return invalid(index, line, 'Batch number', 'Enter the batch number shown on the medicine.');
      if (!line.expiry || line.expiry <= facilityDate()) return invalid(index, line, 'Expiry date', 'Choose a date after today.');
      if (line.unitCost.trim() !== '' && cost == null) return invalid(index, line, 'Purchase cost', 'Enter a whole TZS amount of zero or more, or leave it blank.');
      if (!blisterCountsValid) return invalid(index, line, 'Pack conversion',
        `Blisters per pack and pills per blister must match the approved ${line.factor} ${line.item.unit} per pack.`);
      if (!calculationValid) return invalid(index, line, 'Quantity or cost', 'The converted quantity or total cost exceeds the supported range.');
      result.push({ itemId: line.item.id as string, purchaseUnit: line.unit,
        orderedQuantity: ordered ?? undefined, receivedQuantity: received,
        acceptedQuantity: accepted, rejectedQuantity: rejected,
        batchNumber: line.batch.trim(), expiryDate: line.expiry,
        unitPurchaseCostMinor: cost ?? undefined, discrepancyReason: line.discrepancyReason.trim() || undefined,
        blistersPerPack: blisters ?? undefined, unitsPerBlister: perBlister ?? undefined,
        notes: line.notes.trim() || undefined });
    }
    const total = result.reduce((sum, line) => sum + line.receivedQuantity * (line.unitPurchaseCostMinor ?? 0), 0);
    if (!Number.isSafeInteger(total)) {
      setError('The total delivery value exceeds the supported range.');
      return null;
    }
    setError('');
    return result;
  }

  const confirm = useMutation({
    mutationFn: async () => {
      const valid = validate();
      if (!valid || !store) throw new Error('Please correct the receiving form.');
      await saveDraft(snapshot());
      return confirmStockReceipt({ supplierId: supplierChoice, storeId: store.id as string,
        invoiceNumber: invoiceNumber.trim(), deliveryNoteNumber: deliveryNoteNumber.trim(),
        invoiceDate, deliveryDate, notes: notes.trim() || undefined,
        idempotencyKey: key, lines: valid }, accessToken as string);
    },
    onSuccess: (receipt) => {
      setConfirmed(receipt);
      void refetchDrafts();
      queryClient.invalidateQueries({ queryKey: ['stock-reports'] });
      queryClient.invalidateQueries({ queryKey: ['stock-alerts'] });
      queryClient.invalidateQueries({ queryKey: ['stock-receipts'] });
      queryClient.invalidateQueries({ queryKey: ['suppliers'] });
    },
    onError: (reason) => {
      if (reason instanceof ApiError) {
        const match = /^Medicine line (\d+): (.+)$/.exec(reason.message);
        const line = match ? lines[Number(match[1]) - 1] : undefined;
        if (line) setLineErrors({ [line.key]: match![2] });
      }
    },
  });

  if (confirmed) return <div className="stock-in-card" role="status">
    <h2>Delivery confirmed</h2>
    <p>Receipt <strong>{confirmed.receiptNumber}</strong> contains {confirmed.lines.length} medicine lines.
      {' '}Accepted stock value: {confirmed.totalAcceptedCostMinor == null ? 'Unknown' : formatMoney(confirmed.totalAcceptedCostMinor, confirmed.currencyCode)}.</p>
    <button type="button" className="btn btn-primary" onClick={() => {
      setConfirmed(null); newDelivery();
    }}>New delivery</button>
  </div>;

  return <div className="stock-in-page">
    <div className="stock-in-heading"><h2>New delivery</h2><p>Record what was physically received. Only accepted stock becomes available.</p></div>
    <section className="stock-in-card" aria-label="Stock-in drafts">
      <div className="stock-in-section-heading"><h3>My drafts</h3><span>{drafts.length}</span></div>
      <p>Changes save automatically. Incomplete deliveries do not add stock.</p>
      {(draftId || editCount > 0) && <p role="status">{saveStatus || `Editing draft · revision ${draftRevision ?? 0}`}</p>}
      {drafts.length > 0 && <ul>{drafts.map((draft) => {
        const form = draft.formState as unknown as DraftForm;
        return <li key={draft.id} className="stock-in-draft"><span className="stock-in-draft-details"><strong>{form.invoiceNumber || form.deliveryNoteNumber || 'Untitled delivery'}</strong>
          <span>{new Date(draft.updatedAt).toLocaleString()}</span></span>
          <span className="stock-in-draft-actions"><button type="button" className="btn btn-secondary" onClick={() => { void (async () => {
            if (draftIdRef.current && editCount) await saveDraft(snapshot());
            await saveQueue.current;
            openDraft(await fetchStockReceiptDraft(draft.id, accessToken as string));
          })().catch((reason: Error) => setError(`Could not switch drafts: ${reason.message}`)); }}>Resume</button>
          {' '}<button type="button" className="btn btn-ghost" onClick={() => { void (async () => {
            await saveQueue.current;
            await deleteStockReceiptDraft(draft.id, accessToken as string);
            if (draft.id === draftIdRef.current) newDelivery();
            await refetchDrafts();
          })().catch((reason: Error) => setError(`Could not delete draft: ${reason.message}`)); }}>Delete</button></span></li>;
      })}</ul>}
      <button type="button" className="btn btn-secondary" disabled={!store} onClick={() => { void (async () => {
        if (editCount) await saveDraft(snapshot());
        await saveQueue.current;
        newDelivery();
      })().catch((reason: Error) => setError(`Draft was not saved: ${reason.message}`)); }}>
        Save and start new
      </button>
    </section>
    {(storeError || suppliersError) && <p role="alert" className="form-error">Could not load the receiving store or suppliers. Refresh this page before confirming stock.</p>}
    <section className="stock-in-card" aria-label="Supplier information">
      <h3>Supplier and delivery</h3>
      <div className="stock-in-supplier-fields">
        <label>Supplier <select className="clinical-control" value={supplierChoice}
          disabled={suppliersLoading || suppliersError}
          onChange={(e) => editDelivery(() => setSupplierChoice(e.target.value))}>
          <option value="">Select a supplier</option>
          {(suppliers ?? []).map((supplier) => <option key={supplier.id} value={supplier.id}>{supplier.name}</option>)}
        </select></label>
        <div className="stock-in-add-supplier">
          <label htmlFor="stock-in-new-supplier">New supplier name</label>
          <div className="stock-in-add-supplier-controls">
            <input id="stock-in-new-supplier" className="clinical-control" maxLength={120}
              placeholder="Type the supplier name" value={newSupplierName}
              onChange={(e) => { setNewSupplierName(e.target.value); setEditCount((count) => count + 1); setSaveStatus('Unsaved changes'); }} />
            <button type="button" className="btn btn-secondary" disabled={!newSupplierName.trim() || addSupplier.isPending || suppliersError}
              onClick={() => addSupplier.mutate()}>{addSupplier.isPending ? 'Saving…' : 'Add supplier to list'}</button>
          </div>
          {addSupplier.error && <p role="alert" className="form-error">{addSupplier.error.message}</p>}
        </div>
      </div>
      <div className="stock-in-grid">
        <label>Invoice number <input className="clinical-control" value={invoiceNumber} onChange={(e) => editDelivery(() => setInvoiceNumber(e.target.value))} /></label>
        <label>Delivery note number <input className="clinical-control" value={deliveryNoteNumber} onChange={(e) => editDelivery(() => setDeliveryNoteNumber(e.target.value))} /></label>
        <label>Invoice date <input className="clinical-control" type="date" max={facilityDate()} value={invoiceDate} onChange={(e) => editDelivery(() => setInvoiceDate(e.target.value))} /></label>
        <label>Delivery date <input className="clinical-control" type="date" max={facilityDate()} value={deliveryDate} onChange={(e) => editDelivery(() => setDeliveryDate(e.target.value))} /></label>
        <label>Receiving store <input className="clinical-control" value={store?.name ?? (storeLoading ? 'Loading…' : 'Unavailable')} readOnly /></label>
        <label>Receiving pharmacist <input className="clinical-control" value={me?.username ?? 'Loading…'} readOnly /></label>
        <label>Notes (optional) <input className="clinical-control" value={notes} onChange={(e) => editDelivery(() => setNotes(e.target.value))} /></label>
      </div>
    </section>

    <section className="stock-in-card" aria-label="Medicines">
      <div className="stock-in-section-heading"><h3>Medicines</h3><span>{lines.length} line{lines.length === 1 ? '' : 's'}</span></div>
      {lines.map((line, index) => <MedicineLine key={line.key} line={line} index={index}
        error={lineErrors[line.key]}
        token={accessToken as string} update={(change) => updateLine(line.key, change)}
        remove={() => { setLines((current) => current.filter((row) => row.key !== line.key)); setReviewing(false); setKey(crypto.randomUUID()); setEditCount((count) => count + 1); setSaveStatus('Unsaved changes'); }}
        canRemove={lines.length > 1} />)}
      <button type="button" className="btn btn-secondary" onClick={() => { setLines((current) => [...current, freshLine()]); setReviewing(false); setKey(crypto.randomUUID()); setEditCount((count) => count + 1); setSaveStatus('Unsaved changes'); }}>+ Add another medicine</button>
    </section>

    {error && <div className="form-error" role="alert">{error}</div>}
    {confirm.error && confirm.error.message !== 'Please correct the receiving form.' &&
      <div className="form-error" role="alert">{confirm.error.message}</div>}

    {!reviewing ? <button type="button" className="btn btn-primary" onClick={() => { if (validate()) setReviewing(true); }}>Review delivery</button> :
      <section className="stock-in-card" aria-label="Receiving summary">
        <h3>Review and confirm</h3>
        <p>{suppliers?.find((s) => s.id === supplierChoice)?.name} · Invoice {invoiceNumber} · Delivery note {deliveryNoteNumber}</p>
        <TableRegion label="Receiving summary"><table className="table"><thead><tr><th>Medicine</th><th>Ordered</th><th>Received</th><th>Accepted base units</th><th>Rejected</th><th>Missing</th><th>Discrepancy reason</th><th>Accepted cost</th></tr></thead><tbody>
          {lines.map((line) => <tr key={line.key}><td>{line.item?.name}</td><td>{line.ordered || '—'}</td><td>{line.received} {line.unit}</td>
            <td>{Number(line.accepted) * line.factor} {line.item?.unit}{line.blistersPerPack && line.unitsPerBlister && <small> · {line.blistersPerPack} blisters/pack × {line.unitsPerBlister} {line.item?.unit}/blister</small>}</td><td>{line.rejected} {line.unit}</td>
            <td>{line.ordered ? Math.max(Number(line.ordered) - Number(line.received), 0) : '—'}</td>
            <td>{line.discrepancyReason || '—'}</td>
            <td>{line.unitCost.trim() === '' ? 'Unknown' : formatMoney(Number(line.accepted) * Number(line.unitCost), 'TZS')}</td></tr>)}
        </tbody></table></TableRegion>
        <p className="stock-in-total">Total received purchase value: {lines.some((line) => line.unitCost.trim() === '') ? 'Unknown' : formatMoney(lines.reduce((sum, line) => sum + Number(line.received) * Number(line.unitCost), 0), 'TZS')}</p>
        <p className="stock-in-total">Accepted stock value: {lines.some((line) => line.unitCost.trim() === '') ? 'Unknown' : formatMoney(lines.reduce((sum, line) => sum + Number(line.accepted) * Number(line.unitCost), 0), 'TZS')}</p>
        <div className="stock-in-actions"><button type="button" className="btn btn-secondary" onClick={() => setReviewing(false)}>Back to edit</button>
          <button type="button" className="btn btn-primary" onClick={() => confirm.mutate()} disabled={confirm.isPending}>{confirm.isPending ? 'Confirming…' : 'Confirm stock in'}</button></div>
      </section>}
  </div>;
}

function MedicineLine({ line, index, token, update, remove, canRemove, error }: {
  line: DeliveryLine; index: number; token: string; update: (change: Partial<DeliveryLine>) => void;
  remove: () => void; canRemove: boolean; error?: string;
}) {
  const { data: packages, isLoading } = useQuery({ queryKey: ['medicine-packaging', line.item?.id],
    queryFn: () => fetchMedicinePackaging(line.item?.id as string, token), enabled: !!line.item?.id && !!token });
  const { data: defaultCost } = useQuery({ queryKey: ['medicine-purchase-cost', line.item?.id],
    queryFn: () => fetchMedicinePurchaseCost(line.item?.id as string, token), enabled: !!line.item?.id && !!token });
  const baseUnit = line.item?.unit ?? 'unit';
  const options: MedicinePackaging[] = line.item ? [{ id: null, itemId: line.item.id as string,
    unit: baseUnit, factor: 1, canSplit: true, version: 1, status: 'APPROVED' }, ...(packages ?? [])] : [];
  const selectedPackage = options.find(option => option.unit === line.unit);
  const isPack = line.unit.toUpperCase().startsWith('PACK') || selectedPackage?.blistersPerPack != null;
  const acceptedPacks = whole(line.accepted, true) ?? 0;
  const blistersPerPack = whole(line.blistersPerPack);
  const unitsPerBlister = whole(line.unitsPerBlister);
  const unitsPerPack = blistersPerPack != null && unitsPerBlister != null
    ? blistersPerPack * unitsPerBlister : 0;
  return <div className="stock-in-line">
    <div className="stock-in-section-heading"><h4>Medicine {index + 1}</h4>{canRemove && <button type="button" className="btn btn-ghost" onClick={remove}>Remove medicine</button>}</div>
    {error && <p role="alert" className="form-error">{error}</p>}
    <Combobox<ItemSearchResultResponse> label="Medicine" placeholder="Search formulary"
      search={(query) => searchItems(query, token)} getKey={(item) => item.id as string}
      renderOption={(item) => <span>{item.name} {item.strength} {item.selectable === false && ` — ${item.unselectableReason}`}</span>}
      isOptionDisabled={(item) => item.selectable === false}
      onSelect={(item) => update({ item, unit: '', factor: 0,
        blistersPerPack: '', unitsPerBlister: '', approvedBlistersPerPack: null, approvedUnitsPerBlister: null })} />
    {line.item && <p className="stock-in-selected">Selected: {line.item.name} · {line.item.strength} · {line.item.form} · base unit {baseUnit}</p>}
    <div className="stock-in-grid">
      <label>Purchase unit <select className="clinical-control" value={line.unit} disabled={!line.item || isLoading}
        onChange={(e) => { const selected = options.find((option) => option.unit === e.target.value);
          update({ unit: e.target.value, factor: selected?.factor ?? 0,
            blistersPerPack: selected?.blistersPerPack?.toString() ?? '',
            unitsPerBlister: selected?.unitsPerBlister?.toString() ?? '',
            approvedBlistersPerPack: selected?.blistersPerPack ?? null,
            approvedUnitsPerBlister: selected?.unitsPerBlister ?? null }); }}>
        {!line.unit && <option value="">Select purchase unit</option>}
        {options.map((option) => <option key={option.id ?? 'base'} value={option.unit}>{option.unit} · {option.factor} {baseUnit}</option>)}
      </select></label>
      {line.item && <small>
        {isLiquidOralForm(line.item.form)
          ? 'Select the approved bottle unit for bottles, or the base unit for loose stock.'
          : `Select ${baseUnit} for loose units, or the approved pack unit when the quantity entered is packs.`}
      </small>}
      <label>Ordered quantity (optional) <input className="clinical-control" type="number" min="1" value={line.ordered} onChange={(e) => update({ ordered: e.target.value })} /></label>
      {isPack && <>
        <label>Blisters per pack <input className="clinical-control" type="number" min="1" step="1" value={line.blistersPerPack} onChange={(e) => update({ blistersPerPack: e.target.value })} /></label>
        <label>Pills per blister ({baseUnit}) <input className="clinical-control" type="number" min="1" step="1" value={line.unitsPerBlister} onChange={(e) => update({ unitsPerBlister: e.target.value })} /></label>
      </>}
      <label>Physically received <input className="clinical-control" type="number" min="0" value={line.received} onChange={(e) => update({ received: e.target.value })} /></label>
      <label>Accepted <input className="clinical-control" type="number" min="0" value={line.accepted} onChange={(e) => update({ accepted: e.target.value })} /></label>
      <label>Rejected or damaged <input className="clinical-control" type="number" min="0" value={line.rejected} onChange={(e) => update({ rejected: e.target.value })} /></label>
      <label>Batch number <input className="clinical-control" value={line.batch} onChange={(e) => update({ batch: e.target.value })} /></label>
      <label>Expiry date <input className="clinical-control" type="date" min={facilityDate(1)} value={line.expiry} onChange={(e) => update({ expiry: e.target.value })} /></label>
      <label>Purchase cost per selected purchase unit (TZS) — Optional <input className="clinical-control" type="number" min="0" step="1" value={line.unitCost} onChange={(e) => update({ unitCost: e.target.value })} /></label>
      <label>Discrepancy reason (optional) <input className="clinical-control" value={line.discrepancyReason} onChange={(e) => update({ discrepancyReason: e.target.value })} /></label>
      <label>Notes (optional) <input className="clinical-control" value={line.notes} onChange={(e) => update({ notes: e.target.value })} /></label>
    </div>
    {isPack && <p className="stock-in-selected" role="status">{line.blistersPerPack || line.unitsPerBlister
      ? `Each pack: ${line.blistersPerPack || '0'} blisters × ${line.unitsPerBlister || '0'} pills = ${unitsPerPack} ${baseUnit}.`
      : 'If this pack contains blisters, enter both counts.'} Approved conversion: {line.factor} {baseUnit} per pack.</p>}
    {line.item && !isLoading && !options.some(option => option.unit.toUpperCase().startsWith('PACK')) &&
      <p className="stock-in-selected">To receive packs of this medicine, propose its blister and pill counts in Pharmacy Items → Packaging. The pack becomes available here after approval.</p>}
    <p className="stock-in-calculation">{line.accepted || '0'} accepted {line.unit || 'units'}
      {isPack && blistersPerPack != null ? ` = ${acceptedPacks * blistersPerPack} blisters` : ''}
      {' '}= <strong>{acceptedPacks * line.factor} {baseUnit}</strong>
      {' '}· Accepted cost: <strong>{line.unitCost.trim() === '' ? 'Unknown' : formatMoney((whole(line.accepted, true) ?? 0) * (whole(line.unitCost, true) ?? 0), 'TZS')}</strong></p>
    {defaultCost && <p className="stock-in-selected">Catalogue suggested purchase cost: {formatMoney(defaultCost.amountMinor, 'TZS')} per {defaultCost.unit}. Enter the actual supplier cost only if known.</p>}
    {!line.item && <FeedbackState>Select a catalogue medicine to see its approved purchase units.</FeedbackState>}
  </div>;
}
