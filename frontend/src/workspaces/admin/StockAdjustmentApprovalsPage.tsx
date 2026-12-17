import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { fetchPendingStockAdjustments, reviewStockAdjustment } from '../../shared/api/stockAdjustments';
import { fetchCurrentStock } from '../../shared/api/stockReports';
import { ApiError } from '../../shared/api/client';
import { useAuth } from '../../shared/auth/AuthProvider';
import { useMe } from '../../shared/auth/useMe';
import { usePermission } from '../../shared/auth/usePermission';
import { PageHeader } from '../../shared/components/PageHeader';
import { FeedbackState } from '../../shared/components/FeedbackState';
import { TableRegion } from '../../shared/components/TableRegion';
import { formatDateTime } from '../../shared/format/date';

export function StockAdjustmentApprovalsPage() {
  const { accessToken } = useAuth();
  const { data: me } = useMe();
  const canApprove = usePermission('STOCK_WRITE_OFF_APPROVE');
  const queryClient = useQueryClient();
  const [reasons, setReasons] = useState<Record<string, string>>({});
  const { data: pending, isLoading, isError, refetch } = useQuery({
    queryKey: ['stock-adjustments', 'pending'],
    queryFn: () => fetchPendingStockAdjustments(accessToken as string),
    enabled: !!accessToken && canApprove, refetchInterval: 15_000,
  });
  const { data: stock } = useQuery({ queryKey: ['stock-reports', 'current-stock'],
    queryFn: () => fetchCurrentStock(accessToken as string), enabled: !!accessToken && canApprove });
  const review = useMutation({ mutationFn: ({ id, approve }: { id: string; approve: boolean }) =>
    reviewStockAdjustment(id, approve, reasons[id]?.trim() ?? '', accessToken as string),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['stock-adjustments'] });
      void queryClient.invalidateQueries({ queryKey: ['stock-reports'] });
    },
  });
  return <>
    <PageHeader title={<>Stock adjustment approvals</>} description={<>Review pharmacist stock count and write-off requests.</>} />
    {!canApprove ? <FeedbackState>Approval permission is required.</FeedbackState> :
      isLoading ? <FeedbackState loading>Loading requests…</FeedbackState> :
      isError ? <div role="alert">Could not load requests. <button type="button" className="btn btn-secondary" onClick={() => void refetch()}>Retry</button></div> :
      !pending?.length ? <FeedbackState>No stock changes await approval.</FeedbackState> : <>
        {review.error && <p role="alert" className="field-error">{review.error instanceof ApiError ? review.error.message : 'Could not review request.'}</p>}
        <TableRegion label="Pending stock adjustments"><table className="table"><thead><tr>
          <th>Requested</th><th>Medicine and batch</th><th>Store</th><th>Change</th><th>Reason</th><th>Decision</th>
        </tr></thead><tbody>{pending.map((item) => {
          const batch = stock?.find((row) => row.batchId === item.batchId && row.storeId === item.storeId);
          const ownRequest = item.requestedBy === me?.userId;
          return <tr key={item.id}>
            <td>{formatDateTime(item.requestedAt)}</td>
            <td>{batch ? `${batch.itemName} · ${batch.batchNumber}` : item.batchId}</td>
            <td>{batch?.storeName ?? item.storeId}</td>
            <td>{item.type === 'DELETE_BATCH' && <strong>Delete batch · </strong>}{item.expectedStoreTotal != null ? `${item.expectedStoreTotal} → ${item.expectedStoreTotal + item.quantityDelta}` :
              item.expectedQuantity != null ? `${item.expectedQuantity} → ${item.expectedQuantity + item.quantityDelta}` :
              `${item.quantityDelta > 0 ? '+' : ''}${item.quantityDelta}`} {batch?.baseUnit ?? 'units'}</td>
            <td>{item.reason}</td>
            <td>{ownRequest ? 'Your request requires another approver' : <div>
              <label>Review note <input className="clinical-control" value={reasons[item.id] ?? ''}
                onChange={(event) => setReasons((current) => ({ ...current, [item.id]: event.target.value }))} /></label>
              <div className="stock-in-actions">
                <button type="button" className="btn btn-primary" disabled={review.isPending}
                  onClick={() => review.mutate({ id: item.id, approve: true })}>Approve</button>
                <button type="button" className="btn btn-secondary" disabled={review.isPending || !reasons[item.id]?.trim()}
                  onClick={() => review.mutate({ id: item.id, approve: false })}>Reject</button>
              </div>
            </div>}</td>
          </tr>;
        })}</tbody></table></TableRegion>
      </>}
  </>;
}
