/**
 * @vitest-environment jsdom
 */

import React from 'react';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom/vitest';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useStore } from '../../stores';
import { AgentIntroBubble } from '../../components/AgentIntroBubble';

const server: { tutorialSeen: boolean | undefined; status: 'ready' | 'pending' } = {
  tutorialSeen: false,
  status: 'ready',
};

const mocks = vi.hoisted(() => ({
  jarvisFetch: vi.fn(),
}));

vi.mock('../../hooks/use-jarvis-fetch', () => ({
  jarvisFetch: (path: string, opts?: RequestInit) => mocks.jarvisFetch(path, opts),
}));

const translations: Record<string, string> = {
  'common.user': 'User',
  'common.close': 'Close',
  'welcome.intro.greeting': 'Hi {userName},',
  'welcome.intro.lead': 'Here is what I can do:',
  'welcome.intro.fileLabel': 'Files',
  'welcome.intro.fileDesc': 'read write',
  'welcome.intro.infoLabel': 'Info',
  'welcome.intro.infoDesc': 'search',
  'welcome.intro.createLabel': 'Create',
  'welcome.intro.createDesc': 'images',
  'welcome.intro.ongoingLabel': 'Ongoing',
  'welcome.intro.ongoingDesc': 'reminders',
  'welcome.intro.soul': 'I have memory and personality.',
  'welcome.intro.outro': 'What next?',
  'welcome.intro.notReady': 'Model not ready',
  'welcome.intro.btnModel': 'Set up a model',
  'welcome.intro.btnStart': 'Get started',
  'welcome.intro.btnLook': 'Look around',
};

function setupT() {
  const t = vi.fn((key: string, vars?: Record<string, unknown>) => {
    const tpl = translations[key] ?? key;
    return tpl.replace(/\{(\w+)\}/g, (_m, n) => String((vars as Record<string, unknown>)?.[n] ?? `{${n}}`));
  });
  vi.stubGlobal('t', t);
  (window as unknown as { t: typeof t }).t = t;
}

describe('AgentIntroBubble', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    setupT();
    useStore.setState({ userName: 'George', locale: 'en', activeServerConnectionId: 'local' } as never);
    server.tutorialSeen = false;
    server.status = 'ready';
    mocks.jarvisFetch.mockImplementation(async (path: string) => {
      if (path.includes('onboarding-ui')) {
        const onboardingUi = server.tutorialSeen === undefined ? {} : { tutorialSeen: server.tutorialSeen };
        return new Response(JSON.stringify({ onboardingUi }), { status: 200 });
      }
      if (path.includes('provisioning-status')) {
        return new Response(JSON.stringify({ status: server.status }), { status: 200 });
      }
      return new Response(JSON.stringify({ ok: true }), { status: 200 });
    });
  });

  afterEach(() => {
    cleanup();
  });

  it('renders greeting with the user name when not yet seen', async () => {
    render(<AgentIntroBubble />);
    expect(await screen.findByText('Hi George,')).toBeInTheDocument();
    expect(screen.getByText('Here is what I can do:')).toBeInTheDocument();
  });

  it('does not render when tutorialSeen is true', async () => {
    server.tutorialSeen = true;
    render(<AgentIntroBubble />);
    await waitFor(() => expect(mocks.jarvisFetch).toHaveBeenCalled());
    await waitFor(() => expect(screen.queryByText('Hi George,')).toBeNull());
  });

  it('shows not-ready notice and model CTA when provisioning is pending', async () => {
    server.status = 'pending';
    render(<AgentIntroBubble />);
    expect(await screen.findByText('Model not ready')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Set up a model' })).toBeInTheDocument();
  });

  it('persists tutorialSeen=true when dismissed', async () => {
    render(<AgentIntroBubble />);
    await screen.findByText('Hi George,');
    fireEvent.click(screen.getByLabelText('Close'));
    await waitFor(() =>
      expect(mocks.jarvisFetch).toHaveBeenCalledWith(
        '/api/preferences/onboarding-ui',
        expect.objectContaining({ method: 'PUT', body: JSON.stringify({ tutorialSeen: true }) }),
      ),
    );
  });
});
