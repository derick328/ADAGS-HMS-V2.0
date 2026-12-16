import { PageHeader } from '../../shared/components/PageHeader';
import { Tabs } from '../../shared/components/Tabs';
import { ApprovalHistoryPage } from './ApprovalHistoryPage';
import { PricingPage } from './PricingPage';
import { RevenuePage } from './RevenuePage';
import { StockAdjustmentApprovalsPage } from './StockAdjustmentApprovalsPage';

export function ApprovalsAndProposalsPage() {
  return <div className="staff-page-stack">
    <PageHeader title="Approvals and proposals" description="Review pricing, invoice, refund, stock, and outstanding packaging proposals." />
    <Tabs aria-label="Approvals and proposals" variant="underline" unmountInactivePanels items={[
      { id: 'pending', label: 'Pending', content: <div className="staff-page-stack">
        <PricingPage approvalsOnly />
        <RevenuePage approvalsOnly />
        <StockAdjustmentApprovalsPage />
      </div> },
      { id: 'history', label: 'History', content: <ApprovalHistoryPage /> },
    ]} />
  </div>;
}
