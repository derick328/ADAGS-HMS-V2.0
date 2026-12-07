import { describe, expect, it } from 'vitest';
import { idleExpired, IDLE_TIMEOUT_MS } from './sessionActivity';

describe('session inactivity', () => {
  it('expires at forty minutes since the last user action', () => {
    const lastAction = 1_700_000_000_000;
    expect(idleExpired(String(lastAction), lastAction + IDLE_TIMEOUT_MS - 1)).toBe(false);
    expect(idleExpired(String(lastAction), lastAction + IDLE_TIMEOUT_MS)).toBe(true);
  });

  it('treats a corrupt activity timestamp as expired', () => {
    expect(idleExpired('invalid')).toBe(true);
  });
});
