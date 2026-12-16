import { authFetch } from './client';

export interface ApprovalHistoryEntry {
  id: string;
  category: string;
  item: string;
  decision: string;
  decidedAt: string;
  note: string | null;
}

export function fetchMyApprovalHistory(offset: number, limit: number, accessToken: string): Promise<ApprovalHistoryEntry[]> {
  return authFetch(`/api/approval-history?offset=${offset}&limit=${limit}`, accessToken);
}
