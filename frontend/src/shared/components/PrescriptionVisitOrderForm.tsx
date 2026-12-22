import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { searchItems, type ItemSearchResultResponse } from '../api/items';
import { fetchMedicinePackaging } from '../api/medicinePackaging';
import { fetchMedicineSupplyRule } from '../api/medicineSupplyRules';
import { searchPriceCatalog } from '../api/priceCatalog';
import { formatMoney } from '../format/money';
import { fetchMedicineRoutes } from '../api/medicineRoutes';
import { createPrescriptionVisitOrder, fetchDirectSupplyList, fetchPrescriptionVisitAllergies, fetchPrescriptionVisitOrders, type PrescriptionVisit } from '../api/prescriptionVisits';
import { useAuth } from '../auth/AuthProvider';
import { automaticSupply, isAutomaticForm } from '../../workspaces/doctor/prescriptionQuantity';

export function PrescriptionVisitOrderForm({ visit }: { visit: PrescriptionVisit }) {
  const { accessToken } = useAuth();
  const queryClient = useQueryClient();
  const direct = visit.route === 'DIRECT_PHARMACY';
  const [query, setQuery] = useState('');
  const [searched, setSearched] = useState('');
  const [item, setItem] = useState<ItemSearchResultResponse | null>(null);
  const [dose, setDose] = useState(1);
  const [doseUnit, setDoseUnit] = useState('');
  const [frequency, setFrequency] = useState<'STAT' | 'OD' | 'BD' | 'TDS' | 'QDS' | 'PRN' | 'OTHER'>('OD');
  const [days, setDays] = useState(3);
  const [supply, setSupply] = useState(1);
  const [supplyUnit, setSupplyUnit] = useState('');
  const [supplyMode, setSupplyMode] = useState<'PILL' | 'PACK'>('PILL');
  const [route, setRoute] = useState('Oral');
  const [instructions, setInstructions] = useState('');
  const [pregnancy, setPregnancy] = useState(direct ? '' : visit.pregnancyStatus ?? '');
  useEffect(() => { setPregnancy(direct ? '' : visit.pregnancyStatus ?? ''); }, [visit.id, direct]);
  const [success, setSuccess] = useState('');
  const medicines = useQuery({ queryKey: ['prescription-visit-medicines', searched], queryFn: () => searchItems(searched, accessToken as string), enabled: !!accessToken && searched.length > 1 });
  const allowed = useQuery({ queryKey: ['prescription-visits', 'allowlist', visit.facilityId],
    queryFn: () => fetchDirectSupplyList(visit.facilityId as string, accessToken as string), enabled: direct && !!visit.facilityId && !!accessToken });
  const allergies = useQuery({ queryKey: ['prescription-visits', visit.id, 'allergies'],
    queryFn: () => fetchPrescriptionVisitAllergies(visit.id as string, accessToken as string), enabled: !!visit.id && !!accessToken });
  const orders = useQuery({ queryKey: ['prescription-visits', visit.id, 'orders'],
    queryFn: () => fetchPrescriptionVisitOrders(visit.id as string, accessToken as string), enabled: !!visit.id && !!accessToken });
  const packages = useQuery({ queryKey: ['medicine-packaging', item?.id], queryFn: () => fetchMedicinePackaging(item?.id as string, accessToken as string),
    enabled: !!item?.id && !!accessToken && !isAutomaticForm(item.form) });
  const rules = useQuery({ queryKey: ['medicine-supply-rule', item?.id], queryFn: () => fetchMedicineSupplyRule(item?.id as string, accessToken as string),
    enabled: !!item?.id && !!accessToken });
  const rule = rules.data?.[0];
  const effectiveMode = rule?.mode === 'PACK_ONLY' ? 'PACK' : supplyMode;
  const priceCode = effectiveMode === 'PACK' ? rule?.packServiceCode : item?.code;
  const prices = useQuery({ queryKey: ['medicine-visit-price', priceCode], queryFn: () => searchPriceCatalog(priceCode as string, undefined, accessToken as string),
    enabled: !!priceCode && !!accessToken });
  const routes = useQuery({ queryKey: ['medicine-routes', item?.id], queryFn: () => fetchMedicineRoutes(item?.id as string, accessToken as string), enabled: !!item?.id && !!accessToken });
  const automatic = isAutomaticForm(item?.form);
  const computedSupply = automatic && !['PRN', 'OTHER'].includes(frequency) ? automaticSupply(dose, frequency, days) ?? 0 : supply;
  const baseUnit = item?.unit ?? '';
  const unit = automatic ? baseUnit : supplyUnit;
  const factor = automatic || unit === baseUnit ? 1 : packages.data?.find(p => p.status === 'APPROVED' && p.unit === unit)?.factor ?? 0;
  const baseQuantity = computedSupply * factor;
  const supplyBase = effectiveMode === 'PACK' && rule ? Math.ceil(baseQuantity / rule.factor) * rule.factor : baseQuantity;
  const unitPrice = prices.data?.find(price => price.code === priceCode)?.priceMinor;
  const totalPrice = unitPrice == null ? null : unitPrice * (effectiveMode === 'PACK' && rule ? supplyBase / rule.factor : supplyBase);
  const selectable = !direct || (allowed.data ?? []).some(a => a.itemId === item?.id && a.enabled && ['PHARMACY_ONLY_BTC', 'PHARMACY_ONLY_OTC', 'GENERAL_SALES'].includes(a.schedule ?? ''));
  const canSend = !!visit.demographicsReady && !!visit.id && !!item?.id && selectable && item.selectable !== false && !allergies.isLoading && !allergies.isError
    && !routes.isLoading && !routes.isError && (automatic || !packages.isLoading && !packages.isError)
    && !rules.isLoading && !rules.isError && !prices.isLoading && !prices.isError && totalPrice != null
    && dose > 0 && !!doseUnit.trim() && !!route.trim() && !!unit && Number.isInteger(baseQuantity) && baseQuantity > 0
    && (frequency === 'OTHER' ? !!instructions.trim() : true) && (['STAT', 'PRN', 'OTHER'].includes(frequency) || days > 0)
    && (direct ? !visit.pregnancyPromptRequired || !!pregnancy : !!pregnancy);
  const send = useMutation({ mutationFn: () => createPrescriptionVisitOrder(visit.id as string, {
    itemId: item?.id as string, quantityPrescribed: baseQuantity,
    dosageInstructions: instructions.trim() || `${dose} ${doseUnit} ${route}, ${frequency}${frequency === 'STAT' ? ' once' : frequency === 'PRN' ? ' as needed' : ` for ${days} days`}`,
    substitutionAllowed: false, route, doseAmount: dose, doseUnit, frequency,
    durationDays: ['STAT', 'PRN', 'OTHER'].includes(frequency) ? undefined : days,
    requestedQuantity: computedSupply, requestedUnit: unit,
    supplyMode: effectiveMode,
    pregnancyStatus: pregnancy ? pregnancy as 'YES' | 'NO' | 'UNKNOWN' : undefined,
  }, accessToken as string), onSuccess: () => { setSuccess('Medicine order signed and sent to billing. Dispense after payment.'); setItem(null); setQuery(''); setSearched('');
    if (direct) setPregnancy('');
    void queryClient.invalidateQueries({ queryKey: ['prescription-visits'] }); void queryClient.invalidateQueries({ queryKey: ['prescriptions', 'queue'] }); }, });

  return <div>
    <div role="alert" style={{ padding: 'var(--space-3)', border: '1px solid var(--border)', marginBottom: 'var(--space-3)' }}>
      <strong>Allergies: </strong>{allergies.isError ? 'Unavailable — prescribing is blocked' : allergies.isLoading ? 'Checking…' : allergies.data?.length ? allergies.data.join('; ') : 'None recorded'}
    </div>
    <h3>Medicine orders</h3>
    {!visit.demographicsReady && <p role="alert">Reception must record the patient's age and gender before any medicine order can be placed.</p>}
    {orders.isError && <p role="alert">Could not load existing orders.</p>}
    {(orders.data ?? []).map(o => <p key={o.id}>{o.itemName} · treatment {o.treatmentQuantity ?? o.quantityPrescribed} · supply {o.quantityPrescribed} · {o.quantityDispensed} dispensed · {o.status} {o.id && <a href={`/pharmacy/dispense/${o.id}`}>Open dispensing</a>}</p>)}
    <form onSubmit={e => { e.preventDefault(); setSearched(query.trim()); }} className="clinical-filter-bar">
      <input className="clinical-control" aria-label="Search medicine" value={query} onChange={e => setQuery(e.target.value)} placeholder="Search formulary medicine" />
      <button className="btn btn-secondary" type="submit">Search</button>
    </form>
    {medicines.isError && <p role="alert">Could not search medicines.</p>}
    {(medicines.data ?? []).filter(m => !direct || (allowed.data ?? []).some(a => a.itemId === m.id && a.enabled && ['PHARMACY_ONLY_BTC', 'PHARMACY_ONLY_OTC', 'GENERAL_SALES'].includes(a.schedule ?? '')))
      .map(m => <button key={m.id} type="button" className="btn btn-secondary" style={{ display: 'block', margin: 'var(--space-2) 0' }} disabled={!m.selectable}
        onClick={() => { setItem(m); setDoseUnit(isAutomaticForm(m.form) ? m.unit ?? '' : 'mL'); setSupplyUnit(''); setSupplyMode('PILL'); setRoute('Oral'); setSuccess(''); }}>
        {m.name} · {m.strength} · {m.form} {m.selectable === false ? `· ${m.unselectableReason}` : ''}
      </button>)}
    {item && <section style={{ border: '1px solid var(--border)', padding: 'var(--space-3)', marginTop: 'var(--space-3)' }}>
      <h3>{item.name} · {item.strength}</h3>
      {direct && <p>Direct supply: {item.regulatorySchedule}. Facility approval is checked again when dispensing.</p>}
      {(!direct || visit.pregnancyPromptRequired) && <label>Pregnancy status <select className="clinical-control" value={pregnancy} onChange={e => setPregnancy(e.target.value)} required={direct && visit.pregnancyPromptRequired}><option value="">Choose</option><option value="YES">Yes</option><option value="NO">No</option><option value="UNKNOWN">Unknown</option></select></label>}
      <label>Dose per administration <input className="clinical-control" type="number" min="0.001" step="any" value={dose} onChange={e => setDose(Number(e.target.value))} /></label>
      <label>Dose unit <input className="clinical-control" value={doseUnit} readOnly={automatic} onChange={e => setDoseUnit(e.target.value)} /></label>
      <label>Frequency <select className="clinical-control" value={frequency} onChange={e => setFrequency(e.target.value as typeof frequency)}>{(['STAT', 'OD', 'BD', 'TDS', 'QDS', 'PRN', 'OTHER'] as const).map(f => <option key={f}>{f}</option>)}</select></label>
      {!['STAT', 'PRN', 'OTHER'].includes(frequency) && <label>Duration in days <input className="clinical-control" type="number" min="1" value={days} onChange={e => setDays(Number(e.target.value))} /></label>}
      {(automatic && ['PRN', 'OTHER'].includes(frequency) || !automatic) && <label>Supply quantity <input className="clinical-control" type="number" min="1" step="1" value={supply} onChange={e => setSupply(Number(e.target.value))} /></label>}
      {!automatic && <label>Approved package <select className="clinical-control" value={supplyUnit} onChange={e => setSupplyUnit(e.target.value)}><option value="">Choose package</option>
        {(packages.data ?? []).filter(p => p.status === 'APPROVED').map(p => <option key={p.id} value={p.unit}>{p.unit} · {p.factor} {baseUnit}</option>)}</select></label>}
      {rule && <label>Supply as <select className="clinical-control" value={effectiveMode} disabled={rule.mode === 'PACK_ONLY'} onChange={e => setSupplyMode(e.target.value as 'PILL' | 'PACK')}>
        {rule.mode === 'PILLS_OR_PACKS' && <option value="PILL">Individual {baseUnit}</option>}<option value="PACK">Full {rule.unit}</option>
      </select></label>}
      <p>Treatment quantity: {baseQuantity || '—'} {baseUnit}. Quantity to supply: {supplyBase || '—'} {baseUnit}{effectiveMode === 'PACK' && rule ? ` (${supplyBase / rule.factor} ${rule.unit})` : ''}.</p>
      <p>Charge before payment: {totalPrice == null ? 'Price not assigned for this supply unit' : formatMoney(totalPrice, 'TZS')}</p>
      <label>Administration route {routes.data?.routes?.length ? <select className="clinical-control" value={route} onChange={e => setRoute(e.target.value)}><option value="">Choose route</option>{routes.data.routes.map(r => <option key={r} value={r}>{r}</option>)}</select> : <input className="clinical-control" value={route} onChange={e => setRoute(e.target.value)} />}</label>
      <label>Additional instructions <textarea className="clinical-control" value={instructions} onChange={e => setInstructions(e.target.value)} /></label>
      {send.isError && <p role="alert">{send.error instanceof Error ? send.error.message : 'Could not place order.'}</p>}
      <button type="button" className="btn btn-primary" disabled={!canSend || send.isPending} onClick={() => send.mutate()}>{direct ? 'Authorize supply and bill medicine' : 'Sign new prescription and bill medicine'}</button>
    </section>}
    {success && <p role="status">{success}</p>}
  </div>;
}
