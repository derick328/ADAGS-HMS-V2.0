import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { completePrescriptionDemographics, DuplicatePatientError, registerPrescriptionPatient, searchPatients, type PatientSearchResult } from '../../shared/api/patients';
import { cancelPrescriptionVisit, createPrescriptionVisit, fetchPrescriptionVisitPrescribers, fetchReceptionPrescriptionVisits, uploadPrescriptionVisitDocument } from '../../shared/api/prescriptionVisits';
import { useAuth } from '../../shared/auth/AuthProvider';
import { useAdminFacilityId } from '../../shared/auth/useFacilityScope';
import { usePermission } from '../../shared/auth/usePermission';
import { PageHeader } from '../../shared/components/PageHeader';
import { formatDateTime } from '../../shared/format/date';
import { isTanzaniaRegion } from '../../shared/tanzaniaRegions';
import { RegionCombobox } from '../../shared/components/RegionCombobox';

export function PrescriptionPatientsPage() {
  const { accessToken } = useAuth();
  const facilityId = useAdminFacilityId();
  const queryClient = useQueryClient();
  const canRegister = usePermission('PATIENT_CREATE');
  const [name, setName] = useState('');
  const [searched, setSearched] = useState('');
  const [selected, setSelected] = useState<PatientSearchResult | null>(null);
  const [route, setRoute] = useState<'DIRECT_PHARMACY' | 'EXTERNAL_DOCUMENT'>('DIRECT_PHARMACY');
  const [prescriberId, setPrescriberId] = useState('');
  const [createdId, setCreatedId] = useState<string | null>(null);
  const [file, setFile] = useState<File | null>(null);
  const [message, setMessage] = useState('');
  const [cancelId, setCancelId] = useState<string | null>(null);
  const [cancelReason, setCancelReason] = useState('');
  const [showQuickRegister, setShowQuickRegister] = useState(false);
  const [givenName, setGivenName] = useState('');
  const [familyName, setFamilyName] = useState('');
  const [phone, setPhone] = useState('');
  const [location, setLocation] = useState('');
  const [region, setRegion] = useState('');
  const [registrationAge, setRegistrationAge] = useState('');
  const [registrationGender, setRegistrationGender] = useState('');
  const [demographicsPatientId, setDemographicsPatientId] = useState<string | null>(null);
  const [ageYears, setAgeYears] = useState('');
  const [gender, setGender] = useState('');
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
  const quickRegister = useMutation({ mutationFn: () => registerPrescriptionPatient({ givenName: givenName.trim(),
    familyName: familyName.trim(), phone: phone.trim(), region: region.trim() || undefined,
    location: location.trim() || undefined, ageYears: Number(registrationAge), gender: registrationGender,
    facilityId: facilityId as string }, accessToken as string),
    onSuccess: patient => { setSelected({ id: patient.id, fullName: patient.fullName, hospitalNo: patient.hospitalNo,
      phone: patient.phone, dateOfBirth: patient.dateOfBirth, dobIsEstimated: patient.dobIsEstimated });
      setShowQuickRegister(false); setCreatedId(null);
      setMessage('Patient registered. Select a route to continue.');
      void queryClient.invalidateQueries({ queryKey: ['prescription-patients'] }); }, });
  const completeDemographics = useMutation({ mutationFn: () => completePrescriptionDemographics(demographicsPatientId as string,
    { facilityId: facilityId as string, ageYears: Number(ageYears), gender }, accessToken as string),
    onSuccess: () => { setDemographicsPatientId(null); setAgeYears(''); setGender('');
      setMessage('Age and gender recorded. Medicine orders are now available.');
      void queryClient.invalidateQueries({ queryKey: ['prescription-visits'] }); }, });
  return <div className="staff-workspace-page">
    <PageHeader title={<>Prescription patients</>} description={<>Route a patient to pharmacy, or to a prescriber for an outside hospital document. No consultation is opened.</>} />
    <section className="card" style={{ padding: 'var(--space-4)', marginBottom: 'var(--space-4)' }}>
      <h2>Find the patient</h2>
      <p>Search by full name, then select the patient to route.</p>
      <form onSubmit={e => { e.preventDefault(); setSearched(name.trim()); setSelected(null); }} className="clinical-filter-bar">
        <input className="clinical-control" aria-label="Patient full name" placeholder="Full name" value={name} onChange={e => setName(e.target.value)} required />
        <button className="btn btn-primary" type="submit">Search</button>
      </form>
      {patients.isError && <p role="alert">Could not search patients. Try again.</p>}
      {searched && patients.data?.length === 0 && <p>No matching record. Use quick registration below for a prescription-only visit, or <Link to="/receptionist/patient-intake">open normal patient intake</Link>.</p>}
      {(patients.data ?? []).map(patient => <button key={patient.id} type="button" className="btn btn-secondary"
        onClick={() => { setSelected(patient); setCreatedId(null); }}
        style={{ display: 'block', margin: 'var(--space-2) 0' }}>
        {patient.fullName} · {patient.hospitalNo} · {patient.dateOfBirth || 'DOB unavailable'}
      </button>)}
      {canRegister && <div style={{ marginTop: 'var(--space-3)' }}>
        <button type="button" className="btn btn-secondary" onClick={() => setShowQuickRegister(!showQuickRegister)}>
          {showQuickRegister ? 'Cancel quick registration' : 'Register prescription-only patient'}
        </button>
        {showQuickRegister && <form onSubmit={e => { e.preventDefault(); quickRegister.mutate(); }} style={{ marginTop: 'var(--space-3)' }}>
          <p>Search first to avoid a duplicate. This creates a patient record with an estimated date of birth and hospital number.</p>
          <label>Given name <input className="clinical-control" value={givenName} onChange={e => setGivenName(e.target.value)} required /></label>
          <label>Family name <input className="clinical-control" value={familyName} onChange={e => setFamilyName(e.target.value)} required /></label>
          <label>Phone <input className="clinical-control" value={phone} onChange={e => setPhone(e.target.value)} required /></label>
          <RegionCombobox label="Region (optional)" value={region} onChange={setRegion} />
          {region && !isTanzaniaRegion(region) && <p role="alert">Choose a Tanzania region from the list.</p>}
          <label>Location (optional) <input className="clinical-control" value={location} onChange={e => setLocation(e.target.value)} placeholder="Street or village" /></label>
          <label>Age in years <input className="clinical-control" type="number" min="0" max="120" step="1" value={registrationAge} onChange={e => setRegistrationAge(e.target.value)} required /></label>
          <label>Gender <select className="clinical-control" value={registrationGender} onChange={e => setRegistrationGender(e.target.value)} required>
            <option value="">Choose</option><option value="MALE">Male</option><option value="FEMALE">Female</option>
            <option value="OTHER">Other</option><option value="PREFER_NOT_TO_SAY">Prefer not to say</option>
          </select></label>
          {quickRegister.isError && <p role="alert">{quickRegister.error instanceof DuplicatePatientError
            ? 'A similar patient already exists. Search and select the existing record.'
            : quickRegister.error instanceof Error ? quickRegister.error.message : 'Could not register patient.'}</p>}
          <button className="btn btn-primary" type="submit" disabled={!facilityId || quickRegister.isPending || (!!region && !isTanzaniaRegion(region))}>Register patient</button>
        </form>}
      </div>}
      {selected && <div style={{ marginTop: 'var(--space-3)' }}>
        <strong>{selected.fullName}</strong>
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
        {!createdId && <button type="button" className="btn btn-primary" disabled={!facilityId || create.isPending || (route === 'EXTERNAL_DOCUMENT' && !prescriberId)}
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
        <p>Region: {v.region || 'Pending'} · Location: {v.location || 'Pending'} · Demographics: {v.demographicsReady ? 'Ready' : 'Age and gender pending'}</p>
        {!v.demographicsReady && v.patientId && <button type="button" className="btn btn-secondary" onClick={() => setDemographicsPatientId(v.patientId as string)}>Record age and gender</button>}
        {demographicsPatientId === v.patientId && <form onSubmit={e => { e.preventDefault(); completeDemographics.mutate(); }}>
          <label>Age in years <input className="clinical-control" type="number" min="0" max="120" value={ageYears} onChange={e => setAgeYears(e.target.value)} required /></label>
          <label>Gender <select className="clinical-control" value={gender} onChange={e => setGender(e.target.value)} required>
            <option value="">Choose</option><option value="MALE">Male</option><option value="FEMALE">Female</option>
            <option value="OTHER">Other</option><option value="PREFER_NOT_TO_SAY">Prefer not to say</option>
          </select></label>
          {completeDemographics.isError && <p role="alert">{completeDemographics.error instanceof Error ? completeDemographics.error.message : 'Could not save demographics.'}</p>}
          <button type="submit" className="btn btn-primary" disabled={!ageYears || !gender || completeDemographics.isPending}>Save demographics</button>
        </form>}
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
