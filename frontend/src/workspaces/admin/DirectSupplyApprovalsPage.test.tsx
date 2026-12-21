import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { DirectSupplyApprovalsPage } from './DirectSupplyApprovalsPage';
import { fetchPendingDirectSupplyProposals, reviewDirectSupplyProposal } from '../../shared/api/prescriptionVisits';

vi.mock('../../shared/auth/AuthProvider', () => ({ useAuth: () => ({ accessToken: 'token' }) }));
vi.mock('../../shared/auth/useFacilityScope', () => ({ useAdminFacilityId: () => 'facility-1' }));
vi.mock('../../shared/auth/usePermission', () => ({ usePermission: () => true }));
vi.mock('../../shared/api/prescriptionVisits', () => ({ fetchPendingDirectSupplyProposals: vi.fn(), reviewDirectSupplyProposal: vi.fn() }));

it('lets an admin approve a pharmacist proposal with a review note', async () => {
  vi.mocked(fetchPendingDirectSupplyProposals).mockResolvedValue([{
    id: 'proposal-1', facilityId: 'facility-1', itemId: 'item-1', itemName: 'Paracetamol',
    schedule: 'GENERAL_SALES', enabled: true, reason: 'Common need', status: 'PENDING',
    proposedBy: 'pharmacist-1', proposedAt: '2026-12-22T08:00:00Z',
  }]);
  vi.mocked(reviewDirectSupplyProposal).mockResolvedValue({} as never);
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(<QueryClientProvider client={client}><DirectSupplyApprovalsPage /></QueryClientProvider>);

  expect(await screen.findByText('Pharmacist’s reason: Common need')).toBeInTheDocument();
  const approve = screen.getByRole('button', { name: 'Approve' });
  expect(approve).toBeDisabled();
  fireEvent.change(screen.getByRole('textbox', { name: 'Admin review note' }), { target: { value: 'Suitable for direct supply' } });
  fireEvent.click(approve);

  await waitFor(() => expect(reviewDirectSupplyProposal).toHaveBeenCalledWith(
    'proposal-1', true, 'Suitable for direct supply', 'token'));
});
