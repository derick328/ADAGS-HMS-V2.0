import { Modal } from '../../shared/components/Modal';
import { Checkbox } from '../../shared/components/Checkbox';
import { FeedbackState } from '../../shared/components/FeedbackState';
import { TableRegion } from '../../shared/components/TableRegion';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useRef, useState } from 'react';
import { ApiError } from '../../shared/api/client';
import {
  applyCatalogImport,
  cancelCatalogImport,
  DEACTIVATE_ALL_CONFIRMATION,
  deactivateAllCatalogItems,
  deactivateSelectedCatalogItems,
  archiveCatalogItem,
  listCatalogImports,
  previewCatalogImport,
  searchCatalogItems,
  updateCatalogItem,
  type CatalogItemDetails,
  fetchCatalogPriceHistory,
  downloadCatalog,
  createCatalogItem,
  type CatalogImportBatch,
  type CatalogImportPreview,
  type CatalogItem,
  type CatalogItemPage,
} from '../../shared/api/catalogImport';
import {
  fetchPendingPharmacyItemProposals,
  reviewPharmacyItemProposal,
  type PharmacyItemProposalResponse,
} from '../../shared/api/pricing';
import { useAuth } from '../../shared/auth/AuthProvider';
import { usePermission } from '../../shared/auth/usePermission';
import { approveMedicinePackaging, fetchPendingMedicinePackaging, rejectMedicinePackaging } from '../../shared/api/medicinePackaging';
import { approveMedicineSupplyRule, fetchPendingMedicineSupplyRules, rejectMedicineSupplyRule, type MedicineSupplyRule } from '../../shared/api/medicineSupplyRules';
import { formatDateTime } from '../../shared/format/date';
import { formatMoney } from '../../shared/format/money';
import { fetchUnpricedStock } from '../../shared/api/stockReports';
import { QueueShell, type QueueRow } from '../../shared/components/QueueShell';
import { MedicationSettings } from './MedicationSettings';
import { useMe } from '../../shared/auth/useMe';
import { dosageFormLabel } from '../doctor/prescriptionQuantity';

// 18-admin.md §2/§7, 12-pharmacist.md §9.2: the pharmacy item and
// price-change approval queue is the only pricing backend that exists
// today (PharmacyItemProposalController).
// Approving here creates the item / re-prices it through BillingFacade's
// versioned pricing path (close the old entry, open a new one) — nobody
// types a price directly on this screen either.
export function PricingPage({ approvalsOnly = false }: { approvalsOnly?: boolean }) {
  const { accessToken } = useAuth();
  const queryClient = useQueryClient();
  const canApprove = usePermission('PHARMACY_ITEM_APPROVE');
  const [reviewingId, setReviewingId] = useState<string | null>(null);
  const [reviewNote, setReviewNote] = useState('');

  const { data: proposals, isLoading, isError, refetch } = useQuery({
    queryKey: ['pharmacy-item-proposals', 'pending'],
    queryFn: () => fetchPendingPharmacyItemProposals(accessToken as string),
    enabled: accessToken != null && canApprove && approvalsOnly,
    refetchInterval: 15_000,
  });

  const review = useMutation({
    mutationFn: (vars: { id: string; decision: 'APPROVED' | 'REJECTED' }) =>
      reviewPharmacyItemProposal(vars.id, { decision: vars.decision, reviewNote }, accessToken as string),
    onSuccess: () => {
      setReviewingId(null);
      setReviewNote('');
      queryClient.invalidateQueries({ queryKey: ['pharmacy-item-proposals'] });
    },
  });

  const reviewingProposal = proposals?.find((p) => p.id === reviewingId);

  const rows: QueueRow[] = (proposals ?? []).map((proposal) => ({
    id: proposal.id ?? '',
    primary: describeProposal(proposal),
    secondary: proposal.justification ?? undefined,
    meta: proposal.proposalType === 'FORM_CHANGE' ? <span>Dosage form review</span> :
      <span className="money">{formatMoney(proposal.proposedPriceAmountMinor, proposal.currencyCode)}</span>,
    action: canApprove ? (
      <button type="button" className="btn btn-secondary" onClick={() => setReviewingId(proposal.id ?? null)}>
        Review
      </button>
    ) : null,
  }));

  return (
    <div>
      {!approvalsOnly && <><CatalogueImportSection /><CatalogueItemsBrowser /></>}
      {approvalsOnly && <><PackagingApprovalSection /><SupplyRuleApprovals /></>}

      {approvalsOnly && (isError ? <p role="alert">Could not load medicine catalogue proposals. <button type="button" className="link-button" onClick={() => void refetch()}>Retry</button></p> :
        <QueueShell
          title="Medicine catalogue proposals"
          description="Includes dosage form corrections, new medicines, and price changes."
          rows={rows}
          isLoading={isLoading}
          emptyMessage="No pending medicine catalogue proposals"
        />)}

      {approvalsOnly && reviewingProposal && (
        <ReviewPanel
          proposal={reviewingProposal}
          reviewNote={reviewNote}
          onNoteChange={setReviewNote}
          onApprove={() => review.mutate({ id: reviewingProposal.id as string, decision: 'APPROVED' })}
          onReject={() => review.mutate({ id: reviewingProposal.id as string, decision: 'REJECTED' })}
          onCancel={() => {
            setReviewingId(null);
            setReviewNote('');
          }}
          isSubmitting={review.isPending}
        />
      )}
    </div>
  );
}

