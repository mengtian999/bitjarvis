import { useCallback, useEffect, useState } from 'react';
import { jarvisFetch } from '../hooks/use-jarvis-fetch';
import { useStore } from '../stores';

declare function t(key: string): string;

interface OnboardingUiState {
  privacyNoticeSeen?: boolean;
}

/**
 * OnboardingGuide — 欢迎页剩余的轻量提示（仅隐私声明）。
 * 说明：原「快速上手」与「配置模型」两块已由 AgentIntroBubble（Agent 预置欢迎气泡）取代。
 */
export function OnboardingGuide() {
  const [uiState, setUiState] = useState<OnboardingUiState | null>(null);
  // 欢迎页在服务器握手完成前就会挂载（窗口先行路径），此时请求会抛
  // "server connection not ready"。必须等连接出现再读偏好，否则“没读到”
  // 会被当成“没看过”，每次启动都再弹一次隐私提示。
  const activeConnectionId = useStore(s => s.activeServerConnectionId);

  useEffect(() => {
    if (!activeConnectionId) return;
    let cancelled = false;
    (async () => {
      try {
        const res = await jarvisFetch('/api/preferences/onboarding-ui', { throwOnHttpError: false });
        const data = await res.json().catch(() => ({}));
        // 只有服务端真的读出偏好才判定；请求失败保持 null（不显示），
        // 不猜“没看过”，否则 server 慢一步就会重复弹出首启提示。
        if (!cancelled && res.ok) setUiState(data?.onboardingUi || {});
      } catch {
        /* 保持 null：读不到就不猜“没看过” */
      }
    })();
    return () => { cancelled = true; };
  }, [activeConnectionId]);

  const patchState = useCallback((patch: Partial<OnboardingUiState>) => {
    setUiState(prev => ({ ...(prev || {}), ...patch }));
    void jarvisFetch('/api/preferences/onboarding-ui', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(patch),
      throwOnHttpError: false,
    }).catch(() => {});
  }, []);

  if (!uiState) return null;
  if (uiState.privacyNoticeSeen === true) return null;

  return (
    <div style={{ opacity: 0.65, fontSize: '0.78rem', display: 'flex', gap: 8, alignItems: 'center', justifyContent: 'flex-start' }}>
      <span>{t('welcome.guide.privacyNotice')}</span>
      <button
        className="ob-btn ob-btn-secondary"
        style={{ padding: '2px 10px', fontSize: '0.75rem' }}
        onClick={() => patchState({ privacyNoticeSeen: true })}
      >{t('welcome.guide.privacyOk')}</button>
    </div>
  );
}

export default OnboardingGuide;
