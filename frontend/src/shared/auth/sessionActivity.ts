export const IDLE_TIMEOUT_MS = 40 * 60 * 1000;
export const LAST_ACTIVITY_KEY = 'adags:last-user-activity';
export const SIGNED_OUT_KEY = 'adags:session-ended';

export function idleExpired(lastActivity: string | null, now = Date.now()): boolean {
  if (lastActivity === null) return false;
  const timestamp = Number(lastActivity);
  return !Number.isFinite(timestamp) || timestamp > now || now - timestamp >= IDLE_TIMEOUT_MS;
}
