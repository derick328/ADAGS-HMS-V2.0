import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { ApprovedConsultationCorrectionPanel } from './ConsultationCorrectionPanel';
import type { ConsultationCorrectionRequest } from '../../shared/api/consultationCorrections';

const submitCorrection = vi.hoisted(() => vi.fn(async () => ({ id: 'new-record' })));
vi.mock('../../shared/auth/AuthProvider', () => ({ useAuth: () => ({ accessToken: 'token' }) }));
vi.mock('../../shared/api/consultationCorrections', () => ({ submitConsultationCorrection: submitCorrection }));

const request = {
  id: 'approved-request-1', encounterId: 'encounter-1', patientId: 'patient-1',
  status: 'APPROVED', reason: 'The history was entered incorrectly',
  originalHpi: 'Old history', originalExamination: 'Old examination', originalTreatmentPlan: 'Old plan',
} as ConsultationCorrectionRequest;

describe('approved consultation correction', () => {
  it('edits the original note through the approved request', async () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(<QueryClientProvider client={client}><ApprovedConsultationCorrectionPanel request={request} /></QueryClientProvider>);
    expect(screen.getByLabelText('History of presenting illness')).toHaveValue('Old history');
    fireEvent.change(screen.getByLabelText('History of presenting illness'), { target: { value: 'Corrected history' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save correction' }));
    await waitFor(() => expect(submitCorrection).toHaveBeenCalledWith('approved-request-1', expect.objectContaining({
      historyOfPresentingIllness: 'Corrected history',
      physicalExamination: 'Old examination',
    }), 'token'));
  });
});
