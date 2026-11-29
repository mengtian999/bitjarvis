import { useId, useRef, useState } from 'react';
import type { AutoUpdateState } from '../types';
import { useAutoUpdateState } from '../hooks/use-auto-update-state';
import { useI18n } from '../hooks/use-i18n';
import { Button, ConfirmDialog, Overlay } from '../ui';
import { DigestSection } from './PostUpdateAnnouncement';
import styles from './ShellUpdatePrompt.module.css';

interface ShellUpdatePromptDialogProps {
  state: AutoUpdateState | null;
  onDownload?: () => void | Promise<unknown>;
  onInstall?: () => void | Promise<unknown>;
}

function UpdateReadyDialog({ open, onCancel, onConfirm }: {
  open: boolean;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  const { t } = useI18n();
  const titleId = useId();
  const titleRef = useRef<HTMLHeadingElement>(null);

  return (
    <Overlay
      open={open}
      scope="window"
      onClose={onCancel}
      closeOnBackdrop={false}
      closeOnEsc
      zIndex={1200}
      className={styles.readyDialog}
      initialFocusRef={titleRef}
      contentProps={{
        role: 'dialog',
        'aria-modal': true,
        'aria-labelledby': titleId,
      }}
    >
      <button
        type="button"
        className={styles.closeButton}
        aria-label={t('common.close')}
        onClick={onCancel}
      >
        <svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true">
          <path d="m4 4 8 8M12 4l-8 8" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
        </svg>
      </button>
      <div className={styles.readyIcon} aria-hidden="true">
        <svg width="25" height="25" viewBox="0 0 24 24" fill="none">
          <path d="m5 12 4.5 4.5L19 7" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      </div>
      <h2 ref={titleRef} id={titleId} tabIndex={-1} className={styles.readyTitle}>新版本已准备好</h2>
      <p className={styles.readyMessage}>点确定立即更新</p>
      <div className={styles.readyActions}>
        <Button variant="secondary" className={styles.readyAction} onClick={onCancel}>
          {t('common.cancel')}
        </Button>
        <Button variant="primary" className={styles.readyAction} onClick={onConfirm}>
          {t('common.confirm')}
        </Button>
      </div>
    </Overlay>
  );
}

/**
 * 纯视图部分导出给测试；生产入口由 ShellUpdatePrompt 注入主进程状态与 IPC。
 * 关闭只记住“当前阶段 + 当前版本”，因此下载完成后仍会再次提醒安装。
 */
export function ShellUpdatePromptDialog({ state, onDownload, onInstall }: ShellUpdatePromptDialogProps) {
  const { t } = useI18n();
  const [dismissedPromptKey, setDismissedPromptKey] = useState<string | null>(null);
  const actionable = state?.status === 'available' || state?.status === 'downloaded';
  const promptKey = actionable ? `${state.status}:${state.version || ''}` : null;
  const open = Boolean(promptKey && promptKey !== dismissedPromptKey);

  if (!state || !actionable || !promptKey) return null;

  const downloaded = state.status === 'downloaded';
  const dismiss = () => setDismissedPromptKey(promptKey);
  const handleConfirm = () => {
    if (downloaded) {
      void Promise.resolve(onInstall?.()).catch(() => {});
      return;
    }
    dismiss();
    void Promise.resolve(onDownload?.()).catch(() => {});
  };

  if (downloaded) {
    return <UpdateReadyDialog open={open} onCancel={dismiss} onConfirm={handleConfirm} />;
  }

  return (
    <ConfirmDialog
      open={open}
      scope="window"
      title={t('settings.about.updateAvailable', { version: state.version ?? '' })}
      confirmLabel={t('settings.about.updateDownload')}
      cancelLabel={t('common.close')}
      onConfirm={handleConfirm}
      onCancel={dismiss}
      zIndex={1200}
    >
      {state.digest ? (
        <DigestSection digest={state.digest} showHeading={false} />
      ) : state.releaseNotes ? (
        <p style={{ whiteSpace: 'pre-wrap' }}>{state.releaseNotes}</p>
      ) : null}
    </ConfirmDialog>
  );
}

export function ShellUpdatePrompt() {
  const state = useAutoUpdateState();
  return (
    <ShellUpdatePromptDialog
      state={state}
      onDownload={() => window.jarvis?.autoUpdateDownload?.()}
      onInstall={() => window.jarvis?.autoUpdateInstall?.()}
    />
  );
}
