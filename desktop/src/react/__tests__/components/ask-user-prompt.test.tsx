// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import React from 'react';
import { SessionConfirmationPrompt } from '../../components/input/SessionConfirmationPrompt';
import type { SessionConfirmationBlock } from '../../stores/chat-types';

const jarvisFetchMock = vi.fn<(path: string, opts?: RequestInit) => Promise<Response>>(
  async () => new Response('{}', { status: 200 }),
);

vi.mock('../../hooks/use-jarvis-fetch', () => ({
  jarvisFetch: (path: string, opts?: RequestInit) => jarvisFetchMock(path, opts),
  jarvisUrl: (path: string) => `http://127.0.0.1:3210${path}`,
}));

function askUserBlock(options: unknown = [
  { label: '方案 A：独立窗口', description: '点击后弹出独立的内置浏览器窗口' },
  { label: '方案 B：内嵌面板', description: '嵌入主窗口内容区，体验更一体' },
]): SessionConfirmationBlock {
  return {
    type: 'session_confirmation',
    confirmId: 'confirm-ask-1',
    kind: 'ask_user',
    surface: 'input',
    status: 'pending',
    title: 'Jarvis 想请你确认一下',
    body: '两个方案选哪个？',
    severity: 'normal',
    actions: { rejectLabel: '拒绝' },
    payload: {
      question: '两个方案选哪个？',
      options,
    },
  };
}

function lastConfirmBody() {
  const call = jarvisFetchMock.mock.calls.at(-1);
  return JSON.parse(String(call?.[1]?.body));
}

describe('ask_user confirmation prompt (v3)', () => {
  beforeEach(() => {
    jarvisFetchMock.mockClear();
  });

  afterEach(() => {
    cleanup();
  });

  it('renders the question with option labels and descriptions, submit disabled until an answer', () => {
    render(<SessionConfirmationPrompt block={askUserBlock()} />);

    expect(screen.getByText('两个方案选哪个？')).toBeTruthy();
    expect(screen.getByText('方案 A：独立窗口')).toBeTruthy();
    expect(screen.getByText('点击后弹出独立的内置浏览器窗口')).toBeTruthy();
    expect(screen.getByText('方案 B：内嵌面板')).toBeTruthy();
    expect(screen.getByText('嵌入主窗口内容区，体验更一体')).toBeTruthy();
    // 未选择也未输入时，提交按钮禁用。
    expect((screen.getByRole('button', { name: '提交' }) as HTMLButtonElement).disabled).toBe(true);
    // 选项是单选语义。
    expect(screen.getAllByRole('radio')).toHaveLength(2);
  });

  it('submits the chosen option label after selecting and clicking submit', async () => {
    render(<SessionConfirmationPrompt block={askUserBlock()} />);

    fireEvent.click(screen.getByRole('radio', { name: /方案 B：内嵌面板/ }));
    const submit = screen.getByRole('button', { name: '提交' }) as HTMLButtonElement;
    expect(submit.disabled).toBe(false);
    fireEvent.click(submit);

    await waitFor(() => expect(jarvisFetchMock).toHaveBeenCalled());
    const [path] = jarvisFetchMock.mock.calls.at(-1)!;
    expect(path).toBe('/api/confirm/confirm-ask-1');
    expect(lastConfirmBody()).toEqual({ action: 'confirmed', value: '方案 B：内嵌面板' });
  });

  it('sends the free-form answer when the user types instead of picking', async () => {
    render(<SessionConfirmationPrompt block={askUserBlock()} />);

    const input = screen.getByLabelText('没有合适的选项？') as HTMLTextAreaElement;
    fireEvent.change(input, { target: { value: '先帮我梳理整体架构' } });

    const submit = screen.getByRole('button', { name: '提交' }) as HTMLButtonElement;
    expect(submit.disabled).toBe(false);
    fireEvent.click(submit);

    await waitFor(() => expect(jarvisFetchMock).toHaveBeenCalled());
    expect(lastConfirmBody()).toEqual({ action: 'confirmed', value: '先帮我梳理整体架构' });
  });

  it('clears the radio selection when the user starts typing a custom answer', () => {
    render(<SessionConfirmationPrompt block={askUserBlock()} />);

    fireEvent.click(screen.getByRole('radio', { name: /方案 A：独立窗口/ }));
    expect(screen.getByRole('radio', { name: /方案 A：独立窗口/ }).getAttribute('aria-checked')).toBe('true');

    fireEvent.change(screen.getByLabelText('没有合适的选项？'), { target: { value: '都不对' } });
    expect(screen.getByRole('radio', { name: /方案 A：独立窗口/ }).getAttribute('aria-checked')).toBe('false');
  });

  it('submits a bare rejection without a value', async () => {
    render(<SessionConfirmationPrompt block={askUserBlock()} />);

    fireEvent.click(screen.getByRole('button', { name: '拒绝' }));

    await waitFor(() => expect(jarvisFetchMock).toHaveBeenCalled());
    expect(lastConfirmBody()).toEqual({ action: 'rejected' });
  });

  it('still renders legacy plain-string options', () => {
    render(<SessionConfirmationPrompt block={askUserBlock(['方案 A', '方案 B'])} />);

    expect(screen.getByRole('radio', { name: /方案 A/ })).toBeTruthy();
    expect(screen.getByRole('radio', { name: /方案 B/ })).toBeTruthy();
  });

  it('shows the resolved state instead of the controls once answered elsewhere', () => {
    const block = { ...askUserBlock(), status: 'rejected' as const };
    render(<SessionConfirmationPrompt block={block} />);

    expect(screen.getByText('已拒绝回答')).toBeTruthy();
    expect(screen.queryByRole('button', { name: '提交' })).toBeNull();
  });
});