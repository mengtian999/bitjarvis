import { useCallback, useEffect, useState } from 'react';
import { jarvisFetch } from '../hooks/use-jarvis-fetch';
import { openSettingsModal } from '../stores/settings-modal-actions';

declare function t(key: string): string;

interface OnboardingUiState {
  tutorialSeen?: boolean;
  privacyNoticeSeen?: boolean;
  modelSetupGuideDismissed?: boolean;
}

export function OnboardingGuide() {
  const [uiState, setUiState] = useState<OnboardingUiState | null>(null);
  const [provisioningPending, setProvisioningPending] = useState(false);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const res = await jarvisFetch('/api/preferences/onboarding-ui', { throwOnHttpError: false });
        const data = await res.json().catch(() => ({}));
        if (!cancelled && res.ok) setUiState(data?.onboardingUi || {});
      } catch {}
      try {
        const res = await jarvisFetch('/api/preferences/provisioning-status', { throwOnHttpError: false });
        const data = await res.json().catch(() => ({}));
        if (!cancelled && res.ok) setProvisioningPending(data?.status === 'pending');
      } catch {}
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

  const showModelGuide = provisioningPending && uiState.modelSetupGuideDismissed !== true;
  const showTutorial = uiState.tutorialSeen !== true;
  const showPrivacy = uiState.privacyNoticeSeen !== true;
  if (!showModelGuide && !showTutorial && !showPrivacy) return null;

  return (
    <div style={{ maxWidth: 520, margin: '16px auto 0', textAlign: 'left', fontSize: '0.85rem' }}>
      {showModelGuide && (
        <div style={{
          border: '1px solid var(--border-color, #3a3d42)', borderRadius: 10,
          padding: '12px 16px', marginBottom: 12, background: 'var(--card-bg, #26282c)',
        }}>
          <strong>{t('welcome.guide.modelSetupTitle')}</strong>
          <div style={{ opacity: 0.85, margin: '6px 0 10px', lineHeight: 1.5 }}>
            {t('welcome.guide.modelSetupBody')}
          </div>
          <div style={{ display: 'flex', gap: 10 }}>
            <button
              className="ob-btn ob-btn-primary"
              onClick={() => openSettingsModal('providers')}
            >{t('welcome.guide.modelSetupAction')}</button>
            <button
              className="ob-btn ob-btn-secondary"
              onClick={() => patchState({ modelSetupGuideDismissed: true })}
            >{t('welcome.guide.modelSetupDismiss')}</button>
          </div>
        </div>
      )}

      {showTutorial && (
        <div style={{
          border: '1px solid var(--border-color, #3a3d42)', borderRadius: 10,
          padding: '12px 16px', marginBottom: 12, background: 'var(--card-bg, #26282c)',
        }}>
          <strong>{t('welcome.guide.title')}</strong>
          <ul style={{ margin: '8px 0 10px', paddingLeft: 18, opacity: 0.85, lineHeight: 1.7 }}>
            <li>{t('welcome.guide.itemChat')}</li>
            <li>{t('welcome.guide.itemModels')}</li>
            <li>{t('welcome.guide.itemWorkspace')}</li>
          </ul>
          <div style={{ display: 'flex', gap: 10 }}>
            <button
              className="ob-btn ob-btn-primary"
              onClick={() => patchState({ tutorialSeen: true })}
            >{t('welcome.guide.start')}</button>
            <button
              className="ob-btn ob-btn-secondary"
              onClick={() => patchState({ tutorialSeen: true })}
            >{t('welcome.guide.dismiss')}</button>
          </div>
        </div>
      )}

      {showPrivacy && (
        <div style={{ opacity: 0.65, fontSize: '0.78rem', display: 'flex', gap: 8, alignItems: 'center', justifyContent: 'center' }}>
          <span>{t('welcome.guide.privacyNotice')}</span>
          <button
            className="ob-btn ob-btn-secondary"
            style={{ padding: '2px 10px', fontSize: '0.75rem' }}
            onClick={() => patchState({ privacyNoticeSeen: true })}
          >{t('welcome.guide.privacyOk')}</button>
        </div>
      )}
    </div>
  );
}

export default OnboardingGuide;