function PackagingApprovalSection() {
  const { accessToken } = useAuth();
  const { data: me } = useMe();
  const canApprove = usePermission('PACKAGING_APPROVE');
  const queryClient = useQueryClient();
  const [rejectingId, setRejectingId] = useState<string | null>(null);
  const [rejectionReason, setRejectionReason] = useState('');
  const { data, isLoading, isError, refetch } = useQuery({ queryKey: ['medicine-packaging', 'pending'],
    queryFn: () => fetchPendingMedicinePackaging(accessToken as string),
    enabled: accessToken != null && canApprove });
  const approve = useMutation({ mutationFn: (id: string) => approveMedicinePackaging(id, accessToken as string),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['medicine-packaging'] }) });
  const reject = useMutation({ mutationFn: (id: string) => rejectMedicinePackaging(id, rejectionReason.trim(), accessToken as string),
    onSuccess: () => { setRejectingId(null); setRejectionReason('');
      queryClient.invalidateQueries({ queryKey: ['medicine-packaging'] }); } });
  if (!canApprove) return null;
  return <section style={{ marginBottom: 'var(--space-5)' }}>
    <h2>Packaging approvals</h2>
    <p>Review each packaging configuration, including any dosage form correction and blister conversion. A different authorized person must decide; rejection requires a reason.</p>
    {isLoading ? <FeedbackState loading>Loading proposals…</FeedbackState> : isError ?
      <p role="alert">Could not load packaging proposals. <button type="button" className="link-button" onClick={() => refetch()}>Retry</button></p> : !data?.length ?
      <FeedbackState>No packaging proposals pending.</FeedbackState> :
      <TableRegion label="Pending packaging conversions"><table className="table"><thead><tr>
        <th>Medicine</th><th>Dosage form correction</th><th>Package</th><th>Conversion</th><th>Blister counts</th><th>Split</th><th>Proposed by</th><th>Package details</th><th>Decision</th>
      </tr></thead><tbody>{data.map((proposal) => <tr key={proposal.packaging.id}>
        <td>{proposal.itemName}</td>
        <td>{proposal.proposedForm ? `${dosageFormLabel(proposal.proposedForm)} · ${proposal.proposedBaseUnit}` : '—'}</td>
        <td>{proposal.packaging.unit}</td>
        <td>{proposal.packaging.factor} {proposal.proposedBaseUnit ?? proposal.baseUnit}</td>
        <td>{proposal.packaging.blistersPerPack != null && proposal.packaging.unitsPerBlister != null
          ? `${proposal.packaging.blistersPerPack} × ${proposal.packaging.unitsPerBlister}` : '—'}</td>
        <td>{proposal.packaging.canSplit ? 'Yes' : 'No'}</td>
        <td>{proposal.proposedBy}</td><td>{proposal.reason}</td>
        <td>{proposal.proposedBy === me?.username ? 'Your proposal needs another reviewer' : <>
          <button type="button" className="btn btn-primary" disabled={approve.isPending || reject.isPending || !proposal.packaging.id}
            onClick={() => proposal.packaging.id && approve.mutate(proposal.packaging.id)}>Approve</button>{' '}
          <button type="button" className="btn btn-secondary" disabled={approve.isPending || reject.isPending || !proposal.packaging.id}
            onClick={() => { setRejectingId(proposal.packaging.id); setRejectionReason(''); }}>Reject</button>
          {rejectingId === proposal.packaging.id && <form onSubmit={(event) => { event.preventDefault();
            if (rejectionReason.trim() && proposal.packaging.id) reject.mutate(proposal.packaging.id); }}>
            <label>Reason for rejection <textarea className="clinical-control" required value={rejectionReason}
              onChange={(event) => setRejectionReason(event.target.value)} /></label>
            <button type="submit" className="btn btn-secondary" disabled={reject.isPending || !rejectionReason.trim()}>Confirm rejection</button>{' '}
            <button type="button" className="btn btn-ghost" onClick={() => setRejectingId(null)}>Cancel</button>
          </form>}</>}</td>
      </tr>)}</tbody></table></TableRegion>}
    {approve.error && <p className="field-error" role="alert">{approve.error instanceof ApiError ? approve.error.message : 'Could not approve packaging.'}</p>}
    {reject.error && <p className="field-error" role="alert">{reject.error instanceof ApiError ? reject.error.message : 'Could not reject packaging.'}</p>}
  </section>;
}

export function PackagingApprovalsPage() {
  return <div>
    <PackagingApprovalSection />
    <SupplyRuleApprovals />
  </div>;
}

function SupplyRuleApprovals() {
  const { accessToken } = useAuth();
  const canApprove = usePermission('PHARMACY_ITEM_APPROVE');
  const cache = useQueryClient();
  const { data: pending = [], isLoading, isError, refetch } = useQuery({ queryKey: ['medicine-supply-rule', 'pending'],
    queryFn: () => fetchPendingMedicineSupplyRules(accessToken as string), enabled: !!accessToken && canApprove });
  const [modes, setModes] = useState<Record<string, MedicineSupplyRule['mode']>>({});
  const [rejectReason, setRejectReason] = useState<Record<string, string>>({});
  const approve = useMutation({ mutationFn: (rule: MedicineSupplyRule) => approveMedicineSupplyRule(
    rule.id, modes[rule.id] ?? rule.mode, accessToken as string),
    onSuccess: () => { void cache.invalidateQueries({ queryKey: ['medicine-supply-rule'] }); void cache.invalidateQueries({ queryKey: ['catalog-items'] }); } });
  const reject = useMutation({ mutationFn: (rule: MedicineSupplyRule) => rejectMedicineSupplyRule(
    rule.id, rejectReason[rule.id] ?? '', accessToken as string),
    onSuccess: () => void cache.invalidateQueries({ queryKey: ['medicine-supply-rule'] }) });
  if (!canApprove) return null;
  return <section>
    <h2>Medicine selling rules</h2>
    <p>Approval creates an unpriced pack entry in the price catalogue. Assign its selling price there before prescribing by pack.</p>
    {isLoading ? <FeedbackState loading>Loading selling rules…</FeedbackState> :
      isError ? <p role="alert">Could not load selling rules. <button className="btn btn-secondary" onClick={() => void refetch()}>Retry</button></p> :
      pending.length === 0 ? <FeedbackState>No selling rules pending.</FeedbackState> :
      <TableRegion label="Pending medicine selling rules"><table className="table"><thead><tr>
        <th>Medicine</th><th>Pack</th><th>Reason</th><th>Approved mode</th><th>Decision</th>
      </tr></thead><tbody>{pending.map(rule => <tr key={rule.id}>
        <td>{rule.itemName}</td><td>{rule.unit} · {rule.factor} base units</td><td>{rule.reason}</td>
        <td><select className="clinical-control" aria-label={`Mode for ${rule.unit}`} value={modes[rule.id] ?? rule.mode}
          onChange={event => setModes(current => ({ ...current, [rule.id]: event.target.value as MedicineSupplyRule['mode'] }))}>
          <option value="PACK_ONLY">Full packs only</option><option value="PILLS_OR_PACKS">Pills or full packs</option>
        </select></td><td><button className="btn btn-primary" onClick={() => approve.mutate(rule)} disabled={approve.isPending}>Approve</button>
          <input className="clinical-control" aria-label={`Rejection reason for ${rule.unit}`} placeholder="Reason to reject"
            value={rejectReason[rule.id] ?? ''} onChange={event => setRejectReason(current => ({ ...current, [rule.id]: event.target.value }))} />
          <button className="btn btn-secondary" onClick={() => reject.mutate(rule)} disabled={reject.isPending || !(rejectReason[rule.id] ?? '').trim()}>Reject</button>
        </td>
      </tr>)}</tbody></table></TableRegion>}
    {(approve.isError || reject.isError) && <p role="alert">{approve.error instanceof ApiError
      ? approve.error.message : reject.error instanceof ApiError ? reject.error.message : 'Could not review the selling rule.'}</p>}
  </section>;
}

