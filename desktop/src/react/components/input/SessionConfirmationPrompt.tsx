import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import { createPortal } from 'react-dom';
import { jarvisFetch } from '../../hooks/use-jarvis-fetch';
import { useStore } from '../../stores';
import type { SessionConfirmationBlock } from '../../stores/chat-types';
import { Tooltip } from '../../ui';
import { ElicitationForm } from './ElicitationForm';
import {
  collectElicitationValue,
  initialElicitationValues,
  missingRequiredFields,
  readElicitationForm,
  type ElicitationValues,
} from './elicitation-schema';
import {
  grantForSession,
  grantPermanently,
  loadMcpApprovalIndex,
  resolveMcpApprovalTarget,
  sessionGrantCapabilityFromBlock,
  type McpApprovalTarget,
} from './mcp-approval-actions';
import styles from './InputArea.module.css';

type ConfirmationAction = 'confirmed' | 'rejected';

function textWithFallback(key: string, fallback: string) {
  const translated = window.t?.(key);
  return translated && translated !== key ? translated : fallback;
}

interface SessionConfirmationPromptProps {
  block: SessionConfirmationBlock;
  exiting?: boolean;
}

function displayTitle(block: SessionConfirmationBlock) {
  if (block.kind === 'computer_app_approval') {
    const appName = block.subject?.label || textWithFallback('approval.computerApp.defaultAppName', 'this app');
    const translated = window.t?.('approval.computerApp.controlTitle', { appName });
    if (translated && translated !== 'approval.computerApp.controlTitle') return translated;
    return `Allow Jarvis to control ${appName}`;
  }
  return block.title;
}

const TOOL_LABELS: Record<string, string> = {
  browser: 'browser',
  dm: 'DM',
  channel: 'channel',
  notify: 'notify',
  stage_files: 'staging files',
  terminal: 'terminal',
  write_stdin: 'terminal input',
  update_settings: 'settings',
  automation: 'automation',
  pin_memory: 'memory',
  unpin_memory: 'memory',
  record_experience: 'memory',
};

function humanToolLabel(toolName: string): string {
  if (!toolName) return '';
  return TOOL_LABELS[toolName] || toolName;
}
function displaySubject(block: SessionConfirmationBlock, mcpTarget: McpApprovalTarget | null) {
  if (block.kind === 'computer_app_approval') {
    return {
      label: 'computer app',
      detail: block.subject?.detail || block.subject?.label || '',
    };
  }
  // A deferred MCP tool arrives as the bridge. Naming the bridge tells the user
  // nothing about what is being asked, so the real tool is named instead.
  if (mcpTarget) {
    return {
      label: `${mcpTarget.connectorName} · ${mcpTarget.toolName}`,
      detail: block.subject?.detail || '',
    };
  }
  const subjectLabel = block.subject?.label || '';
  if (subjectLabel || block.subject?.detail) {
    return {
      label: humanToolLabel(subjectLabel),
      detail: block.subject?.detail || '',
    };
  }
  return {
    label: block.body || '',
    detail: '',
  };
}

function stringifyTooltipValue(value: unknown): string {
  if (value == null) return '';
  if (typeof value === 'string') return value;
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  try {
    return JSON.stringify(value, null, 2);
  } catch {
    return String(value);
  }
}

function formatParamsTooltip(params: unknown): string {
  if (!params || typeof params !== 'object' || Array.isArray(params)) {
    return stringifyTooltipValue(params);
  }
  const readable = Object.entries(params as Record<string, unknown>)
    .map(([key, value]) => {
      const text = stringifyTooltipValue(value);
      return text ? `${key}: ${text}` : '';
    })
    .filter(Boolean)
    .join('\n');
  const json = stringifyTooltipValue(params);
  if (!readable) return json;
  return readable;
}

function buildTooltipText(
  block: SessionConfirmationBlock,
  title: string,
  subject: { label: string; detail: string },
) {
  const lines: string[] = [];
  if (title) lines.push(title);
  const subjectLine = [subject.label, subject.detail].filter(Boolean).join(': ');
  if (subjectLine) lines.push(subjectLine);

  const params = block.payload?.params;
  const paramsText = formatParamsTooltip(params);
  if (paramsText) {
    lines.push(paramsText);
  } else if (block.body) {
    lines.push(block.body);
  }

  return Array.from(new Set(lines.map((line) => line.trim()).filter(Boolean))).join('\n\n');
}

