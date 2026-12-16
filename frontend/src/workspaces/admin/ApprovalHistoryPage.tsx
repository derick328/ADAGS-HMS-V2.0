import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { fetchMyApprovalHistory } from '../../shared/api/approvalHistory';
import { useAuth } from '../../shared/auth/AuthProvider';
import { FeedbackState } from '../../shared/components/FeedbackState';
import { TableRegion } from '../../shared/components/TableRegion';
import { formatDateTime } from '../../shared/format/date';

const PAGE_SIZE = 50;

export function ApprovalHistoryPage() {
  const { accessToken } = useAuth();
  const [page, setPage] = useState(0);
  const history = useQuery({
    queryKey: ['approval-history', page],
    queryFn: () => fetchMyApprovalHistory(page * PAGE_SIZE, PAGE_SIZE + 1, accessToken as string),
    enabled: !!accessToken,
  });
  const entries = history.data?.slice(0, PAGE_SIZE) ?? [];
  return <section className="staff-page-stack">
    <h2>My decision history</h2>
    <p>Approvals, rejections, and packaging configurations you completed, newest first.</p>
    {history.isLoading ? <FeedbackState loading>Loading your history…</FeedbackState> :
      history.isError ? <p role="alert">Could not load your history. <button type="button" className="link-button" onClick={() => void history.refetch()}>Retry</button></p> :
      entries.length === 0 ? <FeedbackState>{page === 0 ? 'You have not completed any decisions yet.' : 'No more decisions found.'}</FeedbackState> :
      <TableRegion label="My approval and proposal history"><table className="table">
        <thead><tr><th>When</th><th>Area</th><th>Item</th><th>Action</th><th>Note</th></tr></thead>
        <tbody>{entries.map(entry => <tr key={`${entry.category}-${entry.id}`}>
          <td>{formatDateTime(entry.decidedAt)}</td>
          <td>{entry.category}</td>
          <td>{entry.item}</td>
          <td>{entry.decision === 'CONFIGURED' ? 'Configured' : entry.decision === 'APPROVED' ? 'Approved' : 'Rejected'}</td>
          <td>{entry.note || '—'}</td>
        </tr>)}</tbody>
      </table></TableRegion>}
    <div className="stock-in-actions">
      <button type="button" className="btn btn-secondary" disabled={page === 0 || history.isFetching}
        onClick={() => setPage(current => current - 1)}>Previous</button>
      <span>Page {page + 1}</span>
      <button type="button" className="btn btn-secondary" disabled={history.isFetching || (history.data?.length ?? 0) <= PAGE_SIZE}
        onClick={() => setPage(current => current + 1)}>Next</button>
    </div>
  </section>;
}
