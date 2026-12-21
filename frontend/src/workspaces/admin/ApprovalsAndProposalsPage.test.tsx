import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { ApprovalsAndProposalsPage } from './ApprovalsAndProposalsPage';
import { fetchMyApprovalHistory } from '../../shared/api/approvalHistory';

vi.mock('../../shared/auth/AuthProvider', () => ({ useAuth: () => ({ accessToken: 'test-token' }) }));
vi.mock('../../shared/api/approvalHistory', () => ({ fetchMyApprovalHistory: vi.fn() }));
vi.mock('./PricingPage', () => ({ PricingPage: () => <p>Pricing approvals</p> }));
vi.mock('./RevenuePage', () => ({ RevenuePage: () => <p>Revenue approvals</p> }));
vi.mock('./StockAdjustmentApprovalsPage', () => ({ StockAdjustmentApprovalsPage: () => <p>Stock approvals</p> }));
vi.mock('./DirectSupplyApprovalsPage', () => ({ DirectSupplyApprovalsPage: () => <p>Direct supply approvals</p> }));

describe('approvals and proposals', () => {
  it('shows only the signed-in reviewer’s completed actions in the History tab', async () => {
    vi.mocked(fetchMyApprovalHistory).mockResolvedValue([{
      id: 'decision-1', category: 'Pricing', item: 'Price change: Amoxicillin',
      decision: 'APPROVED', decidedAt: '2026-12-16T08:00:00Z', note: 'Checked supplier price',
    }]);
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(<QueryClientProvider client={client}><ApprovalsAndProposalsPage /></QueryClientProvider>);

    expect(screen.getByRole('tab', { name: 'Pending' })).toHaveAttribute('aria-selected', 'true');
    fireEvent.click(screen.getByRole('tab', { name: 'History' }));

    expect(await screen.findByText('Price change: Amoxicillin')).toBeInTheDocument();
    expect(screen.getByText('Approved')).toBeInTheDocument();
    expect(screen.getByText('Checked supplier price')).toBeInTheDocument();
    await waitFor(() => expect(fetchMyApprovalHistory).toHaveBeenCalledWith(0, 51, 'test-token'));
  });
});
