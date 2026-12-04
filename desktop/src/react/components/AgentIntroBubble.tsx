import { useCallback, useEffect, useState } from 'react';
import { jarvisFetch } from '../hooks/use-jarvis-fetch';
import { useI18n } from '../hooks/use-i18n';
import { useStore } from '../stores';
import { openSettingsModal } from '../stores/settings-modal-actions';
import { AgentAvatar, type AgentDisplayInfo } from '../utils/agent-display';
import styles from './Welcome.module.css';

interface OnboardingUiState {
  tutorialSeen?: boolean;
}

interface Category {
  emoji: string;
  labelKey: string;
  descKey: string;
}

const CATEGORIES: Category[] = [
  { emoji: '🗂️', labelKey: 'welcome.intro.fileLabel', descKey: 'welcome.intro.fileDesc' },
  { emoji: '🔍', labelKey: 'welcome.intro.infoLabel', descKey: 'welcome.intro.infoDesc' },
  { emoji: '🎨', labelKey: 'welcome.intro.createLabel', descKey: 'welcome.intro.createDesc' },
  { emoji: '⏰', labelKey: 'welcome.intro.ongoingLabel', descKey: 'welcome.intro.ongoingDesc' },
];

/**
 * AgentIntroBubble — 欢迎页/空对话态的「Agent 预置欢迎气泡」。
 *
 * B2：以**会话流里的首条 assistant 消息**样式呈现（头像行 + 正文），与真实聊天消息
 * 的视觉一致，紧贴输入框、位于会话区内，不再是一张把输入框顶出屏幕的悬浮卡片。
 * 但它**不是真实消息**：纯展示，不进会话上下文 / 记忆。
 * - 仅展示一次：读取 onboardingUi.tutorialSeen，关闭即持久化为 true。
 * - 模型未就绪（provisioning pending）时，内嵌“去配置模型”CTA。
 */
export function AgentIntroBubble({
  onVisibilityChange,
  displayInfo,
}: {
  onVisibilityChange?: (visible: boolean) => void;
  displayInfo?: AgentDisplayInfo | null;
} = {}) {
  const { t, locale } = useI18n();
  const userName = useStore(s => s.userName);
  const storeAgentName = useStore(s => s.agentName);
  const [uiState, setUiState] = useState<OnboardingUiState | null>(null);
  const [provisioningPending, setProvisioningPending] = useState(false);
  const [dismissed, setDismissed] = useState(false);
  // 欢迎页在 server 握手完成前就挂载；等连接就绪再读，否则失败后永远不再拉取，
  // 首启用户就看不到这个气泡。
  const activeConnectionId = useStore(s => s.activeServerConnectionId);

  useEffect(() => {
    if (!activeConnectionId) return;
    let cancelled = false;
    (async () => {
      try {
        const res = await jarvisFetch('/api/preferences/onboarding-ui', { throwOnHttpError: false });
        const data = await res.json().catch(() => ({}));
        // 只有服务端真的读出偏好才判定；请求失败保持 null（不显示），
        // 否则每次启动只要 server 慢一步，升级用户都会再看到一次首启气泡。
        if (!cancelled && res.ok) setUiState(data?.onboardingUi || {});
      } catch {
        /* 保持 null：读不到就不猜「没看过教程」 */
      }
      try {
        const res = await jarvisFetch('/api/preferences/provisioning-status', { throwOnHttpError: false });
        const data = await res.json().catch(() => ({}));
        if (!cancelled && res.ok) setProvisioningPending(data?.status === 'pending');
      } catch {
        /* ignore */
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [activeConnectionId]);

  const visible = !dismissed && !!uiState && uiState.tutorialSeen !== true;

  useEffect(() => {
    onVisibilityChange?.(visible);
  }, [visible, onVisibilityChange]);

  const dismiss = useCallback(() => {
    setDismissed(true);
    void jarvisFetch('/api/preferences/onboarding-ui', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ tutorialSeen: true }),
      throwOnHttpError: false,
    }).catch(() => {});
  }, []);

  if (!visible) return null;

  const agentName = displayInfo?.displayName || storeAgentName || 'Assistant';
  const displayUser = (userName && userName.trim()) || t('common.user');
  const colon = /^(zh|ja|ko)/.test(locale) ? '：' : ': ';

  return (
    <div className={styles.introMessageWrap} role="note" data-agent-intro>
      <button
        type="button"
        className={styles.introClose}
        onClick={dismiss}
        aria-label={t('common.close')}
        title={t('common.close')}
      >
        ×
      </button>

      <div className={styles.introAvatarRow}>
        {displayInfo ? (
          <AgentAvatar info={displayInfo} className={styles.introAvatar} alt={agentName} />
        ) : null}
        <span className={styles.introAgentName}>{agentName}</span>
      </div>

      <div className={styles.introMessageBody}>
        <p className={styles.introGreeting}>{t('welcome.intro.greeting', { userName: displayUser })}</p>
        <p className={styles.introLead}>{t('welcome.intro.lead', { agentName })}</p>

        <ul className={styles.introList}>
          {CATEGORIES.map(c => (
            <li key={c.labelKey} className={styles.introItem}>
              <span className={styles.introEmoji} aria-hidden="true">{c.emoji}</span>
              <span className={styles.introText}>
                <b className={styles.introLabel}>{t(c.labelKey)}</b>
                {colon}
                {t(c.descKey)}
              </span>
            </li>
          ))}
        </ul>

        <p className={styles.introSoul}>{t('welcome.intro.soul')}</p>
        <p className={styles.introOutro}>{t('welcome.intro.outro')}</p>

        {provisioningPending && <p className={styles.introNotice}>{t('welcome.intro.notReady')}</p>}

        {provisioningPending && (
          <div className={styles.introCta}>
            <button type="button" className={styles.introBtnPrimary} onClick={() => openSettingsModal('providers')}>
              {t('welcome.intro.btnModel')}
            </button>
            <button type="button" className={styles.introBtnGhost} onClick={dismiss}>
              {t('welcome.intro.btnLook')}
            </button>
          </div>
        )}
      </div>
    </div>
  );
}

export default AgentIntroBubble;
