import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { declinePrescriptionVisit, fetchMyPrescriptionVisits, fetchPrescriptionVisit, fetchPrescriptionVisitDocument } from '../../shared/api/prescriptionVisits';
import { useAuth } from '../../shared/auth/AuthProvider';
import { PageHeader } from '../../shared/components/PageHeader';
import { PrescriptionVisitOrderForm } from '../../shared/components/PrescriptionVisitOrderForm';

export function OutsidePrescriptionPatientsPage() {
  const { accessToken } = useAuth();
  const queryClient = useQueryClient();
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [reason, setReason] = useState('');
  const [notice, setNotice] = useState('');
  const [documentUrl, setDocumentUrl] = useState('');
  const queue = useQuery({ queryKey: ['prescription-visits', 'mine'], queryFn: () => fetchMyPrescriptionVisits(accessToken as string),
    enabled: !!accessToken, refetchInterval: 15000 });
  const visit = useQuery({ queryKey: ['prescription-visits', selectedId], queryFn: () => fetchPrescriptionVisit(selectedId as string, accessToken as string),
    enabled: !!selectedId && !!accessToken, refetchInterval: 15000 });
  const document = useMutation({ mutationFn: () => fetchPrescriptionVisitDocument(selectedId as string, accessToken as string),
    onSuccess: result => setDocumentUrl(result.url) });
  const decline = useMutation({ mutationFn: () => declinePrescriptionVisit(selectedId as string, reason.trim(), accessToken as string),
    onSuccess: () => { setNotice('Visit declined and returned to reception.'); setSelectedId(null); setReason(''); void queryClient.invalidateQueries({ queryKey: ['prescription-visits'] }); } });
  return <div className="staff-workspace-page">
    <PageHeader title={<>Outside document prescriptions</>} description={<>Review the uploaded document and sign a new facility prescription. No consultation fee is posted.</>} />
    {queue.isError && <p role="alert">Could not load assigned patients.</p>}
    <section className="card" style={{ padding: 'var(--space-4)', marginBottom: 'var(--space-4)' }}>
      <h2>Assigned patients</h2>
      {(queue.data ?? []).map(v => <button key={v.id} type="button" className="btn btn-secondary" style={{ display: 'block', margin: 'var(--space-2) 0' }} onClick={() => { setSelectedId(v.id ?? null); setDocumentUrl(''); setNotice(''); }}>
        {v.patientName} · {v.hospitalNumber} · {v.status}
      </button>)}
      {!queue.isLoading && queue.data?.length === 0 && <p>No assigned outside document patients.</p>}
    </section>
    {notice && <p role="status">{notice}</p>}
    {visit.data && <section className="card" style={{ padding: 'var(--space-4)' }}>
      <h2>{visit.data.patientName}</h2><p>Hospital number: {visit.data.hospitalNumber}</p>
      <button className="btn btn-secondary" type="button" disabled={!visit.data.hasDocument || document.isPending} onClick={() => document.mutate()}>Open uploaded document</button>
      {documentUrl && <a className="btn btn-secondary" href={documentUrl} target="_blank" rel="noreferrer">View document (link expires in 15 minutes)</a>}
      {document.isError && <p role="alert">Could not open the document.</p>}
      <p>Review the document, patient identity, allergies, dose and medicine before signing.</p>
      {visit.data.status === 'WAITING_PRESCRIBER' && <div>
        <label>Reason to decline <textarea className="clinical-control" value={reason} onChange={e => setReason(e.target.value)} /></label>
        <button className="btn btn-secondary" type="button" disabled={!reason.trim() || decline.isPending} onClick={() => decline.mutate()}>Decline document</button>
        {decline.isError && <p role="alert">Could not decline this visit.</p>}
      </div>}
      <PrescriptionVisitOrderForm visit={visit.data} />
    </section>}
  </div>;
}
