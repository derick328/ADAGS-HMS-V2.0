import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { EncounterChangePanel } from './EncounterChangePanel';
import type { EncounterResponse } from '../../shared/api/encounters';

const requestChange = vi.hoisted(() => vi.fn(async () => ({ id: 'request-1' })));
vi.mock('../../shared/auth/AuthProvider', () => ({ useAuth: () => ({ accessToken: 'token' }) }));
vi.mock('../../shared/api/encounterChanges', () => ({
  fetchMyEncounterChanges: async () => [],
  fetchEligibleEncounterProviders: async () => [],
  requestEncounterChange: requestChange,
}));

const encounter = { id: 'encounter-1', state: 'AWAITING_CONSULT' } as EncounterResponse;

function renderPanel() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(<QueryClientProvider client={client}><EncounterChangePanel encounter={encounter} /></QueryClientProvider>);
}

describe('encounter change request', () => {
  beforeEach(() => requestChange.mockClear());

  it('shows the ten-word error and submits only after a complete reason', async () => {
    renderPanel();
    fireEvent.change(screen.getByLabelText('New status'), { target: { value: 'IN_CONSULT' } });
    fireEvent.change(screen.getByLabelText('Reason for change'), { target: { value: 'The status was entered incorrectly during this visit' } });
    fireEvent.click(screen.getByRole('button', { name: 'Request HOD approval' }));
    expect(screen.getByRole('alert')).toHaveTextContent('Enter at least 10 words');
    expect(requestChange).not.toHaveBeenCalled();

    fireEvent.change(screen.getByLabelText('Reason for change'), { target: { value: 'The status was entered incorrectly during this visit and needs correction' } });
    fireEvent.click(screen.getByRole('button', { name: 'Request HOD approval' }));
    await waitFor(() => expect(requestChange).toHaveBeenCalledWith('encounter-1', expect.objectContaining({
      targetState: 'IN_CONSULT',
      reason: 'The status was entered incorrectly during this visit and needs correction',
    }), 'token'));
  });
});
