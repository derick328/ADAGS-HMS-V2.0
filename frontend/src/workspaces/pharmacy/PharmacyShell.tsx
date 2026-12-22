import { WorkspaceUser } from '../../shared/components/WorkspaceUser';
import { WorkspaceNavIcon } from '../../shared/components/WorkspaceNavIcon';
import { WorkspaceBrand } from '../../shared/components/WorkspaceBrand';
import { Menu, X } from 'lucide-react';
import { useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { NavLink, Outlet, useLocation } from 'react-router-dom';
import { fetchPendingLabStockRequests } from '../../shared/api/labStockRequests';
import { fetchPrescriptionQueue } from '../../shared/api/prescriptions';
import { fetchStockAlerts } from '../../shared/api/stockAlerts';
import { useAuth } from '../../shared/auth/AuthProvider';
import { useMe } from '../../shared/auth/useMe';
import { usePermission } from '../../shared/auth/usePermission';
import { bucketOf, countByBucket } from './pharmacyQueueBuckets';
import './PharmacyShell.css';

// 12-pharmacist.md §3: sidebar order as specified — Dashboard, History,
// Stock, Pharmacy Items, Lab Stock Requests, divider, Profile. Badges:
// dispense queue depth · combined low-stock and expiry alerts · pending
// lab requests. Same shell pattern as LabTechShell: one NavLink per item,
// each running its own usePermission check (renders null, never greyed
// out) and, where badged, its own polling query.
export function PharmacyShell() {
  const { logout } = useAuth();
  const { data: me } = useMe();
  const { pathname } = useLocation();
  const [drawerOpen, setDrawerOpen] = useState(false);
  useEffect(() => {
    if (drawerOpen) document.getElementById('workspace-main')?.focus();
    setDrawerOpen(false);
  }, [pathname]);
  useEffect(() => {
    if (!drawerOpen) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setDrawerOpen(false);
        document.getElementById('pharmacy-mobile-toggle')?.focus();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [drawerOpen]);
  const closeDrawer = () => {
    setDrawerOpen(false);
    document.getElementById('pharmacy-mobile-toggle')?.focus();
  };

  return (
    <div className="pharmacy-shell-outer">
      <div className="pharmacy-shell app-shell">
        <a className="skip-link" href="#workspace-main">Skip to content</a>
        <header className="pharmacy-mobile-header">
          <WorkspaceBrand workspace="Pharmacy" />
          <button id="pharmacy-mobile-toggle" type="button" aria-label="Open pharmacy navigation" aria-expanded={drawerOpen} aria-controls="pharmacy-sidebar" onClick={() => setDrawerOpen(true)}><Menu size={22} /></button>
        </header>
        {drawerOpen && <button type="button" className="pharmacy-drawer-scrim" aria-label="Close pharmacy navigation" onClick={closeDrawer} />}
        <aside id="pharmacy-sidebar" className={`pharmacy-sidebar app-sidebar staff-sidebar${drawerOpen ? ' pharmacy-sidebar-open' : ''}`}>
          <div className="pharmacy-brand-row"><WorkspaceBrand workspace="Pharmacy" /><button type="button" className="pharmacy-drawer-close" aria-label="Close pharmacy navigation" onClick={closeDrawer}><X size={20} /></button></div>
          <nav className="pharmacy-nav app-nav" aria-label="Pharmacy navigation">
            <DashboardLink />
            <DispensingQueueLink />
            <DirectSupplyPatientsLink />
            <DirectSupplyListLink />
            <HistoryLink />
            <StockLink />
            <PharmacyItemsLink />
            <LabStockRequestsLink />

            <div className="nav-divider" role="separator" />

            <NavLink to="/pharmacy/profile" className={({ isActive }) => (isActive ? 'nav-item nav-item-active' : 'nav-item')}>
              <WorkspaceNavIcon path="/pharmacy/profile" />Profile
            </NavLink>
          </nav>
          <div className="pharmacy-sidebar-footer app-sidebar-footer">
            <WorkspaceUser name={me?.username} role="Pharmacy" />
            <button type="button" className="pharmacy-logout app-logout" onClick={() => logout()}>
              Sign out
            </button>
          </div>
        </aside>
        <main id="workspace-main" tabIndex={-1} className="pharmacy-content app-content staff-workspace">
          <div className="workspace-body"><Outlet /></div>
        </main>
      </div>
    </div>
  );
}

function DirectSupplyPatientsLink() {
  const canSee = usePermission('PHARMACY_DIRECT_SUPPLY_CREATE');
  if (!canSee) return null;
  return <NavLink to="/pharmacy/direct-patients" className={({ isActive }) => isActive ? 'nav-item nav-item-active' : 'nav-item'}>
    <WorkspaceNavIcon path="/pharmacy/direct-patients" />Direct pharmacy patients
  </NavLink>;
}

function DirectSupplyListLink() {
  const canSee = usePermission('PHARMACY_DIRECT_SUPPLY_PROPOSE');
  if (!canSee) return null;
  return <NavLink to="/pharmacy/direct-supply-list" className={({ isActive }) => isActive ? 'nav-item nav-item-active' : 'nav-item'}>
    <WorkspaceNavIcon path="/pharmacy/direct-supply-list" />Propose direct supply medicines
  </NavLink>;
}

function DashboardLink() {
  const { accessToken } = useAuth();
  const canSee = usePermission('PRESCRIPTION_QUEUE_READ');

  const { data } = useQuery({
    queryKey: ['prescriptions', 'queue'],
    queryFn: () => fetchPrescriptionQueue(accessToken as string),
    enabled: canSee && accessToken != null,
    refetchInterval: 15_000,
  });

  if (!canSee) return null;

  const rows = data ?? [];
  const readyCount = countByBucket(rows, 'ready');
  const hasEmergency = rows.some((row) => bucketOf(row, rows) === 'emergency');

  return (
    <NavLink to="/pharmacy" end className={({ isActive }) => (isActive ? 'nav-item nav-item-active' : 'nav-item')}>
      <span className="nav-item-label">
        <span className="nav-item-label-text">
          <WorkspaceNavIcon path="/pharmacy" />Dashboard
          {hasEmergency && (
            <span className="nav-emergency-dot" aria-label="Emergency bypass waiting" title="Emergency bypass waiting" />
          )}
        </span>
        <span className="badge badge-neutral">{readyCount}</span>
      </span>
    </NavLink>
  );
}

function DispensingQueueLink() {
  const canSee = usePermission('PRESCRIPTION_QUEUE_READ');
  if (!canSee) return null;
  return (
    <NavLink
      to="/pharmacy/dispensing"
      className={({ isActive }) => (isActive ? 'nav-item nav-item-active' : 'nav-item')}
    >
      <WorkspaceNavIcon path="/pharmacy/dispensing" />Dispensing queue
    </NavLink>
  );
}

function HistoryLink() {
  const canSee = usePermission('DISPENSE_HISTORY_READ');
  if (!canSee) return null;
  return (
    <NavLink to="/pharmacy/history" className={({ isActive }) => (isActive ? 'nav-item nav-item-active' : 'nav-item')}>
      <WorkspaceNavIcon path="/pharmacy/history" />History
    </NavLink>
  );
}

function StockLink() {
  const { accessToken } = useAuth();
  const canSee = usePermission('STOCK_READ');

  const { data: alerts } = useQuery({
    queryKey: ['stock-alerts'],
    queryFn: () => fetchStockAlerts(accessToken as string),
    enabled: canSee && accessToken != null,
    refetchInterval: 60_000,
  });

  if (!canSee) return null;

  const alertCount = (alerts?.lowStock.length ?? 0) + (alerts?.expiringBatches.length ?? 0);

  return (
    <NavLink to="/pharmacy/stock" className={({ isActive }) => (isActive ? 'nav-item nav-item-active' : 'nav-item')}>
      <span className="nav-item-label">
        <span className="nav-item-label-text"><WorkspaceNavIcon path="/pharmacy/stock" />Stock</span>
        {alertCount > 0 && <span className="badge badge-warning">{alertCount}</span>}
      </span>
    </NavLink>
  );
}

function PharmacyItemsLink() {
  const canSee = usePermission('PHARMACY_ITEM_PROPOSE');
  if (!canSee) return null;
  return (
    <NavLink to="/pharmacy/items" className={({ isActive }) => (isActive ? 'nav-item nav-item-active' : 'nav-item')}>
      <WorkspaceNavIcon path="/pharmacy/items" />Pharmacy Items
    </NavLink>
  );
}

function LabStockRequestsLink() {
  const { accessToken } = useAuth();
  const canSee = usePermission('LAB_STOCK_REQUEST_REVIEW');

  const { data } = useQuery({
    queryKey: ['lab-stock-requests', 'pending'],
    queryFn: () => fetchPendingLabStockRequests(accessToken as string),
    enabled: canSee && accessToken != null,
    refetchInterval: 15_000,
  });

  if (!canSee) return null;

  const pendingCount = (data ?? []).length;

  return (
    <NavLink to="/pharmacy/lab-stock-requests" className={({ isActive }) => (isActive ? 'nav-item nav-item-active' : 'nav-item')}>
      <span className="nav-item-label">
        <span className="nav-item-label-text"><WorkspaceNavIcon path="/pharmacy/lab-stock-requests" />Lab Stock Requests</span>
        {pendingCount > 0 && <span className="badge badge-neutral">{pendingCount}</span>}
      </span>
    </NavLink>
  );
}
