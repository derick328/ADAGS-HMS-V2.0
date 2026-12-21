import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { searchPatients, type PatientSearchResult } from '../../shared/api/patients';
import { cancelPrescriptionVisit, createPrescriptionVisit, fetchPrescriptionVisitPrescribers, fetchReceptionPrescriptionVisits, uploadPrescriptionVisitDocument } from '../../shared/api/prescriptionVisits';
import { useAuth } from '../../shared/auth/AuthProvider';
import { useAdminFacilityId } from '../../shared/auth/useFacilityScope';
import { PageHeader } from '../../shared/components/PageHeader';
import { formatDateTime } from '../../shared/format/date';

export function PrescriptionPatientsPage() {
  const { accessToken } = useAuth();
  const facilityId = useAdminFacilityId();
  const queryClient = useQueryClient();
  const [name, setName] = useState('');
  const [searched, setSearched] = useState('');
  const [selected, setSelected] = useState<PatientSearchResult | null>(null);
  const [identifier, setIdentifier] = useState('');
  const [route, setRoute] = useState<'DIRECT_PHARMACY' | 'EXTERNAL_DOCUMENT'>('DIRECT_PHARMACY');
  const [prescriberId, setPrescriberId] = useState('');
  const [createdId, setCreatedId] = useState<string | null>(null);
  const [file, setFile] = useState<File | null>(null);
  const [message, setMessage] = useState('');
  const [cancelId, setCancelId] = useState<string | null>(null);
  const [cancelReason, setCancelReason] = useState('');
  const patients = useQuery({ queryKey: ['prescription-patients', 'search', searched],
    queryFn: () => searchPatients(searched, accessToken as string), enabled: !!accessToken && searched.length > 0 });
  const prescribers = useQuery({ queryKey: ['prescription-visits', 'prescribers', facilityId],
    queryFn: () => fetchPrescriptionVisitPrescribers(facilityId as string, accessToken as string), enabled: !!facilityId && !!accessToken });
  const visits = useQuery({ queryKey: ['prescription-visits', 'reception', facilityId],
    queryFn: () => fetchReceptionPrescriptionVisits(facilityId as string, accessToken as string), enabled: !!facilityId && !!accessToken,
    refetchInterval: 15000 });
  const create = useMutation({ mutationFn: () => createPrescriptionVisit({ patientId: selected?.id as string, facilityId: facilityId as string, route,
    assignedPrescriberId: route === 'EXTERNAL_DOCUMENT' ? prescriberId : undefined }, accessToken as string),
    onSuccess: (visit) => { setCreatedId(visit.id ?? null); setMessage(route === 'DIRECT_PHARMACY' ? 'Patient sent to pharmacy.' : 'Visit created. Upload the outside document now.');
      void queryClient.invalidateQueries({ queryKey: ['prescription-visits'] }); },
  });
  const upload = useMutation({ mutationFn: ({ id, document }: { id: string; document: File }) => uploadPrescriptionVisitDocument(id, document, accessToken as string),
    onSuccess: () => { setMessage('Document uploaded. The prescriber can now review the patient.'); setFile(null); setCreatedId(null);
      void queryClient.invalidateQueries({ queryKey: ['prescription-visits'] }); },
  });
  const cancel = useMutation({ mutationFn: () => cancelPrescriptionVisit(cancelId as string, cancelReason.trim(), accessToken as string),
    onSuccess: () => { setMessage('Visit cancelled.'); setCancelId(null); setCancelReason(''); void queryClient.invalidateQueries({ queryKey: ['prescription-visits'] }); } });
  const matchesIdentifier = !!selected && !!identifier.trim() && [selected.hospitalNo, selected.phone, selected.dateOfBirth]
    .some(v => v != null && v.trim().toLowerCase() === identifier.trim().toLowerCase());

  return <div className="staff-workspace-page">
    <PageHeader title={<>Prescription patients</>} description={<>Route a patient to pharmacy, or to a prescriber for an outside hospital document. No consultation is opened.</>} />
    <section className="card" style={{ padding: 'var(--space-4)', marginBottom: 'var(--space-4)' }}>
      <h2>Find the patient</h2>
      <p>Ask for their full name. Confirm the record with a hospital number, phone number, or date of birth before routing.</p>
      <form onSubmit={e => { e.preventDefault(); setSearched(name.trim()); setSelected(null); setIdentifier(''); }} className="clinical-filter-bar">
        <input className="clinical-control" aria-label="Patient full name" placeholder="Full name" value={name} onChange={e => setName(e.target.value)} required />
        <button className="btn btn-primary" type="submit">Search</button>
      </form>
      {patients.isError && <p role="alert">Could not search patients. Try again.</p>}
      {searched && patients.data?.length === 0 && <p>No matching record. <Link to="/receptionist/patient-intake">Register the patient with the normal required details</Link>, then return here.</p>}
      {(patients.data ?? []).map(patient => <button key={patient.id} type="button" className="btn btn-secondary"
        onClick={() => { setSelected(patient); setIdentifier(''); setCreatedId(null); }}
        style={{ display: 'block', margin: 'var(--space-2) 0' }}>
        {patient.fullName} · {patient.hospitalNo} · {patient.dateOfBirth || 'DOB unavailable'}
      </button>)}
      {selected && <div style={{ marginTop: 'var(--space-3)' }}>
        <strong>{selected.fullName}</strong>
        <label style={{ display: 'block', marginTop: 'var(--space-2)' }}>Confirm hospital number, phone, or date of birth
          <input className="clinical-control" value={identifier} onChange={e => setIdentifier(e.target.value)} autoComplete="off" />
        </label>
        {identifier && !matchesIdentifier && <p role="alert">Identifier does not match this patient record.</p>}
        <label style={{ display: 'block', marginTop: 'var(--space-2)' }}>Route
          <select className="clinical-control" value={route} onChange={e => setRoute(e.target.value as typeof route)}>
            <option value="DIRECT_PHARMACY">Direct pharmacy · approved non-prescription medicines only</option>
            <option value="EXTERNAL_DOCUMENT">Outside hospital document · prescriber review</option>
          </select>
        </label>
        {route === 'EXTERNAL_DOCUMENT' && <label style={{ display: 'block', marginTop: 'var(--space-2)' }}>Assign a prescriber
          <select className="clinical-control" value={prescriberId} onChange={e => setPrescriberId(e.target.value)}>
            <option value="">Choose an available prescriber</option>
            {(prescribers.data ?? []).map(p => <option key={p.id} value={p.id}>{p.username}</option>)}
          </select>
        </label>}
        {create.isError && <p role="alert">{create.error instanceof Error ? create.error.message : 'Could not create visit.'}</p>}
        {!createdId && <button type="button" className="btn btn-primary" disabled={!matchesIdentifier || !facilityId || create.isPending || (route === 'EXTERNAL_DOCUMENT' && !prescriberId)}
          onClick={() => create.mutate()}>Send patient</button>}
        {createdId && route === 'EXTERNAL_DOCUMENT' && <div style={{ marginTop: 'var(--space-3)' }}>
          <label>Outside hospital certificate or prescription (PDF, JPEG or PNG, up to 10 MB)
            <input type="file" accept="application/pdf,image/jpeg,image/png" onChange={e => setFile(e.target.files?.[0] ?? null)} />
          </label>
          {upload.isError && <p role="alert">{upload.error instanceof Error ? upload.error.message : 'Upload failed.'}</p>}
          <button type="button" className="btn btn-primary" disabled={!file || upload.isPending} onClick={() => file && upload.mutate({ id: createdId, document: file })}>Upload and send to prescriber</button>
        </div>}
        {message && <p role="status">{message}</p>}
      </div>}
    </section>
    <section className="card" style={{ padding: 'var(--space-4)' }}>
      <h2>Recent prescription patients</h2>
      {visits.isError && <p role="alert">Could not load prescription visits.</p>}
      {(visits.data ?? []).map(v => <div key={v.id} style={{ padding: 'var(--space-2) 0', borderBottom: '1px solid var(--border-subtle)' }}>
        <strong>{v.patientName}</strong> · {v.hospitalNumber} · {v.route === 'DIRECT_PHARMACY' ? 'Direct pharmacy' : 'Outside document'} · {v.status} · {v.createdAt ? formatDateTime(v.createdAt) : ''}
        {v.declinedReason && <p>Reason: {v.declinedReason}</p>}
        {v.status === 'DOCUMENT_PENDING' && <div><input type="file" accept="application/pdf,image/jpeg,image/png" onChange={e => setFile(e.target.files?.[0] ?? null)} />
          <button className="btn btn-secondary" disabled={!file || upload.isPending} onClick={() => file && v.id && upload.mutate({ id: v.id, document: file })}>Upload document</button></div>}
        {v.id && ['DOCUMENT_PENDING', 'WAITING_PHARMACY', 'WAITING_PRESCRIBER'].includes(v.status ?? '') &&
          <button type="button" className="btn btn-ghost" onClick={() => setCancelId(v.id as string)}>Cancel visit</button>}
        {cancelId === v.id && <div><label>Cancellation reason <input className="clinical-control" value={cancelReason} onChange={e => setCancelReason(e.target.value)} /></label>
          <button type="button" className="btn btn-secondary" disabled={!cancelReason.trim() || cancel.isPending} onClick={() => cancel.mutate()}>Confirm cancellation</button>
          {cancel.isError && <p role="alert">Could not cancel visit.</p>}</div>}
      </div>)}
      {!visits.isLoading && !visits.data?.length && <p>No prescription patients yet.</p>}
    </section>
  </div>;
}
