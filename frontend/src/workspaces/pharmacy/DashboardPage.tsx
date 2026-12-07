import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { fetchPrescriptionQueue, type PrescriptionQueueRowResponse } from '../../shared/api/prescriptions';
import { fetchStockAlerts } from '../../shared/api/stockAlerts';
import { useAuth } from '../../shared/auth/AuthProvider';
import { usePermission } from '../../shared/auth/usePermission';
import { formatWaitingSince } from '../../shared/format/date';
import { formatDate } from '../../shared/format/date';
import { QueueShell, type QueueRow, type QueueTab } from '../../shared/components/QueueShell';
import { bucketOf, comparePharmacyQueueRows, countByBucket, type PharmacyQueueTabKey } from './pharmacyQueueBuckets';
import './StockInPage.css';

const TAB_ORDER: { key: PharmacyQueueTabKey; label: string }[] = [
  { key: 'ready', label: 'Ready to dispense' },
  { key: 'unpaid', label: 'Awaiting payment' },
  { key: 'emergency', label: 'Emergency' },
  { key: 'inpatient', label: 'Inpatient / ward' },
];
const EMPTY_QUEUE: PrescriptionQueueRowResponse[] = [];

export function DashboardPage() {
  const { accessToken } = useAuth();
  const canReadStock = usePermission('STOCK_READ');
  const navigate = useNavigate();
  const [activeTab, setActiveTab] = useState<PharmacyQueueTabKey>('ready');
  const [userPickedTab, setUserPickedTab] = useState(false);

  const { data, isLoading, refetch, isFetching } = useQuery({
    queryKey: ['prescriptions', 'queue'],
    queryFn: () => fetchPrescriptionQueue(accessToken as string),
    enabled: accessToken != null,
    refetchInterval: 5_000,
  });
  const { data: stockAlerts, isError: stockAlertsError } = useQuery({
    queryKey: ['stock-alerts'],
    queryFn: () => fetchStockAlerts(accessToken as string),
    enabled: canReadStock && accessToken != null,
    refetchInterval: 60_000,
  });

  const rows = data ?? EMPTY_QUEUE;
  const tabs: QueueTab[] = TAB_ORDER.map(({ key, label }) => ({
    key,
    label,
    count: countByBucket(rows, key),
    urgent: key === 'emergency',
  }));

  // Before the pharmacist chooses a tab, show the first non-empty queue.
  const displayedTab = !userPickedTab && rows.length > 0 && countByBucket(rows, activeTab) === 0
    ? TAB_ORDER.find(({ key }) => countByBucket(rows, key) > 0)?.key ?? activeTab : activeTab;
  const visibleRows = rows.filter((row) => bucketOf(row, rows) === displayedTab).sort(comparePharmacyQueueRows);

  return (
    <>
      {canReadStock && <section className="stock-in-card" aria-label="Stock notifications" style={{ margin: 'var(--space-4)' }}>
        <div className="stock-in-section-heading"><h3>Stock notifications</h3><Link to="/pharmacy/stock">Open Stock</Link></div>
        {stockAlertsError ? <p role="alert">Could not load stock notifications.</p> : !stockAlerts ?
          <p>Loading stock notifications…</p> :
          stockAlerts.lowStock.length === 0 && stockAlerts.expiringBatches.length === 0 ?
            <p>No low-stock or upcoming-expiry alerts.</p> : <div className="stock-alert-list">
              {stockAlerts.lowStock.map((alert) => <p key={`${alert.itemId}-${alert.storeId}`} className="stock-in-selected">
                <strong>Low stock: {alert.itemName}</strong> · {alert.storeName} · {alert.availableQuantity} {alert.baseUnit} available.
                {alert.thirtyPercentLow && alert.referenceQuantity != null &&
                  <> At or below 30% of the {alert.referenceQuantity} {alert.baseUnit} stock reference.</>}
                {alert.belowMinimum && <> Below minimum of {alert.effectiveMinimum}.</>}
              </p>)}
              {stockAlerts.expiringBatches.map((alert) => <p key={`${alert.batchId}-${alert.storeId}`} className="stock-in-selected">
                <strong>Expiring soon: {alert.itemName}</strong> · batch {alert.batchNumber} · {alert.storeName}
                {' '}· expires {formatDate(alert.expiryDate)} · {alert.availableQuantity} {alert.baseUnit} available.
              </p>)}
            </div>}
      </section>}
      <div style={{ display: 'flex', justifyContent: 'flex-end', padding: 'var(--space-2) var(--space-4) 0' }}>
        <button
          type="button"
          className="btn btn-ghost"
          onClick={() => refetch()}
          disabled={isFetching}
          title="Poll runs every 5s; click to fetch now"
        >
          {isFetching ? 'Refreshing…' : 'Refresh'}
        </button>
      </div>
      <QueueShell
        title="Dashboard"
        rows={visibleRows.map((row) => toQueueRow(row, navigate))}
        tabs={tabs}
        activeTab={displayedTab}
        onTabChange={(key) => {
          setUserPickedTab(true);
          setActiveTab(key as PharmacyQueueTabKey);
        }}
        isLoading={isLoading}
        emptyMessage={emptyMessageFor(displayedTab)}
      />
    </>
  );
}

function emptyMessageFor(tab: PharmacyQueueTabKey): string {
  switch (tab) {
    case 'ready':
      return 'No prescriptions ready to dispense.';
    case 'unpaid':
      return 'No prescriptions awaiting payment.';
    case 'emergency':
      return 'No emergency-bypass prescriptions right now.';
    case 'inpatient':
      return 'No inpatient prescriptions waiting.';
  }
}

function toQueueRow(
  row: PrescriptionQueueRowResponse,
  navigate: ReturnType<typeof useNavigate>,
): QueueRow {
  const remaining = row.remaining ?? 0;

  return {
    id: row.prescriptionLineId as string,
    isEmergency: Boolean(row.isEmergencyBypass),
    primary: (
      <>
        {row.patientName ?? 'Unknown patient'}
        {row.hospitalNumber && <span style={{ color: 'var(--text-muted)' }}> · {row.hospitalNumber}</span>}
      </>
    ),
    secondary: (
      <>
        {row.itemName} — {remaining} {remaining === 1 ? 'unit' : 'units'} remaining
        {row.dosageInstructions && (
          <span style={{ marginLeft: 'var(--space-2)', color: 'var(--text-muted)' }}>{row.dosageInstructions}</span>
        )}
      </>
    ),
    meta: formatWaitingSince(row.prescribedAt),
    action: renderAction(row, navigate),
  };
}

function renderAction(
  row: PrescriptionQueueRowResponse,
  navigate: ReturnType<typeof useNavigate>,
): React.ReactNode {
  const dispensable = Boolean(row.gateSatisfied);
  return <div className="queue-action-group">
    <button type="button" className={dispensable ? 'btn btn-primary' : 'btn btn-secondary'} onClick={() => navigate(`/pharmacy/dispense/${row.prescriptionLineId}`)}>
      {dispensable ? 'Dispense' : 'View prescription'}
    </button>
    {!dispensable && <span className="badge badge-warning">Awaiting payment</span>}
  </div>;
}
