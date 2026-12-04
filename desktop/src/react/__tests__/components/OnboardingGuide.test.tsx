/**
 * @vitest-environment jsdom
 */

import React from 'react';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useStore } from '../../stores';
import { OnboardingGuide } from '../../components/OnboardingGuide';

const server: { privacyNoticeSeen: boolean | undefined; fail: boolean } = {
  privacyNoticeSeen: false,
  fail: false,
};

const mocks = vi.hoisted(() => ({
  jarvisFetch: vi.fn(),
}));

vi.mock('../../hooks/use-jarvis-fetch', () => ({
  jarvisFetch: (path: string, opts?: RequestInit) => mocks.jarvisFetch(path, opts),
}));

function setupT() {
  const t = vi.fn((key: string) => {
    const translations: Record<string, string> = {
      'welcome.guide.privacyNotice': 'Dialogue is processed by the current provider.',
      'welcome.guide.privacyOk': 'Got it',
    };
    return translations[key] ?? key;
  });
  vi.stubGlobal('t', t);
  (window as unknown as { t: typeof t }).t = t;
}

describe('OnboardingGuide', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    setupT();
    useStore.setState({ activeServerConnectionId: 'local' } as never);
    server.privacyNoticeSeen = false;
    server.fail = false;
    mocks.jarvisFetch.mockImplementation(async (path: string) => {
      if (server.fail) throw new Error(`jarvisFetch ${path}: server connection not ready`);
      const onboardingUi = server.privacyNoticeSeen === undefined
        ? {}
        : { privacyNoticeSeen: server.privacyNoticeSeen };
      return new Response(JSON.stringify({ onboardingUi }), { status: 200 });
    });
  });

  afterEach(() => {
    cleanup();
  });

  it('renders the notice when privacyNoticeSeen is absent', async () => {
    render(<OnboardingGuide />);
    expect(await screen.findByText('Dialogue is processed by the current provider.')).toBeInTheDocument();
  });

  it('stays hidden when privacyNoticeSeen is true', async () => {
    server.privacyNoticeSeen = true;
    render(<OnboardingGuide />);
    await waitFor(() => expect(mocks.jarvisFetch).toHaveBeenCalled());
    expect(screen.queryByText('Dialogue is processed by the current provider.')).toBeNull();
  });

  it('does not show the notice when the preference request fails', async () => {
    server.fail = true;
    render(<OnboardingGuide />);
    await waitFor(() => expect(mocks.jarvisFetch).toHaveBeenCalled());
    expect(screen.queryByText('Dialogue is processed by the current provider.')).toBeNull();
  });

  it('waits for a server connection before reading the preference', async () => {
    useStore.setState({ activeServerConnectionId: null } as never);
    render(<OnboardingGuide />);
    expect(mocks.jarvisFetch).not.toHaveBeenCalled();
    expect(screen.queryByText('Dialogue is processed by the current provider.')).toBeNull();
  });

  it('persists privacyNoticeSeen=true when dismissed', async () => {
    render(<OnboardingGuide />);
    await screen.findByText('Dialogue is processed by the current provider.');
    fireEvent.click(screen.getByRole('button', { name: 'Got it' }));
    await waitFor(() =>
      expect(mocks.jarvisFetch).toHaveBeenCalledWith(
        '/api/preferences/onboarding-ui',
        expect.objectContaining({ method: 'PUT', body: JSON.stringify({ privacyNoticeSeen: true }) }),
      ),
    );
  });
});