function ReviewPanel({
  proposal,
  reviewNote,
  onNoteChange,
  onApprove,
  onReject,
  onCancel,
  isSubmitting,
}: {
  proposal: PharmacyItemProposalResponse;
  reviewNote: string;
  onNoteChange: (value: string) => void;
  onApprove: () => void;
  onReject: () => void;
  onCancel: () => void;
  isSubmitting: boolean;
}) {
  return (
    <div
      style={{
        marginTop: 'var(--space-4)',
        background: 'var(--bg-surface)',
        border: '1px solid var(--border)',
        borderRadius: 'var(--radius-lg)',
        padding: 'var(--space-4)',
        maxWidth: 480,
      }}
    >
      <h2 style={{ fontSize: 'var(--text-lg)', fontWeight: 'var(--weight-medium)', marginTop: 0 }}>
        Review {proposal.proposalType === 'NEW_ITEM' ? 'new item' : proposal.proposalType === 'FORM_CHANGE' ? 'dosage form correction' : 'price change'}
      </h2>
      <dl style={{ fontSize: 'var(--text-sm)', color: 'var(--text-secondary)' }}>
        <dt style={{ fontWeight: 'var(--weight-medium)' }}>Item</dt>
        <dd style={{ margin: '0 0 var(--space-2)' }}>{describeProposal(proposal)}</dd>
        {proposal.proposalType !== 'FORM_CHANGE' && proposal.currentPriceAmountMinor != null && (
          <>
            <dt style={{ fontWeight: 'var(--weight-medium)' }}>Current price</dt>
            <dd style={{ margin: '0 0 var(--space-2)' }}>
              {formatMoney(proposal.currentPriceAmountMinor, proposal.currencyCode)}
            </dd>
          </>
        )}
        {proposal.proposalType !== 'FORM_CHANGE' && <>
          <dt style={{ fontWeight: 'var(--weight-medium)' }}>Proposed price</dt>
          <dd style={{ margin: '0 0 var(--space-2)' }}>
            {formatMoney(proposal.proposedPriceAmountMinor, proposal.currencyCode)}
          </dd>
        </>}
        {proposal.justification && (
          <>
            <dt style={{ fontWeight: 'var(--weight-medium)' }}>Justification</dt>
            <dd style={{ margin: 0 }}>{proposal.justification}</dd>
          </>
        )}
      </dl>

      <label htmlFor="proposal-review-note" style={{ display: 'block', marginTop: 'var(--space-3)', fontSize: 'var(--text-sm)' }}>
        Review note
      </label>
      <textarea className="clinical-control"
        id="proposal-review-note"
        value={reviewNote}
        onChange={(e) => onNoteChange(e.target.value)}
        rows={3}
        style={{
          width: '100%',
          marginTop: 'var(--space-1)',
          padding: 'var(--space-2)',
          border: '1px solid var(--border-strong)',
          borderRadius: 'var(--radius)',
          font: 'inherit',
        }}
        placeholder="Optional for approval, helpful either way"
      />

      <div style={{ display: 'flex', gap: 'var(--space-2)', marginTop: 'var(--space-4)' }}>
        <button type="button" className="btn btn-primary" onClick={onApprove} disabled={isSubmitting}>
          Approve
        </button>
        <button type="button" className="btn btn-danger" onClick={onReject} disabled={isSubmitting}>
          Reject
        </button>
        <button type="button" className="btn btn-ghost" onClick={onCancel} disabled={isSubmitting}>
          Cancel
        </button>
      </div>
    </div>
  );
}

function describeProposal(proposal: PharmacyItemProposalResponse): string {
  if (proposal.proposalType === 'FORM_CHANGE') {
    return `Dosage form correction — ${proposal.proposedName ?? `item ${proposal.itemId?.slice(0, 8) ?? '—'}`} → ${proposal.proposedForm} / ${proposal.proposedUnit}`;
  }
  if (proposal.proposalType === 'NEW_ITEM') {
    const details = [proposal.proposedClassification, proposal.proposedForm].filter(Boolean).join(' · ');
    return details ? `${proposal.proposedName} (${details})` : (proposal.proposedName ?? 'New item');
  }
  return `Price change — item ${proposal.itemId ? proposal.itemId.slice(0, 8) : '—'}`;
}

// Phase 5/9 catalogue import. Two-stage flow: pick an .xlsx → server
// parses/validates/diffs and returns a preview → admin reviews and hits
// Apply, which writes service_item / price_list_entry inside one
// transaction. A CANCEL escape hatch releases the sha256 idempotency
// lock so a fixed file can be re-uploaded.
function CatalogueImportSection() {
  const { accessToken } = useAuth();
  const queryClient = useQueryClient();
  const canImport = usePermission('CATALOG_IMPORT');
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [preview, setPreview] = useState<CatalogImportPreview | null>(null);
  const [fileName, setFileName] = useState<string | null>(null);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [rowErrors, setRowErrors] = useState<{ excelRow: number; reason: string }[]>([]);
  const [showClearPanel, setShowClearPanel] = useState(false);
  const [clearResult, setClearResult] = useState<string | null>(null);

  const { data: batches } = useQuery({
    queryKey: ['catalog-imports', 'recent'],
    queryFn: () => listCatalogImports(accessToken as string),
    enabled: canImport && accessToken != null,
  });

  const uploadMutation = useMutation({
    mutationFn: (file: File) => previewCatalogImport(file, accessToken as string),
    onMutate: () => {
      setUploadError(null);
      setRowErrors([]);
      setPreview(null);
    },
    onSuccess: (result) => {
      setPreview(result);
      queryClient.invalidateQueries({ queryKey: ['catalog-imports', 'recent'] });
    },
    onError: (err) => {
      if (err instanceof ApiError) {
        setUploadError(err.message);
        const errors = err.body?.errors;
        if (Array.isArray(errors)) {
          setRowErrors(errors as { excelRow: number; reason: string }[]);
        }
      } else {
        setUploadError('Upload failed — check the file and try again.');
      }
    },
  });

  const applyMutation = useMutation({
    mutationFn: (batchId: string) => applyCatalogImport(batchId, accessToken as string),
    onSuccess: () => {
      setPreview(null);
      setFileName(null);
      if (fileInputRef.current) fileInputRef.current.value = '';
      queryClient.invalidateQueries({ queryKey: ['catalog-imports', 'recent'] });
      queryClient.invalidateQueries({ queryKey: ['catalog-items'] });
    },
    onError: (err) => {
      setUploadError(err instanceof ApiError ? err.message : 'Apply failed — the batch may already be in a terminal state.');
    },
  });

  const cancelMutation = useMutation({
    mutationFn: (batchId: string) => cancelCatalogImport(batchId, accessToken as string),
    onSuccess: () => {
      setPreview(null);
      setFileName(null);
      if (fileInputRef.current) fileInputRef.current.value = '';
      queryClient.invalidateQueries({ queryKey: ['catalog-imports', 'recent'] });
    },
  });

  if (!canImport) return null;

  return (
    <section
      style={{
        background: 'var(--bg-surface)',
        border: '1px solid var(--border)',
        borderRadius: 'var(--radius-lg)',
        padding: 'var(--space-4)',
        marginBottom: 'var(--space-4)',
      }}
    >
      <h2 style={{ marginTop: 0, fontSize: 'var(--text-lg)', fontWeight: 'var(--weight-medium)' }}>
        Catalogue import
      </h2>
      <p style={{ margin: '0 0 var(--space-3)', color: 'var(--text-secondary)', fontSize: 'var(--text-sm)' }}>
        Upload the hospital's price list (.xlsx). The server validates every row, shows what will change, and
        applies the changes only when you confirm. Existing items missing from the new file stay active
        unless you clear the catalogue first.
      </p>

      <div style={{ marginBottom: 'var(--space-4)' }}>
        {!showClearPanel ? (
          <button type="button" className="btn btn-danger"
            disabled={preview != null || uploadMutation.isPending || applyMutation.isPending}
            onClick={() => setShowClearPanel(true)}>
            Clear catalogue before new upload…
          </button>
        ) : (
          <DeactivateAllPanel
            onClose={() => setShowClearPanel(false)}
            onCleared={(count) => {
              setClearResult(`Catalogue cleared: ${count} active item${count === 1 ? '' : 's'} deactivated. Upload the new Excel file now.`);
              setShowClearPanel(false);
            }}
          />
        )}
        {clearResult && <p role="status" style={{ color: 'var(--text-secondary)', fontSize: 'var(--text-sm)' }}>{clearResult}</p>}
        {preview && <p style={{ color: 'var(--text-secondary)', fontSize: 'var(--text-sm)' }}>
          Apply or cancel the current preview before clearing the catalogue.
        </p>}
      </div>

      <div style={{ display: 'flex', gap: 'var(--space-2)', alignItems: 'center' }}>
        <input
          ref={fileInputRef}
          type="file"
          accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
          onChange={(e) => {
            const f = e.target.files?.[0];
            setFileName(f ? f.name : null);
            if (f) uploadMutation.mutate(f);
          }}
          disabled={showClearPanel || uploadMutation.isPending || applyMutation.isPending}
        />
        {uploadMutation.isPending && <span style={{ color: 'var(--text-muted)' }}>Parsing…</span>}
      </div>

      {uploadError && (
        <div className="form-error" style={{ marginTop: 'var(--space-3)' }}>
          {uploadError}
        </div>
      )}

      {rowErrors.length > 0 && (
        <div style={{ marginTop: 'var(--space-2)', maxHeight: 200, overflowY: 'auto' }}>
          <ul style={{ margin: 0, paddingLeft: 'var(--space-4)', fontSize: 'var(--text-sm)', color: 'var(--critical)' }}>
            {rowErrors.slice(0, 100).map((err, i) => (
              <li key={i}>
                Row {err.excelRow}: {err.reason}
              </li>
            ))}
            {rowErrors.length > 100 && <li>… and {rowErrors.length - 100} more</li>}
          </ul>
        </div>
      )}

      {preview && (
        <PreviewSummary
          preview={preview}
          fileName={fileName ?? 'catalogue.xlsx'}
          onApply={() => applyMutation.mutate(preview.batchId)}
          onCancel={() => cancelMutation.mutate(preview.batchId)}
          isApplying={applyMutation.isPending}
          isCancelling={cancelMutation.isPending}
        />
      )}

      <RecentBatches batches={batches ?? []} />
    </section>
  );
}

