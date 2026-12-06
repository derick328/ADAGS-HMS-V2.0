import { authFetch } from './client';
import type { components } from './types';

export type PaidLineRefundRequest = components['schemas']['PaidLineRefundRequestView'];

export function requestPaidLineRefund(lineId: string, reason: string, accessToken: string): Promise<PaidLineRefundRequest> {
  return authFetch(`/api/billing/invoice-lines/${lineId}/refund-requests`, accessToken,
    { method: 'POST', body: JSON.stringify({ reason }) });
}

export function fetchPendingPaidLineRefunds(accessToken: string): Promise<PaidLineRefundRequest[]> {
  return authFetch('/api/billing/paid-line-refund-requests/pending', accessToken);
}

export function reviewPaidLineRefund(id: string, approve: boolean, note: string, accessToken: string): Promise<PaidLineRefundRequest> {
  return authFetch(`/api/billing/paid-line-refund-requests/${id}/review`, accessToken,
    { method: 'POST', body: JSON.stringify({ approve, note }) });
}
