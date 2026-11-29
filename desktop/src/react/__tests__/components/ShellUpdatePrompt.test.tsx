// @vitest-environment jsdom

import React from 'react';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ShellUpdatePromptDialog } from '../../components/ShellUpdatePrompt';
import type { AutoUpdateState } from '../../types';

const labels: Record<string, string> = {
  'settings.about.updateAvailable': 'New version v{version}',
  'settings.about.updateReadyInstall': 'v{version} ready',
  'settings.about.updateDownload': 'Download',
  'settings.about.updateInstallNow': 'Restart and update',
  'settings.about.updateInstallManualHint': 'Restart to finish installation',
  'common.close': 'Close',
  'common.cancel': '取消',
  'common.confirm': '确定',
};

function updateState(partial: Partial<AutoUpdateState>): AutoUpdateState {
  return {
    status: 'idle',
    version: null,
    releaseNotes: null,
    releaseUrl: null,
    downloadUrl: null,
    progress: null,
    error: null,
    ...partial,
  };
}

beforeEach(() => {
  vi.useFakeTimers();
  window.t = ((key: string, vars?: Record<string, string | number>) => {
    let value = labels[key] ?? key;
    for (const [name, replacement] of Object.entries(vars ?? {})) {
      value = value.replace(`{${name}}`, String(replacement));
    }
    return value;
  }) as typeof window.t;
});

afterEach(() => {
  cleanup();
  document.body.innerHTML = '';
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('ShellUpdatePromptDialog', () => {
  it('asks before downloading and prompts again for installation after download', () => {
    const onDownload = vi.fn();
    const onInstall = vi.fn();
    const { rerender } = render(
      <ShellUpdatePromptDialog
        state={updateState({ status: 'available', version: '0.0.5', releaseNotes: 'Update notes' })}
        onDownload={onDownload}
        onInstall={onInstall}
      />,
    );

    expect(screen.getByRole('dialog', { name: 'New version v0.0.5' })).toBeTruthy();
    expect(screen.getByText('Update notes')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Download' }));
    expect(onDownload).toHaveBeenCalledTimes(1);
    expect(onInstall).not.toHaveBeenCalled();

    act(() => vi.advanceTimersByTime(300));
    rerender(
      <ShellUpdatePromptDialog
        state={updateState({ status: 'downloaded', version: '0.0.5' })}
        onDownload={onDownload}
        onInstall={onInstall}
      />,
    );

    expect(screen.getByRole('dialog', { name: '新版本已准备好' })).toBeTruthy();
    expect(screen.getByText('点确定立即更新')).toBeTruthy();
    expect(screen.getByRole('button', { name: '取消' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Close' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: '确定' }));
    expect(onInstall).toHaveBeenCalledTimes(1);
  });

  it('closes a downloaded prompt from Cancel or the corner X without installing', () => {
    const onInstall = vi.fn();
    const { rerender } = render(
      <ShellUpdatePromptDialog
        state={updateState({ status: 'downloaded', version: '0.0.5' })}
        onInstall={onInstall}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: '取消' }));
    act(() => vi.advanceTimersByTime(300));
    expect(onInstall).not.toHaveBeenCalled();
    expect(screen.queryByRole('dialog')).toBeNull();

    rerender(
      <ShellUpdatePromptDialog
        state={updateState({ status: 'downloaded', version: '0.0.5' })}
        onInstall={onInstall}
      />,
    );
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('does not reopen the same available prompt after dismissal', () => {
    const { rerender } = render(
      <ShellUpdatePromptDialog state={updateState({ status: 'available', version: '0.0.5' })} />,
    );
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    act(() => vi.advanceTimersByTime(300));

    rerender(<ShellUpdatePromptDialog state={updateState({ status: 'available', version: '0.0.5' })} />);
    expect(screen.queryByRole('dialog')).toBeNull();

    rerender(<ShellUpdatePromptDialog state={updateState({ status: 'available', version: '0.0.6' })} />);
    expect(screen.getByRole('dialog', { name: 'New version v0.0.6' })).toBeTruthy();
  });
});
