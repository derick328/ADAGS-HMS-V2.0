import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as api from '../api/client';
import { AuthProvider, useAuth } from './AuthProvider';
import { IDLE_TIMEOUT_MS, LAST_ACTIVITY_KEY } from './sessionActivity';

vi.mock('../api/client', () => ({
  login: vi.fn(), refresh: vi.fn(), logout: vi.fn(), setAccessTokenRefresher: vi.fn(),
}));

function AuthControls() {
  const { status, login } = useAuth();
  return <>
    <span>{status}</span>
    <button onClick={() => void login('staff', 'password')}>Sign in</button>
  </>;
}

describe('shared idle logout', () => {
  beforeEach(() => {
    window.localStorage.clear();
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-01-01T00:00:00Z'));
    vi.mocked(api.refresh).mockRejectedValue(new Error('No cookie'));
    vi.mocked(api.login).mockResolvedValue({
      accessToken: 'access-token',
      accessTokenExpiresAt: new Date(Date.now() + 60 * 60 * 1000).toISOString(),
    } as Awaited<ReturnType<typeof api.login>>);
    vi.mocked(api.logout).mockResolvedValue(undefined);
  });

  afterEach(() => {
    vi.clearAllMocks();
    vi.useRealTimers();
    window.localStorage.clear();
  });

  it('logs out after forty idle minutes and resets the clock on user input', async () => {
    render(<QueryClientProvider client={new QueryClient()}><AuthProvider><AuthControls /></AuthProvider></QueryClientProvider>);
    vi.mocked(api.refresh).mockResolvedValue({
      accessToken: 'refreshed-token',
      accessTokenExpiresAt: new Date(Date.now() + 60 * 60 * 1000).toISOString(),
    } as Awaited<ReturnType<typeof api.refresh>>);
    await act(async () => { fireEvent.click(screen.getByText('Sign in')); });
    expect(screen.getByText('authenticated')).toBeInTheDocument();

    await act(async () => { vi.advanceTimersByTime(10 * 60 * 1000); });
    fireEvent.keyDown(window, { key: 'Tab' });
    expect(window.localStorage.getItem(LAST_ACTIVITY_KEY)).toBe(String(Date.now()));
    await act(async () => { vi.advanceTimersByTime(IDLE_TIMEOUT_MS - 1000); });
    expect(screen.getByText('authenticated')).toBeInTheDocument();
    await act(async () => { vi.advanceTimersByTime(1000); });
    expect(screen.getByText('unauthenticated')).toBeInTheDocument();
    expect(api.logout).toHaveBeenCalledWith('refreshed-token');
  });

  it('keeps an active user signed in beyond one hour', async () => {
    vi.mocked(api.login).mockResolvedValue({
      accessToken: 'access-token',
      accessTokenExpiresAt: new Date(Date.now() + 15 * 60 * 1000).toISOString(),
    } as Awaited<ReturnType<typeof api.login>>);
    vi.mocked(api.refresh).mockImplementation(async () => ({
      accessToken: 'refreshed-token',
      accessTokenExpiresAt: new Date(Date.now() + 15 * 60 * 1000).toISOString(),
    } as Awaited<ReturnType<typeof api.refresh>>));
    render(<QueryClientProvider client={new QueryClient()}><AuthProvider><AuthControls /></AuthProvider></QueryClientProvider>);
    await act(async () => { fireEvent.click(screen.getByText('Sign in')); });

    for (let step = 0; step < 4; step++) {
      await act(async () => { await vi.advanceTimersByTimeAsync(20 * 60 * 1000); });
      fireEvent.keyDown(window, { key: 'Tab' });
    }
    expect(screen.getByText('authenticated')).toBeInTheDocument();
    expect(api.refresh).toHaveBeenCalled();
    expect(api.logout).not.toHaveBeenCalled();

    await act(async () => { await vi.advanceTimersByTimeAsync(IDLE_TIMEOUT_MS); });
    expect(screen.getByText('unauthenticated')).toBeInTheDocument();
  });

  it('does not restore a refresh cookie after an idle browser reload', async () => {
    window.localStorage.setItem(LAST_ACTIVITY_KEY, String(Date.now() - IDLE_TIMEOUT_MS));
    await act(async () => {
      render(<QueryClientProvider client={new QueryClient()}><AuthProvider><AuthControls /></AuthProvider></QueryClientProvider>);
    });
    expect(screen.getByText('unauthenticated')).toBeInTheDocument();
    expect(api.refresh).not.toHaveBeenCalled();
    expect(api.logout).toHaveBeenCalledWith(null);
  });
});
