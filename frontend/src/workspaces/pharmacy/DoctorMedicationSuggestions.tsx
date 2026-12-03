import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { authFetch } from '../../shared/api/client';
import { useAuth } from '../../shared/auth/AuthProvider';

type Suggestion = { id: string; medicineName: string; details: string; suggestedAt: string };
const PAGE_SIZE = 15;

export function DoctorMedicationSuggestions() {
  const { accessToken } = useAuth();
  const [page, setPage] = useState(0);
  const { data, isLoading, isError } = useQuery({
    queryKey: ['medicine-suggestions', page],
    queryFn: () => authFetch<Suggestion[]>(`/api/medicine-suggestions?page=${page}&pageSize=${PAGE_SIZE}`, accessToken as string),
    enabled: !!accessToken,
  });
  return <section className="workspace-panel" style={{ marginTop: 'var(--space-5)' }}>
    <h2>Doctor medication suggestions</h2>
    {isLoading ? <p>Loading suggestions…</p> : isError ? <p role="alert">Could not load suggestions.</p> :
      data?.length ? <ul>{data.map(item => <li key={item.id}><strong>{item.medicineName}</strong> — {item.details}</li>)}</ul> : <p>No suggestions on this page.</p>}
    <nav aria-label="Suggestion pages" style={{ display: 'flex', gap: 'var(--space-3)', alignItems: 'center' }}>
      <button type="button" className="btn btn-secondary" disabled={page === 0} onClick={() => setPage(page - 1)}>Previous</button>
      <span>Page {page + 1}</span>
      <button type="button" className="btn btn-secondary" disabled={!data || data.length < PAGE_SIZE} onClick={() => setPage(page + 1)}>Next</button>
    </nav>
  </section>;
}
