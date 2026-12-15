import { FeedbackState } from '../../shared/components/FeedbackState';
import { PageHeader } from '../../shared/components/PageHeader';
import { TableRegion } from '../../shared/components/TableRegion';
import { zodResolver } from '@hookform/resolvers/zod';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { z } from 'zod';
import { Combobox } from '../../shared/components/Combobox';
import { searchLabRequestItems, type LabRequestItem } from '../../shared/api/labInventory';
import { createLabStockRequest, fetchMyLabStockRequests, confirmLabRequestReceipt, type LabStockRequestResponse } from '../../shared/api/labStockRequests';
import { fetchMyStore } from '../../shared/api/stores';
import { useAuth } from '../../shared/auth/AuthProvider';

const schema = z.object({
  itemId: z.string().min(1, 'Select an item'),
  itemLabel: z.string().optional(),
  requestedQuantity: z.coerce.number({ invalid_type_error: 'Enter a quantity' }).positive('Enter a quantity greater than zero'),
  requestNotes: z.string().max(500, 'Keep notes under 500 characters').optional(),
});
type Values = z.infer<typeof schema>;

// 15-lab-technician.md §11: request reagents from pharmacy.
// requestingStoreId is resolved automatically (GET /api/stores/mine,
// lazily provisioning the lab's sub-store) — no store picker needed.
export function StockRequestsPage() {
  const { accessToken } = useAuth();
  const queryClient = useQueryClient();
  const [selectedItem, setSelectedItem] = useState<LabRequestItem | null>(null);
  const [receiving, setReceiving] = useState<LabStockRequestResponse | null>(null);
  const [receivedQuantity, setReceivedQuantity] = useState('');
  const [discrepancyNote, setDiscrepancyNote] = useState('');
  const [receiptKey, setReceiptKey] = useState(() => crypto.randomUUID());

  const { data: store } = useQuery({
    queryKey: ['stores', 'mine'],
    queryFn: () => fetchMyStore(accessToken as string),
    enabled: accessToken != null,
  });

  const { data: requests, isLoading } = useQuery({
    queryKey: ['lab-stock-requests', 'mine'],
    queryFn: () => fetchMyLabStockRequests(accessToken as string),
    enabled: accessToken != null,
    refetchInterval: 15_000,
  });

  const {
    register,
    handleSubmit,
    reset,
    setValue,
    formState: { errors },
  } = useForm<Values>({ resolver: zodResolver(schema) });

  const submit = useMutation({
    mutationFn: (values: Values) =>
      createLabStockRequest(
        { itemId: values.itemId, requestedQuantity: values.requestedQuantity, requestingStoreId: store?.id as string, requestNotes: values.requestNotes || undefined },
        accessToken as string,
      ),
    onSuccess: () => {
      reset();
      setSelectedItem(null);
      queryClient.invalidateQueries({ queryKey: ['lab-stock-requests', 'mine'] });
    },
  });
  const acknowledge = useMutation({
    mutationFn: () => confirmLabRequestReceipt(receiving?.id as string, Number(receivedQuantity), discrepancyNote, receiptKey, accessToken as string),
    onSuccess: () => { setReceiving(null); setReceivedQuantity(''); setDiscrepancyNote('');
      queryClient.invalidateQueries({ queryKey: ['lab-stock-requests', 'mine'] }); },
  });

  return (
    <div>
      <PageHeader title={<>Stock requests</>} description={<>Request reagents and supplies, and track fulfilment from pharmacy.</>} />

      <form
        onSubmit={handleSubmit((v) => submit.mutate(v))}
        noValidate
        style={{ display: 'flex', flexDirection: 'column', gap: 'var(--space-3)', maxWidth: 480, background: 'var(--bg-surface)', border: '1px solid var(--border)', borderRadius: 'var(--radius-lg)', padding: 'var(--space-4)', marginBottom: 'var(--space-6)' }}
      >
        <div>
          <Combobox<LabRequestItem>
            label="Item"
            placeholder="Search reagents and supplies"
            search={(q) => store?.id ? searchLabRequestItems(store.id, q, accessToken as string) : Promise.resolve([])}
            getKey={(i) => i.id as string}
            renderOption={(i) => (
              <span>{i.name} · {i.code} · {i.unit}</span>
            )}
            onSelect={(i) => {
              setSelectedItem(i);
              setValue('itemId', i.id as string, { shouldValidate: true });
            }}
          />
          {selectedItem && (
            <div style={{ fontSize: 'var(--text-sm)', color: 'var(--text-secondary)', marginTop: 4 }}>
              Selected: <strong>{selectedItem.name}</strong>
              {selectedItem.unit && <> · {selectedItem.unit}</>}
            </div>
          )}
          {errors.itemId && <span className="field-error">{errors.itemId.message}</span>}
        </div>

        <div>
          <label htmlFor="quantity" style={{ display: 'block', fontSize: 'var(--text-sm)', marginBottom: 4 }}>
            Quantity {selectedItem?.unit ? `(${selectedItem.unit})` : '(base unit)'}
          </label>
          <input className="clinical-control" id="quantity" type="number" min="0.000001" step="any" {...register('requestedQuantity')} style={inputStyle} />
          {errors.requestedQuantity && <span className="field-error">{errors.requestedQuantity.message}</span>}
        </div>

        <div>
          <label htmlFor="notes" style={{ display: 'block', fontSize: 'var(--text-sm)', marginBottom: 4 }}>
            Notes (optional)
          </label>
          <textarea className="clinical-control" id="notes" rows={2} {...register('requestNotes')} style={inputStyle} />
          {errors.requestNotes && <span className="field-error">{errors.requestNotes.message}</span>}
        </div>

        {submit.error && (
          <div className="form-error" role="alert">
            Something went wrong. Try again.
          </div>
        )}

        <button type="submit" className="btn btn-primary" disabled={submit.isPending || !store} style={{ alignSelf: 'flex-start' }}>
          {submit.isPending ? 'Submitting…' : 'Request'}
        </button>
      </form>

      <div style={{ background: 'var(--bg-surface)', border: '1px solid var(--border)', borderRadius: 'var(--radius-lg)', overflow: 'hidden' }}>
        {isLoading ? (
          <FeedbackState loading>Loading…</FeedbackState>
        ) : (requests ?? []).length === 0 ? (
          <FeedbackState>No stock requests yet.</FeedbackState>
        ) : (
          <TableRegion label="Stock requests"><table className="table">
            <caption className="sr-only">Stock requests</caption>
            <thead>
              <tr>
                <th>Requested</th>
                <th>Released</th>
                <th>Physically received</th>
                <th>Status</th>
                <th>Notes</th>
                <th>Action</th>
              </tr>
            </thead>
            <tbody>
              {(requests ?? []).map((r) => (
                <tr key={r.id}>
                  <td className="tabular">{r.requestedQuantity}</td>
                  <td className="tabular">{r.releasedQuantity}</td>
                  <td className="tabular">{r.receivedQuantity ?? 0}</td>
                  <td>
                    <span className={`badge ${statusBadgeClass(r.status)}`}>{r.status}</span>
                    {(r.status === 'RELEASED' || r.status === 'PARTIALLY_RELEASED') && (
                      <div style={{ fontSize: 'var(--text-xs)', color: 'var(--text-muted)', marginTop: 2 }}>Issued into lab ledger; physical receipt pending</div>
                    )}
                  </td>
                  <td style={{ color: 'var(--text-secondary)', fontSize: 'var(--text-sm)' }}>{r.status === 'REJECTED' ? r.responseNotes : r.requestNotes}</td>
                  <td>{(r.releasedQuantity ?? 0) > (r.receivedQuantity ?? 0) && <button className="btn" type="button" onClick={() => { setReceiving(r); setReceiptKey(crypto.randomUUID()); setReceivedQuantity(String((r.releasedQuantity ?? 0) - (r.receivedQuantity ?? 0))); }}>Confirm receipt</button>}</td>
                </tr>
              ))}
            </tbody>
          </table></TableRegion>
        )}
      </div>
      {receiving && <form className="lab-stock-form" onSubmit={e => { e.preventDefault(); if (!acknowledge.isPending) acknowledge.mutate(); }}>
        <h3>Confirm physical receipt</h3><p>Issued quantity is already in the lab stock ledger. This acknowledgement does not add stock again.</p>
        <div className="lab-stock-form-grid"><label>Quantity physically received<input className="clinical-control" type="number" min="0" step="any" value={receivedQuantity} onChange={e => setReceivedQuantity(e.target.value)} /></label>
        <label>Discrepancy note, if received less than issued<input className="clinical-control" value={discrepancyNote} onChange={e => setDiscrepancyNote(e.target.value)} /></label></div>
        <button className="btn btn-primary" type="submit" disabled={acknowledge.isPending || Number(receivedQuantity) < 0 || Number(receivedQuantity) > (receiving.releasedQuantity ?? 0) - (receiving.receivedQuantity ?? 0) ||
          (Number(receivedQuantity) < (receiving.releasedQuantity ?? 0) - (receiving.receivedQuantity ?? 0) && !discrepancyNote.trim())}>{acknowledge.isPending ? 'Confirming…' : 'Confirm receipt'}</button>
        <button className="btn" type="button" onClick={() => setReceiving(null)}>Cancel</button>
        {acknowledge.isError && <p role="alert">Could not confirm physical receipt.</p>}
      </form>}
    </div>
  );
}

function statusBadgeClass(status?: string): string {
  switch (status) {
    case 'RELEASED':
      return 'badge-success';
    case 'PARTIALLY_RELEASED':
      return 'badge-info';
    case 'REJECTED':
      return 'badge-critical';
    case 'CLOSED':
      return 'badge-neutral';
    default:
      return 'badge-warning';
  }
}

const inputStyle: React.CSSProperties = {
  width: '100%',
  padding: 'var(--space-2)',
  border: '1px solid var(--border-strong)',
  borderRadius: 'var(--radius)',
  font: 'inherit',
};