export function SessionConfirmationPrompt({ block, exiting = false }: SessionConfirmationPromptProps) {
  const [submission, setSubmission] = useState<{ confirmId: string; action: ConfirmationAction; value?: unknown } | null>(null);
  const [menuOpen, setMenuOpen] = useState(false);
  const [menuStyle, setMenuStyle] = useState<CSSProperties>({});
  const [switchingMode, setSwitchingMode] = useState(false);
  const [mcpTarget, setMcpTarget] = useState<McpApprovalTarget | null>(null);
  const [missingKeys, setMissingKeys] = useState<ReadonlySet<string>>(() => new Set());
  // ask_user：单选行选择 + 自定义回答草稿
  const [askUserSelection, setAskUserSelection] = useState<string | null>(null);
  const [askUserCustomText, setAskUserCustomText] = useState('');
  const menuAnchorRef = useRef<HTMLDivElement>(null);
  const menuPanelRef = useRef<HTMLDivElement>(null);
  const currentSessionId = useStore((s: any) => s.currentSessionId) as string | null;
  const elicitation = useMemo(() => readElicitationForm(block), [block]);
  const [fieldValues, setFieldValues] = useState<ElicitationValues>(
    () => initialElicitationValues(elicitation),
  );
  useEffect(() => {
    setFieldValues(initialElicitationValues(elicitation));
    setMissingKeys(new Set());
  }, [elicitation]);

  const pending = block.status === 'pending' && !exiting;
  const submitting = submission?.confirmId === block.confirmId ? submission.action : null;
  // ask_user：agent 发起的提问。选项来自工具参数（v3 起为 {label, description}，
  // 兼容旧的纯字符串），点击单选行选中，底部可自定义回答或提交。
  const askUserOptions = useMemo(() => {
    if (block.kind !== 'ask_user') return [] as Array<{ label: string; description: string | null }>;
    const raw = block.payload?.options;
    if (!Array.isArray(raw)) return [] as Array<{ label: string; description: string | null }>;
    const options: Array<{ label: string; description: string | null }> = [];
    for (const item of raw) {
      const label = typeof item === 'string'
        ? item.trim()
        : (item && typeof item === 'object' && typeof (item as { label?: unknown }).label === 'string'
          ? String((item as { label: string }).label).trim()
          : '');
      if (!label) continue;
      const description = item && typeof item === 'object' && typeof (item as { description?: unknown }).description === 'string'
        ? String((item as { description: string }).description).trim()
        : '';
      options.push({ label, description: description || null });
    }
    return options.slice(0, 6);
  }, [block]);
  const isAskUser = block.kind === 'ask_user';
  const askUserQuestion = isAskUser
    ? (typeof block.payload?.question === 'string' && block.payload.question.trim()
      ? block.payload.question.trim()
      : (block.body || ''))
    : '';
  const confirmLabel = block.actions?.confirmLabel || window.t?.('common.approve') || '同意';
  const rejectLabel = block.actions?.rejectLabel || window.t?.('common.reject') || '拒绝';
  const title = displayTitle(block);
  const subject = displaySubject(block, mcpTarget);
  const hasSubject = !!(subject.label || subject.detail);
  const tooltipText = useMemo(() => buildTooltipText(block, title, subject), [block, subject, title]);
  const tooltipId = `session-confirmation-tooltip-${block.confirmId}`;
  const canDisableAskForConversation = block.kind === 'tool_action_approval';
  // The capability this confirmation can grant for the rest of the session.
  // MCP tools carry a real descriptor capability; non-MCP boundary tools
  // (browser / notify / stage_files) carry a synthetic `${toolName}:${action}`
  // key the wrapper put in the payload. Either way the user gets the same
  // "don't ask again this session" affordance.
  const sessionGrantCapability = useMemo(
    () => canDisableAskForConversation
      ? (mcpTarget?.capability || sessionGrantCapabilityFromBlock(block))
      : null,
    [canDisableAskForConversation, mcpTarget, block],
  );
  // When the automatic reviewer asked for human confirmation (Auto mode), show
  // its reason so the user understands why a card appeared instead of a silent
  // run. Empty for Ask-mode prompts where there is no reviewer decision.
  const reviewReason = typeof block.payload?.reviewReason === 'string' ? block.payload.reviewReason : '';
  const reviewRisk = typeof block.payload?.risk === 'string' ? block.payload.risk : '';
  const reviewNote = reviewReason
    ? `${textWithFallback('approval.reviewNotePrefix', '自动审核建议人工确认：')}${reviewReason}${reviewRisk ? `（${reviewRisk}）` : ''}`
    : '';
  // The server's own words explaining why it is asking. Shown in full above the
  // fields, since the summary row only has space for the connector and tool.
  const elicitationMessage = elicitation
    ? String(block.payload?.message || block.body || '')
    : '';
  const hasUnsupportedField = (elicitation?.unsupported.length || 0) > 0;
  const busy = !!submitting || switchingMode;
  // A form we cannot fill faithfully must not be sent as a half-answer.
  const confirmBlocked = busy || hasUnsupportedField;

  // Only a tool approval can be about an MCP tool, and the registry is only
  // worth reading when one is actually on screen.
  useEffect(() => {
    if (!pending || block.kind !== 'tool_action_approval') {
      setMcpTarget(null);
      return;
    }
    let cancelled = false;
    loadMcpApprovalIndex()
      .then((connectors) => {
        if (!cancelled) setMcpTarget(resolveMcpApprovalTarget(block, connectors));
      })
      .catch((err) => {
        // Without the registry the prompt simply offers the plain approve
        // button; it never guesses an identity it could not confirm.
        if (!cancelled) setMcpTarget(null);
        console.warn('[session-confirmation] mcp registry unavailable', err);
      });
    return () => { cancelled = true; };
  }, [block, pending]);

  const updateMenuPosition = useCallback(() => {
    const anchor = menuAnchorRef.current;
    if (!menuOpen || !anchor) return;
    const anchorRect = anchor.getBoundingClientRect();
    const panelRect = menuPanelRef.current?.getBoundingClientRect();
    const viewportPadding = 8;
    const gap = 6;
    const panelWidth = panelRect?.width || 160;
    const panelHeight = panelRect?.height || 36;

    const left = Math.max(
      viewportPadding,
      Math.min(anchorRect.right - panelWidth, window.innerWidth - panelWidth - viewportPadding),
    );
    const preferredTop = anchorRect.top - panelHeight - gap;
    const fallbackTop = Math.min(
      window.innerHeight - panelHeight - viewportPadding,
      anchorRect.bottom + gap,
    );
    const top = Math.max(viewportPadding, preferredTop < viewportPadding ? fallbackTop : preferredTop);

    setMenuStyle({
      position: 'fixed',
      top,
      left,
      zIndex: 10000,
    });
  }, [menuOpen]);

  useLayoutEffect(() => {
    updateMenuPosition();
  }, [updateMenuPosition]);

  useEffect(() => {
    if (!menuOpen) return;
    window.addEventListener('resize', updateMenuPosition);
    window.addEventListener('scroll', updateMenuPosition, true);
    return () => {
      window.removeEventListener('resize', updateMenuPosition);
      window.removeEventListener('scroll', updateMenuPosition, true);
    };
  }, [menuOpen, updateMenuPosition]);

  useEffect(() => {
    if (!menuOpen) return;
    const handler = (event: MouseEvent) => {
      const target = event.target as Node;
      if (menuAnchorRef.current?.contains(target)) return;
      if (menuPanelRef.current?.contains(target)) return;
      setMenuOpen(false);
    };
    document.addEventListener('mousedown', handler);
    return () => document.removeEventListener('mousedown', handler);
  }, [menuOpen]);

  useEffect(() => {
    setMenuOpen(false);
  }, [block.confirmId]);

  const submit = useCallback(async (action: ConfirmationAction, optionValue?: string) => {
    if (!pending || submitting) return;
    if (action === 'confirmed' && elicitation) {
      // A required field left blank is the user's omission, not the server's
      // problem; say so rather than sending an answer the server will reject.
      const missing = missingRequiredFields(elicitation, fieldValues);
      if (missing.length > 0) {
        setMissingKeys(new Set(missing.map(field => field.key)));
        return;
      }
    }
    setMenuOpen(false);
    setSubmission({ confirmId: block.confirmId, action, value: optionValue ?? null });
    // Only an approval carries answers; a rejection stays a bare decision.
    // ask_user 的选项点击直接把所选选项作为 value 回传。
    let value: unknown = null;
    if (action === 'confirmed') {
      if (optionValue != null) value = optionValue;
      else if (elicitation) value = collectElicitationValue(elicitation, fieldValues);
    }
    try {
      await jarvisFetch(`/api/confirm/${block.confirmId}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(value ? { action, value } : { action }),
      });
    } catch (err) {
      setSubmission((current) => (
        current?.confirmId === block.confirmId ? null : current
      ));
      console.warn('[session-confirmation] submit failed', err);
    }
  }, [block.confirmId, elicitation, fieldValues, pending, submitting]);

  const notifyFailure = (fallback: string) => {
    window.dispatchEvent(new CustomEvent('jarvis-inline-notice', {
      detail: { text: fallback, type: 'error' },
    }));
  };

  /** Approve now and stop asking about this one tool for the rest of the session. */
  const approveForSession = useCallback(async () => {
    if (!sessionGrantCapability || !currentSessionId || busy) return;
    setMenuOpen(false);
    setSwitchingMode(true);
    try {
      await grantForSession(currentSessionId, sessionGrantCapability);
      await submit('confirmed');
    } catch (err) {
      notifyFailure(textWithFallback('approval.mcpTool.grantFailed', '无法记住这次授权'));
      console.warn('[session-confirmation] session grant failed', err);
    } finally {
      setSwitchingMode(false);
    }
  }, [busy, currentSessionId, sessionGrantCapability, submit]);

  /** Approve now and record the grant against the connector. */
  const approvePermanently = useCallback(async () => {
    if (!mcpTarget || busy) return;
    setMenuOpen(false);
    setSwitchingMode(true);
    try {
      await grantPermanently(mcpTarget);
      await submit('confirmed');
    } catch (err) {
      notifyFailure(textWithFallback('approval.mcpTool.grantFailed', '无法记住这次授权'));
      console.warn('[session-confirmation] permanent grant failed', err);
    } finally {
      setSwitchingMode(false);
    }
  }, [busy, mcpTarget, submit]);

  const disableAskForConversation = useCallback(async () => {
    if (!pending || submitting || switchingMode || !canDisableAskForConversation) return;
    setMenuOpen(false);
    setSwitchingMode(true);
    try {
      const res = await jarvisFetch('/api/session-permission-mode', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ mode: 'operate', currentSessionOnly: true }),
      });
      const data = await res.json();
      if (!res.ok || data?.ok === false) {
        throw new Error(data?.error || 'failed to switch current session permission mode');
      }
      window.dispatchEvent(new CustomEvent('jarvis-plan-mode', {
        detail: { enabled: false, mode: data?.mode || 'operate' },
      }));
      await submit('confirmed');
    } catch (err) {
      notifyFailure(textWithFallback('input.accessModeLocked', '当前无法更改权限模式'));
      console.warn('[session-confirmation] disable ask for conversation failed', err);
    } finally {
      setSwitchingMode(false);
    }
  }, [canDisableAskForConversation, pending, submit, submitting, switchingMode]);

  const menu = menuOpen && typeof document !== 'undefined'
    ? createPortal(
      <div
        className={styles['session-confirmation-menu']}
        ref={menuPanelRef}
        role="menu"
        style={menuStyle}
      >
        {sessionGrantCapability && currentSessionId && (
          <button
            type="button"
            role="menuitem"
            className={styles['session-confirmation-menu-item']}
            data-testid="mcp-approve-session"
            onClick={approveForSession}
          >
            {textWithFallback('approval.allowThisAction', '本次不再询问此操作')}
          </button>
        )}
        {/* A server-declared destructive tool gets no permanent grant. The
            engine refuses to honour one anyway, so offering it would promise
            something that does not happen. */}
        {mcpTarget && !mcpTarget.destructive && (
          <button
            type="button"
            role="menuitem"
            className={styles['session-confirmation-menu-item']}
            data-testid="mcp-approve-always"
            onClick={approvePermanently}
          >
            {textWithFallback('approval.mcpTool.allowAlways', '始终允许此工具')}
          </button>
        )}
        <button
          type="button"
          role="menuitem"
          className={styles['session-confirmation-menu-item']}
          onClick={disableAskForConversation}
        >
          {textWithFallback('input.noAskThisConversation', '本对话全部自动执行')}
        </button>
      </div>,
      document.body,
    )
    : null;

  // ask_user 专用卡片（v3）：标题 + 选项（标题/说明）+ 自定义回答 + 提交，
  // 不走通用审批卡的布局与菜单。
  if (isAskUser) {
    const answeredValue = typeof submission?.value === 'string' ? submission.value : null;
    const answered = block.status === 'confirmed';
    const unanswered = block.status === 'timeout' || block.status === 'aborted';
    return (
      <div
        className={`${styles['session-confirmation-prompt']} ${styles['ask-user-prompt']} ${exiting ? styles['session-confirmation-prompt-exiting'] : ''}`}
        data-confirm-id={block.confirmId}
        data-status={block.status}
        data-kind="ask_user"
      >
        <div className={styles['ask-user-head']}>
          <span className={styles['ask-user-head-icon']} aria-hidden="true">
            <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round">
              <circle cx="12" cy="12" r="10" />
              <path d="M9.1 9a3 3 0 0 1 5.8 1c0 2-3 2.2-3 4" />
              <line x1="12" y1="17.3" x2="12" y2="17.4" />
            </svg>
          </span>
          <span className={styles['ask-user-head-title']}>
            {textWithFallback('askUser.head', '提问')}
          </span>
          {pending && (
            <button
              type="button"
              className={styles['ask-user-reject']}
              onClick={() => submit('rejected')}
              disabled={busy}
            >
              {rejectLabel}
            </button>
          )}
        </div>
        {pending ? (
          <>
            {askUserQuestion && <div className={styles['ask-user-question']}>{askUserQuestion}</div>}
            <div
              className={styles['ask-user-radio-list']}
              role="radiogroup"
              aria-label={askUserQuestion || undefined}
            >
              {askUserOptions.map((option) => (
                <button
                  key={option.label}
                  type="button"
                  role="radio"
                  aria-checked={askUserSelection === option.label}
                  className={styles['ask-user-radio']}
                  data-testid="ask-user-option"
                  onClick={() => {
                    setAskUserSelection(option.label);
                    setAskUserCustomText('');
                  }}
                  disabled={busy}
                >
                  <span className={styles['ask-user-radio-dot']} aria-hidden="true" />
                  <span className={styles['ask-user-radio-body']}>
                    <span className={styles['ask-user-radio-title']}>{option.label}</span>
                    {option.description && (
                      <span className={styles['ask-user-radio-desc']}>{option.description}</span>
                    )}
                  </span>
                </button>
              ))}
            </div>
            <div className={styles['ask-user-custom']}>
              <label
                className={styles['ask-user-custom-label']}
                htmlFor={`ask-user-custom-${block.confirmId}`}
              >
                {textWithFallback('askUser.customLabel', '没有合适的选项？')}
              </label>
              <textarea
                id={`ask-user-custom-${block.confirmId}`}
                className={styles['ask-user-custom-input']}
                rows={1}
                value={askUserCustomText}
                placeholder={textWithFallback('askUser.customPlaceholder', '输入您的答案…')}
                onChange={(event) => {
                  const next = event.target.value;
                  setAskUserCustomText(next);
                  // 自定义回答与选项互斥：开始输入时清掉单选状态。
                  if (next.trim()) setAskUserSelection(null);
                  const el = event.currentTarget;
                  el.style.height = 'auto';
                  el.style.height = `${Math.min(el.scrollHeight, 120)}px`;
                }}
                disabled={busy}
              />
            </div>
            <div className={styles['ask-user-foot']}>
              <button
                type="button"
                className={styles['ask-user-submit']}
                disabled={busy || (!askUserCustomText.trim() && !askUserSelection)}
                onClick={() => submit('confirmed', askUserCustomText.trim() || askUserSelection || '')}
              >
                {textWithFallback('askUser.submit', '提交')}
              </button>
            </div>
          </>
        ) : (
          <div className={styles['ask-user-resolved']}>
            {answered ? (
              <>
                <span className={styles['ask-user-resolved-mark']}>✓</span>
                <span>
                  {textWithFallback('askUser.selectedPrefix', '已选择：')}
                  {answeredValue && <b>{answeredValue}</b>}
                </span>
              </>
            ) : unanswered ? (
              <>
                <span className={styles['ask-user-resolved-mark-muted']}>–</span>
                <span>{textWithFallback('askUser.noAnswerLabel', '未回答')}</span>
              </>
            ) : (
              <>
                <span className={styles['ask-user-resolved-mark-reject']}>✕</span>
                <span>{textWithFallback('askUser.rejectedLabel', '已拒绝回答')}</span>
              </>
            )}
          </div>
        )}
      </div>
    );
  }

  return (
    <div
      className={`${styles['session-confirmation-prompt']} ${exiting ? styles['session-confirmation-prompt-exiting'] : ''}`}
      data-confirm-id={block.confirmId}
      data-status={block.status}
      // A destructive tool is styled as the danger it is, whatever severity the
      // generic approval path assigned.
      data-severity={mcpTarget?.destructive ? 'danger' : (block.severity || 'normal')}
    >
      <Tooltip
        id={tooltipId}
        content={tooltipText}
        disabled={!tooltipText}
        placement="top"
        align="start"
        variant="panel"
      >
        {({ ref, ...tooltipProps }) => (
          <div
            className={styles['session-confirmation-body']}
            ref={(node) => ref(node)}
            data-testid="session-confirmation-summary"
            tabIndex={0}
            {...tooltipProps}
          >
            <div className={styles['session-confirmation-title']}>{title}</div>
            {hasSubject && (
              <div className={styles['session-confirmation-subject']}>
                {subject.label && <span className={styles['session-confirmation-subject-label']}>{subject.label}</span>}
                {subject.detail && <span className={styles['session-confirmation-subject-detail']}>{subject.detail}</span>}
              </div>
            )}
            {reviewNote && (
              <div className={styles['session-confirmation-review-note']}>{reviewNote}</div>
            )}
          </div>
        )}
      </Tooltip>
      {pending && elicitation && (
        <ElicitationForm
          form={elicitation}
          values={fieldValues}
          message={elicitationMessage}
          busy={busy}
          missingKeys={missingKeys}
          onChange={(key, value) => {
            setFieldValues((current) => ({ ...current, [key]: value }));
            setMissingKeys((current) => {
              if (!current.has(key)) return current;
              const next = new Set(current);
              next.delete(key);
              return next;
            });
          }}
        />
      )}
      {pending ? (
        <div className={styles['session-confirmation-actions']}>
          <button
            type="button"
            className={`${styles['session-confirmation-button']} ${styles['session-confirmation-button-reject']}`}
            onClick={() => submit('rejected')}
            disabled={busy}
          >
            {rejectLabel}
          </button>
          {canDisableAskForConversation ? (
            <div className={styles['session-confirmation-confirm-wrap']} ref={menuAnchorRef}>
              <div className={styles['session-confirmation-split']}>
                <button
                  type="button"
                  className={`${styles['session-confirmation-button']} ${styles['session-confirmation-button-confirm']} ${styles['session-confirmation-split-main']}`}
                  onClick={() => submit('confirmed')}
                  disabled={busy}
                >
                  {confirmLabel}
                </button>
                <button
                  type="button"
                  className={`${styles['session-confirmation-button']} ${styles['session-confirmation-button-confirm']} ${styles['session-confirmation-menu-trigger']}`}
                  aria-label={textWithFallback('input.confirmMoreOptions', '更多确认选项')}
                  aria-expanded={menuOpen}
                  onClick={() => setMenuOpen((open) => !open)}
                  disabled={busy}
                >
                  <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                    <path d="m6 9 6 6 6-6" />
                  </svg>
                </button>
              </div>
              {menu}
            </div>
          ) : (
            <button
              type="button"
              className={`${styles['session-confirmation-button']} ${styles['session-confirmation-button-confirm']}`}
              onClick={() => submit('confirmed')}
              disabled={confirmBlocked}
            >
              {confirmLabel}
            </button>
          )}
        </div>
      ) : (
        <div className={styles['session-confirmation-resolved']}>
          {block.status === 'confirmed'
            ? (window.t?.('common.approved') || '已同意')
            : (window.t?.('common.rejected') || '已拒绝')}
        </div>
      )}
    </div>
  );
}
