import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState, type FormEvent } from 'react';
import { fetchAllergiesByPatient } from '../../shared/api/clinical';
import { fetchAttendedEncounters, type AttendedEncounter } from '../../shared/api/consultationCorrections';
import { searchItems } from '../../shared/api/items';
import { placeLabOrder } from '../../shared/api/labOrders';
import { fetchLabTests } from '../../shared/api/labTests';
import { placePrescription } from '../../shared/api/prescriptions';
import { useAuth } from '../../shared/auth/AuthProvider';
import { usePermission } from '../../shared/auth/usePermission';
import { formatDateTime } from '../../shared/format/date';

function encounterStateLabel(state?: string): string {
  if (state === 'CONSULT_COMPLETE') return 'Consultation completed';
  return state ? state.replaceAll('_', ' ').toLowerCase().replace(/^\w/, letter => letter.toUpperCase()) : 'Unknown status';
}

export function PatientRequestsPanel({ patientId }: { patientId: string }) {
  const { accessToken } = useAuth();
  const qc = useQueryClient();
  const canLab = usePermission('LAB_ORDER_CREATE');
  const canRx = usePermission('PRESCRIPTION_CREATE');
  const [encounterId, setEncounterId] = useState('');
  const [kind, setKind] = useState<'LAB' | 'RX'>(canLab ? 'LAB' : 'RX');
  const [labCode, setLabCode] = useState('');
  const [indication, setIndication] = useState('');
  const [urgency, setUrgency] = useState<'ROUTINE' | 'URGENT' | 'STAT'>('ROUTINE');
  const [medicineSearch, setMedicineSearch] = useState('');
  const [itemId, setItemId] = useState('');
  const [quantity, setQuantity] = useState('');
  const [instructions, setInstructions] = useState('');
  const [message, setMessage] = useState('');

  const attended = useQuery({ queryKey: ['consultation-corrections', 'attended', patientId], queryFn: () => fetchAttendedEncounters(accessToken as string, { patientId }), enabled: !!accessToken });
  const encounters: AttendedEncounter[] = (attended.data ?? []).filter(e => e.patientId === patientId);
  const selectedEncounter = encounters.find(e => e.id === encounterId) ?? encounters[0];
  const labs = useQuery({ queryKey: ['lab-tests'], queryFn: () => fetchLabTests(accessToken as string), enabled: !!accessToken && canLab });
  const medicines = useQuery({ queryKey: ['items', 'search', medicineSearch], queryFn: () => searchItems(medicineSearch, accessToken as string), enabled: !!accessToken && canRx && medicineSearch.trim().length >= 2 });
  const allergies = useQuery({ queryKey: ['allergies', patientId], queryFn: () => fetchAllergiesByPatient(patientId, accessToken as string), enabled: !!accessToken && canRx });
  const create = useMutation({
    mutationFn: () => {
      if (!selectedEncounter?.id) throw new Error('Choose an encounter you attended.');
      if (kind === 'LAB') return placeLabOrder({ encounterId: selectedEncounter.id, labTestCode: labCode, clinicalIndication: indication, urgency }, accessToken as string);
      return placePrescription({ encounterId: selectedEncounter.id, itemId, quantityPrescribed: Number(quantity), dosageInstructions: instructions, substitutionAllowed: false }, accessToken as string);
    },
    onSuccess: () => {
      setMessage(kind === 'LAB' ? 'Lab request placed.' : 'Prescription placed.');
      void qc.invalidateQueries({ queryKey: kind === 'LAB' ? ['lab-orders', 'mine'] : ['prescriptions', 'mine'] });
    },
  });
  const submit = (event: FormEvent) => { event.preventDefault(); setMessage(''); create.mutate(); };

  if (!canLab && !canRx) return null;
  return <section className="workspace-panel patient-request-card" aria-label="New patient request">
    <h2>New request</h2>
    {attended.isLoading ? <p className="patient-request-message">Loading attended encounters…</p> : attended.isError ? <p className="patient-request-message" role="alert">Could not load attended encounters. <button type="button" className="btn btn-secondary" onClick={() => { void attended.refetch(); }}>Try again</button></p> : encounters.length === 0 ? <p className="patient-request-message">You can place requests only for a patient whose consultation you attended.</p> :
    <form className="patient-request-form" onSubmit={submit}>
      <label>Encounter
        <select className="clinical-control" value={selectedEncounter?.id ?? ''} onChange={e => setEncounterId(e.target.value)}>
          {encounters.filter(e => e.id).map(e => <option key={e.id} value={e.id}>{formatDateTime(e.createdAt)} · {encounterStateLabel(e.state)}</option>)}
        </select>
      </label>
      <label>Request type
        <select className="clinical-control" value={kind} onChange={e => setKind(e.target.value as 'LAB' | 'RX')}>
          {canLab && <option value="LAB">Lab test</option>}{canRx && <option value="RX">Prescription</option>}
        </select>
      </label>
      {kind === 'LAB' ? <>
        <label>Lab test
          <select className="clinical-control" required value={labCode} onChange={e => setLabCode(e.target.value)}>
            <option value="">Choose a test…</option>{(labs.data ?? []).filter(t => t.active).map(t => <option key={t.id} value={t.code}>{t.name}</option>)}
          </select>
        </label>
        <label>Urgency<select className="clinical-control" value={urgency} onChange={e => setUrgency(e.target.value as typeof urgency)}><option value="ROUTINE">Routine</option><option value="URGENT">Urgent</option><option value="STAT">Stat</option></select></label>
        <label className="patient-request-wide">Clinical indication<input className="clinical-control" required value={indication} onChange={e => setIndication(e.target.value)} /></label>
      </> : <>
        <label className="patient-request-wide">Medicine search<input className="clinical-control" value={medicineSearch} onChange={e => { setMedicineSearch(e.target.value); setItemId(''); }} placeholder="Type at least 2 letters" /></label>
        <div className="patient-request-wide patient-request-allergies" role={(allergies.data ?? []).length ? 'alert' : 'status'} data-warning={(allergies.data ?? []).length > 0}><strong>Allergies:</strong> {allergies.isLoading ? 'Loading…' : allergies.isError ? 'Could not load allergies. Check before prescribing.' : (allergies.data ?? []).length ? (allergies.data ?? []).map(a => `${a.description} (${a.reaction ?? 'reaction not recorded'})`).join('; ') : 'No allergies recorded'}</div>
        <label>Medicine
          <select className="clinical-control" required value={itemId} onChange={e => setItemId(e.target.value)}>
            <option value="">Choose a medicine…</option>{(medicines.data ?? []).map(item => <option key={item.id} value={item.id} disabled={!item.selectable}>{item.name}{item.strength ? ` · ${item.strength}` : ''}{!item.selectable ? ` · ${item.unselectableReason ?? 'Unavailable'}` : ''}</option>)}
          </select>
        </label>
        <label>Quantity (base units)<input className="clinical-control" type="number" min="0.000001" step="any" required value={quantity} onChange={e => setQuantity(e.target.value)} /></label>
        <label className="patient-request-wide">Dosage instructions<input className="clinical-control" required value={instructions} onChange={e => setInstructions(e.target.value)} /></label>
      </>}
      {message && <p className="patient-request-wide" role="status">{message}</p>}{create.error && <p className="patient-request-wide form-error" role="alert">{create.error.message}</p>}
      <div className="patient-request-wide patient-request-actions"><button className="btn btn-primary" disabled={create.isPending || (kind === 'RX' && (allergies.isLoading || allergies.isError))}>{create.isPending ? 'Placing…' : 'Place request'}</button></div>
    </form>}
  </section>;
}
