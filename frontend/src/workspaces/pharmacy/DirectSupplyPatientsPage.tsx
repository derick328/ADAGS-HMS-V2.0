import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { fetchPharmacyPrescriptionVisits, fetchPrescriptionVisit } from '../../shared/api/prescriptionVisits';
import { useAuth } from '../../shared/auth/AuthProvider';
import { useAdminFacilityId } from '../../shared/auth/useFacilityScope';
import { PageHeader } from '../../shared/components/PageHeader';
import { PrescriptionVisitOrderForm } from '../../shared/components/PrescriptionVisitOrderForm';

export function DirectSupplyPatientsPage() {
  const { accessToken } = useAuth();
  const facilityId = useAdminFacilityId();
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const queue = useQuery({ queryKey: ['prescription-visits', 'pharmacy', facilityId],
    queryFn: () => fetchPharmacyPrescriptionVisits(facilityId as string, accessToken as string), enabled: !!facilityId && !!accessToken, refetchInterval: 15000 });
  const visit = useQuery({ queryKey: ['prescription-visits', selectedId], queryFn: () => fetchPrescriptionVisit(selectedId as string, accessToken as string), enabled: !!selectedId && !!accessToken, refetchInterval: 15000 });
  return <div className="staff-workspace-page">
    <PageHeader title={<>Direct pharmacy patients</>} description={<>Supply facility approved non-prescription medicines. Medicine charges follow normal payment and dispensing checks.</>} />
    {queue.isError && <p role="alert">Could not load direct pharmacy patients.</p>}
    <section className="card" style={{ padding: 'var(--space-4)', marginBottom: 'var(--space-4)' }}>
      <h2>Waiting patients</h2>
      {(queue.data ?? []).map(v => <button key={v.id} type="button" className="btn btn-secondary" style={{ display: 'block', margin: 'var(--space-2) 0' }} onClick={() => setSelectedId(v.id ?? null)}>
        {v.patientName} · {v.hospitalNumber} · {v.status}
      </button>)}
      {!queue.isLoading && queue.data?.length === 0 && <p>No direct pharmacy patients are waiting.</p>}
    </section>
    {visit.data && <section className="card" style={{ padding: 'var(--space-4)' }}><h2>{visit.data.patientName}</h2><p>Hospital number: {visit.data.hospitalNumber}</p>
      <PrescriptionVisitOrderForm visit={visit.data} /></section>}
  </div>;
}
