import { useCallback, useEffect, useState } from 'react';
import { jarvisFetch } from '../hooks/use-jarvis-fetch';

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

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const res = await jarvisFetch('/api/preferences/onboarding-ui', { throwOnHttpError: false });
        const data = await res.json().catch(() => ({}));
        if (!cancelled && res.ok) setUiState(data?.onboardingUi || {});
        else if (!cancelled) setUiState({});
      } catch {
        if (!cancelled) setUiState({});
      }
    })();
    return () => { cancelled = true; };
  }, []);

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
    <div style={{ opacity: 0.65, fontSize: '0.78rem', display: 'flex', gap: 8, alignItems: 'center', justifyContent: 'center', maxWidth: 520, margin: '0 auto' }}>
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