function PreviewSummary({
  preview,
  fileName,
  onApply,
  onCancel,
  isApplying,
  isCancelling,
}: {
  preview: CatalogImportPreview;
  fileName: string;
  onApply: () => void;
  onCancel: () => void;
  isApplying: boolean;
  isCancelling: boolean;
}) {
  return (
    <div style={{ marginTop: 'var(--space-3)', padding: 'var(--space-3)', background: 'var(--info-bg)', borderRadius: 'var(--radius)' }}>
      <div style={{ fontWeight: 'var(--weight-medium)' }}>
        {fileName} · {preview.rowCount} rows parsed
      </div>
      <ul style={{ margin: 'var(--space-2) 0', paddingLeft: 'var(--space-4)', fontSize: 'var(--text-sm)' }}>
        <li>
          <strong>{preview.newItemCount}</strong> new item{preview.newItemCount === 1 ? '' : 's'}
        </li>
        <li>
          <strong>{preview.priceChangeCount}</strong> price change{preview.priceChangeCount === 1 ? '' : 's'}
        </li>
        <li>
          <strong>{preview.metadataChangeCount}</strong> metadata update{preview.metadataChangeCount === 1 ? '' : 's'}
        </li>
        <li>
          <strong>{preview.unchangedCount}</strong> unchanged (won't be touched)
        </li>
      </ul>

      {preview.priceChanges.length > 0 && (
        <details style={{ marginTop: 'var(--space-2)' }}>
          <summary style={{ cursor: 'pointer' }}>Price changes ({preview.priceChanges.length})</summary>
          <TableRegion><table className="table" style={{ marginTop: 'var(--space-2)' }}>
            <thead>
              <tr>
                <th>Row</th>
                <th>Code</th>
                <th>Name</th>
                <th>Was</th>
                <th>New</th>
              </tr>
            </thead>
            <tbody>
              {preview.priceChanges.slice(0, 50).map((c) => (
                <tr key={`${c.code}-${c.excelRow}`}>
                  <td>{c.excelRow}</td>
                  <td>{c.code}</td>
                  <td>{c.name}</td>
                  <td className="money">{formatMoney(c.previousMinor, 'TZS')}</td>
                  <td className="money">{formatMoney(c.newMinor, 'TZS')}</td>
                </tr>
              ))}
            </tbody>
          </table></TableRegion>
          {preview.priceChanges.length > 50 && (
            <p style={{ fontSize: 'var(--text-sm)', color: 'var(--text-muted)' }}>
              Showing first 50 of {preview.priceChanges.length}.
            </p>
          )}
        </details>
      )}

      {preview.newItems.length > 0 && (
        <details style={{ marginTop: 'var(--space-2)' }}>
          <summary style={{ cursor: 'pointer' }}>New items ({preview.newItems.length})</summary>
          <TableRegion><table className="table" style={{ marginTop: 'var(--space-2)' }}>
            <thead>
              <tr>
                <th>Row</th>
                <th>Code</th>
                <th>Name</th>
                <th>Price</th>
              </tr>
            </thead>
            <tbody>
              {preview.newItems.slice(0, 50).map((n) => (
                <tr key={`${n.code}-${n.excelRow}`}>
                  <td>{n.excelRow}</td>
                  <td>{n.code}</td>
                  <td>{n.name}</td>
                  <td className="money">
                    {n.priceMinor == null ? (
                      <span style={{ color: 'var(--warning)' }}>unpriced</span>
                    ) : (
                      formatMoney(n.priceMinor, 'TZS')
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table></TableRegion>
          {preview.newItems.length > 50 && (
            <p style={{ fontSize: 'var(--text-sm)', color: 'var(--text-muted)' }}>
              Showing first 50 of {preview.newItems.length}.
            </p>
          )}
        </details>
      )}

      <div style={{ display: 'flex', gap: 'var(--space-2)', marginTop: 'var(--space-3)' }}>
        <button type="button" className="btn btn-primary" onClick={onApply} disabled={isApplying || isCancelling}>
          {isApplying ? 'Applying…' : 'Apply changes'}
        </button>
        <button type="button" className="btn btn-ghost" onClick={onCancel} disabled={isApplying || isCancelling}>
          {isCancelling ? 'Cancelling…' : 'Cancel this preview'}
        </button>
      </div>
    </div>
  );
}

// The admin's "View catalogue items" panel — search + type/category
// filters + a paginated table. Doubles as the entry point for the
// destructive "Deactivate all" flow, which is intentionally a
// bordered-red panel with a typed-confirmation gate to keep it well away
// from accidental clicks.
function CatalogueItemsBrowser() {
  const protectedCodes = ['CONSULT_CLINICAL_OFFICER', 'CONSULT_GENERAL', 'CONSULT_SPECIALIST'];
  const canDeactivate = (item: CatalogItem) => item.isActive && !protectedCodes.includes(item.code);
  const { accessToken } = useAuth();
  const queryClient = useQueryClient();
  const canImport = usePermission('CATALOG_IMPORT');
  const [q, setQ] = useState('');
  const [submittedQ, setSubmittedQ] = useState('');
  const [type, setType] = useState('');
  const [billingCategory, setBillingCategory] = useState('');
  const [activeOnly, setActiveOnly] = useState(true);
  const [unpricedOnly, setUnpricedOnly] = useState(false);
  const [stockedUnpricedOnly, setStockedUnpricedOnly] = useState(false);
  const { data: unpricedStock = [] } = useQuery({ queryKey: ['stock-reports', 'unpriced-stock'],
    queryFn: () => fetchUnpricedStock(accessToken as string), enabled: stockedUnpricedOnly && !!accessToken });
  const [page, setPage] = useState(0);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [editing, setEditing] = useState<CatalogItem | null>(null);
  const [newPrice, setNewPrice] = useState('');
  const [editDetails, setEditDetails] = useState<CatalogItemDetails | null>(null);
  const [priceError, setPriceError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);
  const [historyId, setHistoryId] = useState<string | null>(null);
  const [medicationSettings, setMedicationSettings] = useState<CatalogItem | null>(null);
  const [showCreate, setShowCreate] = useState(false);
  const [createName, setCreateName] = useState('');
  const [createType, setCreateType] = useState('LABORATORY');
  const [createCategory, setCreateCategory] = useState('DIAGNOSTIC_EXAMINATIONS');
  const [createPrefix, setCreatePrefix] = useState('LAB');
  const [createClassification, setCreateClassification] = useState('');
  const [createPrice, setCreatePrice] = useState('');
  const [createError, setCreateError] = useState<string | null>(null);
  const pageSize = 50;

  const deactivateSelection = useMutation({
    mutationFn: (ids: string[]) => deactivateSelectedCatalogItems(ids, accessToken as string),
    onSuccess: (result) => {
      setSelectedIds([]);
      setSuccess(`${result.deactivatedCount} catalogue item${result.deactivatedCount === 1 ? '' : 's'} deactivated.`);
      void queryClient.invalidateQueries({ queryKey: ['catalog-items'] });
      void queryClient.invalidateQueries({ queryKey: ['price-catalog'] });
      void queryClient.invalidateQueries({ queryKey: ['items'] });
      void queryClient.invalidateQueries({ queryKey: ['stock-reports'] });
    },
    onError: (error) => setPriceError(error instanceof ApiError ? error.message : 'Could not deactivate selected items.'),
  });
  const archiveItem = useMutation({
    mutationFn: (item: CatalogItem) => archiveCatalogItem(item.id, accessToken as string),
    onSuccess: (_, item) => {
      queryClient.setQueriesData<CatalogItemPage>({ queryKey: ['catalog-items'] }, (old) => old && ({
        ...old,
        items: old.items.filter((row) => row.id !== item.id),
        totalCount: Math.max(0, old.totalCount - Number(old.items.some((row) => row.id === item.id))),
      }));
      setSuccess('Inactive catalogue item deleted from the catalogue. Its history is retained.');
      void queryClient.invalidateQueries({ queryKey: ['catalog-items'] });
      void queryClient.invalidateQueries({ queryKey: ['price-catalog'] });
      void queryClient.invalidateQueries({ queryKey: ['items'] });
    },
    onError: (error) => setPriceError(error instanceof ApiError ? error.message : 'Could not delete item.'),
  });
  const confirmDeactivate = (ids: string[]) => {
    if (ids.length > 0 && window.confirm(`Deactivate ${ids.length} catalogue item${ids.length === 1 ? '' : 's'}? They will no longer be available for new charges.`)) {
      setPriceError(null);
      deactivateSelection.mutate(ids);
    }
  };

  const saveChanges = useMutation({
    mutationFn: ({ item, details }: { item: CatalogItem; details: CatalogItemDetails }) =>
      updateCatalogItem(item.id, { name: item.name, type: item.type ?? null,
        billingCategory: item.billingCategory ?? null, classification: item.classification ?? null,
        isActive: item.isActive, priceMinor: item.currentCashPriceMinor ?? null }, details, accessToken as string),
    onSuccess: () => {
      setEditing(null); setPriceError(null); setSuccess('Catalogue item saved.');
      void queryClient.invalidateQueries({ queryKey: ['catalog-items'] });
      void queryClient.invalidateQueries({ queryKey: ['price-catalog'] });
      void queryClient.invalidateQueries({ queryKey: ['catalog-price-history'] });
      void queryClient.invalidateQueries({ queryKey: ['items'] });
      void queryClient.invalidateQueries({ queryKey: ['medicine-packaging', 'catalogue'] });
    },
    onError: (error) => setPriceError(error instanceof ApiError ? error.message : 'Could not save item.'),
  });
  const saveItem = useMutation({
    mutationFn: () => createCatalogItem({ name: createName.trim(), type: createType,
      billingCategory: createCategory, classification: createClassification.trim(),
      productCodePrefix: createPrefix.trim(), priceMinor: createPrice.trim() === '' ? null : Number(createPrice) }, accessToken as string),
    onSuccess: (created) => {
      setShowCreate(false); setCreateName(''); setCreatePrice(''); setCreateClassification(''); setCreateError(null);
      setSuccess(`Item ${created.itemCode} created with product code ${created.productCode}.`);
      setPage(0); setSubmittedQ(''); setQ('');
      void queryClient.invalidateQueries({ queryKey: ['catalog-items'] });
      void queryClient.invalidateQueries({ queryKey: ['price-catalog'] });
      void queryClient.invalidateQueries({ queryKey: ['catalog-price-history'] });
      void queryClient.invalidateQueries({ queryKey: ['items'] });
      void queryClient.invalidateQueries({ queryKey: ['medicine-packaging', 'catalogue'] });
    },
    onError: (error) => setCreateError(error instanceof ApiError ? error.message : 'Could not create item.'),
  });
  const { data: history } = useQuery({
    queryKey: ['catalog-price-history', historyId],
    queryFn: () => fetchCatalogPriceHistory(historyId as string, accessToken as string),
    enabled: historyId != null && accessToken != null,
  });

  const { data, isLoading } = useQuery({
    queryKey: ['catalog-items', { q: submittedQ, type, billingCategory, activeOnly, unpricedOnly, stockedUnpricedOnly, page }],
    queryFn: () =>
      searchCatalogItems(
        {
          q: submittedQ,
          type: type || undefined,
          billingCategory: billingCategory || undefined,
          activeOnly,
          unpricedOnly,
          stockedUnpricedOnly,
          page,
          pageSize,
        },
        accessToken as string,
      ),
    enabled: canImport && accessToken != null,
  });

  if (!canImport) return null;

  const totalPages = data ? Math.max(1, Math.ceil(data.totalCount / pageSize)) : 1;

  return (
    <section
      style={{
        background: 'var(--bg-surface)',
        border: '1px solid var(--border)',
        borderRadius: 'var(--radius-lg)',
        padding: 'var(--space-4)',
        marginBottom: 'var(--space-4)',
      }}
    >
      <div style={{ display: 'flex', alignItems: 'baseline', justifyContent: 'space-between', gap: 'var(--space-3)', flexWrap: 'wrap' }}>
        <h2 style={{ margin: 0, fontSize: 'var(--text-lg)', fontWeight: 'var(--weight-medium)' }}>Catalogue items</h2>
        <button type="button" className="btn btn-primary" onClick={() => { setShowCreate((open) => !open); setCreateError(null); }}>Add new item</button>
        <button type="button" className="btn btn-secondary" onClick={() => {
          void downloadCatalog(accessToken as string).catch(() => setPriceError('Could not download the catalogue.'));
        }}>Download Price Catalogue</button>
        <div style={{ color: 'var(--text-secondary)', fontSize: 'var(--text-sm)' }}>
          {data ? `${data.totalCount.toLocaleString()} item${data.totalCount === 1 ? '' : 's'}` : 'Loading…'}
        </div>
      </div>
      {success && <p role="status" className="badge badge-success">{success}</p>}
      {priceError && !editing && <p role="alert" className="form-error">{priceError}</p>}
      {selectedIds.length > 0 && <div style={{ marginTop: 'var(--space-3)' }}>
        <button type="button" className="btn btn-secondary" disabled={deactivateSelection.isPending}
          onClick={() => confirmDeactivate(selectedIds)}>
          Deactivate selected ({selectedIds.length})
        </button>
      </div>}

      {showCreate && <form onSubmit={(event) => { event.preventDefault(); setCreateError(null);
        if (createPrice.trim() !== '' && (!/^(0|[1-9]\d*)$/.test(createPrice) || !Number.isSafeInteger(Number(createPrice)))) {
          setCreateError('Enter a nonnegative whole TZS amount or leave the price blank.'); return;
        }
        saveItem.mutate(); }}
        style={{ display: 'grid', gap: 'var(--space-3)', maxWidth: 560, marginTop: 'var(--space-4)' }}>
        <h3 style={{ margin: 0 }}>New catalogue item</h3>
        <p style={{ margin: 0 }}>Item code and product code are assigned when you save.</p>
        <label>Product name <input className="clinical-control" required maxLength={255} value={createName}
          onChange={(event) => setCreateName(event.target.value)} /></label>
        <label>Type <select className="clinical-control" value={createType} onChange={(event) => {
          const next = event.target.value; setCreateType(next);
          setCreatePrefix(next === 'LABORATORY' ? 'LAB' : next === 'SURGERY' ? 'GES' : next === 'PHARMACY' ? 'DRG' : next.slice(0, 3));
          setCreateCategory(next === 'LABORATORY' || next === 'RADIOLOGY' ? 'DIAGNOSTIC_EXAMINATIONS'
            : next === 'SURGERY' ? 'SURGICAL_CHARGES' : next === 'PHARMACY' ? 'MEDICINES_AND_CONSUMABLES' : 'PROCEDURAL_CHARGES');
        }}>
          {['LABORATORY', 'SURGERY', 'PHARMACY', 'PROCEDURE', 'RADIOLOGY', 'OPTICAL', 'DIALYSIS', 'OTHERS', 'OTHER_GENERAL_CHARGES'].map((option) =>
            <option key={option} value={option}>{option.replaceAll('_', ' ').toLowerCase()}</option>)}
        </select></label>
        <label>Billing category <select className="clinical-control" value={createCategory} onChange={(event) => setCreateCategory(event.target.value)}>
          {['SURGICAL_CHARGES', 'MEDICINES_AND_CONSUMABLES', 'DIAGNOSTIC_EXAMINATIONS', 'PROCEDURAL_CHARGES',
            'INPATIENT_CHARGES', 'REGISTRATION_CONSULTATION_CHARGES', 'OTHER_CHARGES', 'ADVANCE_PAYMENT'].map((option) =>
            <option key={option} value={option}>{option.replaceAll('_', ' ').toLowerCase()}</option>)}
        </select></label>
        <label>Product code prefix {createType === 'PHARMACY' ?
          <select className="clinical-control" value={createPrefix} onChange={(event) => setCreatePrefix(event.target.value)}>
            <option value="DRG">DRG — drug</option><option value="DIS">DIS — disposable</option>
          </select> : createType === 'SURGERY' ?
          <><input className="clinical-control" required pattern="[A-Za-z]{2,8}" maxLength={8} value={createPrefix}
            onChange={(event) => setCreatePrefix(event.target.value.toUpperCase())} />
            <small>Examples: GES, GYN, DEN. Enter another surgery prefix if needed.</small></> :
          <input className="clinical-control" value={createPrefix} readOnly />}</label>
        <label>Classification (optional) <input className="clinical-control" value={createClassification}
          onChange={(event) => setCreateClassification(event.target.value)} /></label>
        <label>CASH price (TZS, optional) <input className="clinical-control" type="number" min="0" step="1" value={createPrice}
          onChange={(event) => setCreatePrice(event.target.value)} /></label>
        {createError && <p role="alert" className="form-error">{createError}</p>}
        <div><button type="submit" className="btn btn-primary" disabled={saveItem.isPending || !createName.trim()}>Create item</button>{' '}
          <button type="button" className="btn btn-ghost" onClick={() => setShowCreate(false)}>Cancel</button></div>
      </form>}

      <form className="clinical-filter-bar"
        onSubmit={(e) => {
          e.preventDefault();
          setPage(0);
          setSubmittedQ(q.trim());
        }}
        style={{ display: 'flex', gap: 'var(--space-2)', flexWrap: 'wrap', marginTop: 'var(--space-3)' }}
      >
        <input aria-label="Search product name or code" className="clinical-control"
          type="text"
          placeholder="Search product name or code"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          style={{
            flex: '1 1 240px',
            padding: 'var(--space-2)',
            border: '1px solid var(--border-strong)',
            borderRadius: 'var(--radius)',
            font: 'inherit',
          }}
        />
        <select className="clinical-control"
          value={type}
          onChange={(e) => {
            setType(e.target.value);
            setPage(0);
          }}
          style={selectStyle}
        >
          <option value="">All types</option>
          {['PHARMACY', 'PROCEDURE', 'SURGERY', 'LABORATORY', 'RADIOLOGY', 'OPTICAL', 'DIALYSIS', 'OTHERS', 'OTHER_GENERAL_CHARGES'].map((t) => (
            <option key={t} value={t}>{t.replaceAll('_', ' ').toLowerCase()}</option>
          ))}
        </select>
        <select className="clinical-control"
          value={billingCategory}
          onChange={(e) => {
            setBillingCategory(e.target.value);
            setPage(0);
          }}
          style={selectStyle}
        >
          <option value="">All categories</option>
          {[
            'SURGICAL_CHARGES',
            'MEDICINES_AND_CONSUMABLES',
            'DIAGNOSTIC_EXAMINATIONS',
            'PROCEDURAL_CHARGES',
            'INPATIENT_CHARGES',
            'REGISTRATION_CONSULTATION_CHARGES',
            'OTHER_CHARGES',
            'ADVANCE_PAYMENT',
          ].map((c) => (
            <option key={c} value={c}>{c.replaceAll('_', ' ').toLowerCase()}</option>
          ))}
        </select>
        <Checkbox  className="clinical-choice" checked={activeOnly} onChange={(e) => { setActiveOnly(e.target.checked); setPage(0); }} label={<>Active only</>} />
        <Checkbox className="clinical-choice" checked={unpricedOnly} onChange={(e) => { setUnpricedOnly(e.target.checked); setPage(0); }} label={<>Unassigned CASH price only</>} />
        <Checkbox className="clinical-choice" checked={stockedUnpricedOnly} onChange={(e) => {
          setStockedUnpricedOnly(e.target.checked);
          if (e.target.checked) setType('PHARMACY');
          setPage(0);
        }} label={<>Pharmacy stock without CASH price</>} />
        <button type="submit" className="btn btn-secondary">Search</button>
      </form>

      {isLoading ? (
        <FeedbackState loading>Loading…</FeedbackState>
      ) : !data || data.items.length === 0 ? (
        <FeedbackState>No items match those filters.</FeedbackState>
      ) : (
        <div style={{ overflowX: 'auto', marginTop: 'var(--space-3)' }}>
          <TableRegion label="Catalogue items"><table className="table" style={{ width: '100%' }}>
            <caption className="sr-only">Catalogue items</caption>
            <thead>
              <tr>
                <th><input type="checkbox" aria-label="Select all active items on this page"
                  checked={data.items.filter(canDeactivate).length > 0 && data.items.filter(canDeactivate).every((item) => selectedIds.includes(item.id))}
                  onChange={(event) => {
                    const pageIds = data.items.filter(canDeactivate).map((item) => item.id);
                    setSelectedIds((current) => event.target.checked ? [...new Set([...current, ...pageIds])] : current.filter((id) => !pageIds.includes(id)));
                  }} /></th>
                <th>Item code</th>
                <th>Product code</th>
                <th>Name</th>
                <th>Type</th>
                <th>Category</th>
                <th>Current CASH price</th>
                {stockedUnpricedOnly && <th>Available stock</th>}
                <th>Active</th>
                <th>Action</th>
              </tr>
            </thead>
            <tbody>
              {data.items.map((item: CatalogItem) => (
                <tr key={item.id}>
                  <td><input type="checkbox" aria-label={`Select ${item.name}`} checked={selectedIds.includes(item.id)}
                    disabled={!canDeactivate(item)} onChange={(event) => setSelectedIds((current) => event.target.checked ? [...current, item.id] : current.filter((id) => id !== item.id))} /></td>
                  <td>{item.itemCode ?? '—'}</td>
                  <td style={{ fontFamily: 'var(--font-mono, monospace)' }}>{item.code}</td>
                  <td>{item.name}</td>
                  <td style={{ fontSize: 'var(--text-sm)', color: 'var(--text-secondary)' }}>{item.type?.replaceAll('_', ' ').toLowerCase() ?? '—'}</td>
                  <td style={{ fontSize: 'var(--text-sm)', color: 'var(--text-secondary)' }}>{item.billingCategory?.replaceAll('_', ' ').toLowerCase() ?? '—'}</td>
                  <td className="money">
                    {item.currentCashPriceMinor == null ? (
                      <span style={{ color: 'var(--warning)' }}>unpriced</span>
                    ) : (
                      formatMoney(item.currentCashPriceMinor, item.currencyCode)
                    )}
                  </td>
                  {stockedUnpricedOnly && <td>{unpricedStock.find(row => row.itemCode === item.code)?.availableQuantity ?? '—'} {unpricedStock.find(row => row.itemCode === item.code)?.baseUnit ?? ''}</td>}
                  <td>
                    <span className={`badge ${item.isActive ? 'badge-success' : 'badge-neutral'}`}>
                      {item.isActive ? 'active' : 'inactive'}
                    </span>
                  </td>
                  <td style={{ whiteSpace: 'nowrap' }}>
                    <button type="button" className="btn btn-secondary" onClick={() => {
                      setEditing(item); setNewPrice(item.currentCashPriceMinor == null ? '' : String(item.currentCashPriceMinor)); setPriceError(null);
                      setEditDetails({ name: item.name, type: item.type ?? null, billingCategory: item.billingCategory ?? null,
                        classification: item.classification ?? null, isActive: item.isActive, priceMinor: item.currentCashPriceMinor ?? null });
                    }}>Edit</button>{' '}
                    <button type="button" className="btn btn-ghost" onClick={() => setHistoryId(item.id)}>History</button>
                    {canDeactivate(item) && <button type="button" className="btn btn-ghost" disabled={deactivateSelection.isPending}
                      onClick={() => confirmDeactivate([item.id])}>Deactivate</button>}
                    {!item.isActive && <button type="button" className="btn btn-danger" disabled={archiveItem.isPending}
                      onClick={() => { if (window.confirm(`Delete ${item.name} from the catalogue? Its historical records will be retained.`)) archiveItem.mutate(item); }}>Delete</button>}
                    {(item.type === 'PHARMACY' || item.billingCategory === 'MEDICINES_AND_CONSUMABLES') && !item.code.startsWith('PACK-') &&
                      <button type="button" className="btn btn-secondary" onClick={() => setMedicationSettings(item)}>Packaging & costs</button>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table></TableRegion>
        </div>
      )}

      {data && data.totalCount > pageSize && (
        <div style={{ display: 'flex', gap: 'var(--space-2)', alignItems: 'center', justifyContent: 'flex-end', marginTop: 'var(--space-2)' }}>
          <button
            type="button"
            className="btn btn-ghost"
            disabled={page === 0}
            onClick={() => setPage((p) => Math.max(0, p - 1))}
          >
            Previous
          </button>
          <span style={{ color: 'var(--text-secondary)', fontSize: 'var(--text-sm)' }}>
            Page {page + 1} of {totalPages}
          </span>
          <button
            type="button"
            className="btn btn-ghost"
            disabled={page + 1 >= totalPages}
            onClick={() => setPage((p) => p + 1)}
          >
            Next
          </button>
        </div>
      )}

      {medicationSettings && <div role="dialog" aria-modal="true" aria-label={`Packaging and costs for ${medicationSettings.name}`}
        onKeyDown={(event) => { if (event.key === 'Escape') setMedicationSettings(null); }}
        style={{ position: 'fixed', inset: 0, zIndex: 1000, background: 'rgba(0,0,0,.55)', display: 'grid', placeItems: 'center', padding: 'var(--space-3)' }}>
        <div style={{ width: 'min(100%, 760px)', maxHeight: '90vh', overflowY: 'auto' }}>
          <MedicationSettings catalogueItem={medicationSettings} onClose={() => setMedicationSettings(null)} />
        </div>
      </div>}
      {editing && editDetails && <Modal open title="Edit catalogue item" onClose={() => setEditing(null)}>
        <form onSubmit={(event) => {
          event.preventDefault();
          if (newPrice.trim() !== '' && (!/^(0|[1-9]\d*)$/.test(newPrice) || !Number.isSafeInteger(Number(newPrice)))) {
            setPriceError('Enter a nonnegative whole TZS amount.'); return;
          }
          if (!editDetails.name.trim() || !editDetails.type || !editDetails.billingCategory) {
            setPriceError('Enter a name, type and billing category.'); return;
          }
          saveChanges.mutate({ item: editing, details: { ...editDetails, name: editDetails.name.trim(),
            priceMinor: newPrice.trim() === '' ? null : Number(newPrice) } });
        }} style={{ background: 'var(--bg-surface)', borderRadius: 'var(--radius-lg)', padding: 'var(--space-4)', width: 'min(100%, 560px)', maxHeight: '90vh', overflowY: 'auto', display: 'grid', gap: 'var(--space-2)' }}>
          <p>Item code: {editing.itemCode ?? '—'} · Product code: {editing.code}</p>
          <label>Product name <input className="clinical-control" required maxLength={255} value={editDetails.name}
            onChange={event => setEditDetails({ ...editDetails, name: event.target.value })} /></label>
          <label>Type <select className="clinical-control" required value={editDetails.type ?? ''}
            onChange={event => setEditDetails({ ...editDetails, type: event.target.value })}>
            <option value="">Select type</option>
            {['LABORATORY', 'SURGERY', 'PHARMACY', 'PROCEDURE', 'RADIOLOGY', 'OPTICAL', 'DIALYSIS', 'OTHERS', 'OTHER_GENERAL_CHARGES'].map(option =>
              <option key={option} value={option}>{option.replaceAll('_', ' ').toLowerCase()}</option>)}
          </select></label>
          <label>Billing category <select className="clinical-control" required value={editDetails.billingCategory ?? ''}
            onChange={event => setEditDetails({ ...editDetails, billingCategory: event.target.value })}>
            <option value="">Select billing category</option>
            {['SURGICAL_CHARGES', 'MEDICINES_AND_CONSUMABLES', 'DIAGNOSTIC_EXAMINATIONS', 'PROCEDURAL_CHARGES',
              'INPATIENT_CHARGES', 'REGISTRATION_CONSULTATION_CHARGES', 'OTHER_CHARGES', 'ADVANCE_PAYMENT'].map(option =>
              <option key={option} value={option}>{option.replaceAll('_', ' ').toLowerCase()}</option>)}
          </select></label>
          <label>Classification (optional) <input className="clinical-control" value={editDetails.classification ?? ''}
            onChange={event => setEditDetails({ ...editDetails, classification: event.target.value })} /></label>
          <label>Status <select className="clinical-control" value={editDetails.isActive ? 'active' : 'inactive'}
            onChange={event => setEditDetails({ ...editDetails, isActive: event.target.value === 'active' })}>
            <option value="active">Active</option><option value="inactive">Inactive</option>
          </select></label>
          <label htmlFor="new-catalog-price">CASH price (TZS, optional)</label>
          <input id="new-catalog-price" className="clinical-control" inputMode="numeric" value={newPrice} onChange={(event) => setNewPrice(event.target.value)} style={{ display: 'block', width: '100%' }} />
          <p>Leave the price blank to keep this item unpriced.</p>
          {priceError && <p role="alert" className="form-error">{priceError}</p>}
          <div style={{ display: 'flex', gap: 'var(--space-2)', marginTop: 'var(--space-3)' }}>
            <button className="btn btn-primary" disabled={saveChanges.isPending}>Save</button>
            <button type="button" className="btn btn-secondary" onClick={() => setEditing(null)}>Cancel</button>
          </div>
        </form>
      </Modal>}
      {historyId && <div role="dialog" aria-modal="true" aria-label="Price history" style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,.5)', display: 'grid', placeItems: 'center', zIndex: 1000, padding: 'var(--space-3)' }}>
        <div style={{ background: 'var(--bg-surface)', borderRadius: 'var(--radius-lg)', padding: 'var(--space-4)', maxHeight: '80vh', overflow: 'auto', width: 'min(100%, 640px)' }}>
          <h2>Price history</h2>
          <TableRegion><table className="table"><thead><tr><th>Previous</th><th>New price</th><th>Changed at</th><th>Administrator ID</th></tr></thead><tbody>
            {(history ?? []).map((change) => <tr key={change.entryId}><td>{change.previousPriceMinor == null ? '—' : formatMoney(change.previousPriceMinor, 'TZS')}</td><td>{formatMoney(change.priceMinor, 'TZS')}</td><td>{formatDateTime(change.changedAt)}</td><td>{change.changedBy}</td></tr>)}
          </tbody></table></TableRegion>
          <button type="button" className="btn btn-secondary" onClick={() => setHistoryId(null)}>Close</button>
        </div>
      </div>}

    </section>
  );
}

// Bordered, typed-confirmation gate. Explains what will and won't happen
// (soft-delete, historical invoices unaffected, prices closed) before
// the button unlocks.
function DeactivateAllPanel({ onClose, onCleared }: { onClose: () => void; onCleared: (count: number) => void }) {
  const { accessToken } = useAuth();
  const queryClient = useQueryClient();
  const [typed, setTyped] = useState('');
  const [message, setMessage] = useState<string | null>(null);

  const deactivate = useMutation({
    mutationFn: () => deactivateAllCatalogItems(typed, accessToken as string),
    onSuccess: (result) => {
      setTyped('');
      queryClient.invalidateQueries({ queryKey: ['catalog-items'] });
      queryClient.invalidateQueries({ queryKey: ['price-catalog'] });
      onCleared(result.deactivatedCount);
    },
    onError: (err) => {
      setMessage(err instanceof ApiError ? err.message : 'Could not deactivate — please try again.');
    },
  });

  const armed = typed === DEACTIVATE_ALL_CONFIRMATION;

  return (
    <div style={{
      background: 'var(--critical-bg)',
      color: 'var(--critical)',
      border: '1px solid var(--critical)',
      borderRadius: 'var(--radius)',
      padding: 'var(--space-3)',
    }}>
      <div style={{ fontWeight: 'var(--weight-medium)', marginBottom: 'var(--space-2)' }}>
        Deactivate catalogue items and their current prices?
      </div>
      <ul style={{ margin: '0 0 var(--space-2)', paddingLeft: 'var(--space-4)', fontSize: 'var(--text-sm)' }}>
        <li>Active service items will be soft-deactivated and their current prices closed, except the three consultation items below.</li>
        <li>Clinical officer, doctor, and specialist consultation fees stay available for triage.</li>
        <li>A later re-upload of the same PRODUCT CODE brings it back on.</li>
        <li>Nothing is hard-deleted from the database.</li>
      </ul>
      <label style={{ display: 'block', fontSize: 'var(--text-sm)', marginTop: 'var(--space-2)' }}>
        To confirm, type: <code style={{ background: 'var(--bg-surface)', padding: '0 var(--space-1)', borderRadius: 2 }}>{DEACTIVATE_ALL_CONFIRMATION}</code>
      </label>
      <input aria-label="Type the phrase exactly" className="clinical-control"
        type="text"
        value={typed}
        onChange={(e) => setTyped(e.target.value)}
        style={{
          width: '100%',
          marginTop: 'var(--space-1)',
          padding: 'var(--space-2)',
          border: '1px solid var(--border-strong)',
          borderRadius: 'var(--radius)',
          font: 'inherit',
        }}
        placeholder="Type the phrase exactly"
      />
      {message && <div style={{ marginTop: 'var(--space-2)', fontSize: 'var(--text-sm)' }}>{message}</div>}
      <div style={{ display: 'flex', gap: 'var(--space-2)', marginTop: 'var(--space-3)' }}>
        <button
          type="button"
          className="btn btn-danger"
          disabled={!armed || deactivate.isPending}
          onClick={() => deactivate.mutate()}
        >
          {deactivate.isPending ? 'Deactivating…' : 'Deactivate all'}
        </button>
        <button type="button" className="btn btn-ghost" onClick={onClose} disabled={deactivate.isPending}>
          Cancel
        </button>
      </div>
    </div>
  );
}

const selectStyle = {
  padding: 'var(--space-2)',
  border: '1px solid var(--border-strong)',
  borderRadius: 'var(--radius)',
  font: 'inherit',
} as const;

function RecentBatches({ batches }: { batches: CatalogImportBatch[] }) {
  if (batches.length === 0) return null;
  return (
    <div style={{ marginTop: 'var(--space-4)' }}>
      <h3 style={{ margin: '0 0 var(--space-2)', fontSize: 'var(--text-base)', fontWeight: 'var(--weight-medium)' }}>
        Recent imports
      </h3>
      <TableRegion><table className="table" style={{ width: '100%' }}>
        <thead>
          <tr>
            <th>Filename</th>
            <th>Uploaded</th>
            <th>Status</th>
            <th>New</th>
            <th>Price ∆</th>
            <th>Meta ∆</th>
            <th>Unchanged</th>
          </tr>
        </thead>
        <tbody>
          {batches.map((b) => (
            <tr key={b.id}>
              <td>{b.originalFilename}</td>
              <td style={{ fontSize: 'var(--text-sm)', color: 'var(--text-secondary)' }}>{formatDateTime(b.uploadedAt)}</td>
              <td>
                <span
                  className={`badge ${
                    b.status === 'APPLIED' ? 'badge-success' : b.status === 'CANCELLED' ? 'badge-neutral' : 'badge-warning'
                  }`}
                >
                  {b.status.toLowerCase()}
                </span>
              </td>
              <td>{b.newItemCount}</td>
              <td>{b.priceChangeCount}</td>
              <td>{b.metadataChangeCount}</td>
              <td>{b.unchangedCount}</td>
            </tr>
          ))}
        </tbody>
      </table></TableRegion>
    </div>
  );
}
