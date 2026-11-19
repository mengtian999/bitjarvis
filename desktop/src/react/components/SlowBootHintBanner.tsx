import { useEffect, useState } from 'react';

declare function t(key: string): string;

interface SlowBootHint {
  spawnToReadyMs: number;
  installDir: string;
  jarvisHome: string;
  command: string;
}

export function SlowBootHintBanner() {
  const [hint, setHint] = useState<SlowBootHint | null>(null);
  const [copied, setCopied] = useState(false);
  const [hidden, setHidden] = useState(false);

  useEffect(() => {
    const off = window.jarvis?.onSlowBootHint?.((payload) => {
      setHint(payload);
      setHidden(false);
      setCopied(false);
    });
    return () => {
      if (typeof off === 'function') off();
    };
  }, []);

  if (!hint || hidden) return null;

  const onCopy = async () => {
    try {
      await window.jarvis?.copyText?.(hint.command);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {}
  };

  const onDismiss = async () => {
    setHidden(true);
    try {
      await window.jarvis?.dismissSlowBootHint?.();
    } catch {}
  };

  return (
    <div style={{
      position: 'fixed', top: 48, left: '50%', transform: 'translateX(-50%)',
      zIndex: 1000, maxWidth: 620, width: 'calc(100% - 48px)',
      background: 'var(--card-bg, #26282c)', color: 'var(--text-primary, #eee)',
      border: '1px solid var(--border-color, #3a3d42)', borderRadius: 10,
      padding: '14px 18px', boxShadow: '0 8px 28px rgba(0,0,0,0.35)', fontSize: '0.85rem',
    }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6 }}>
        <strong>{t('diagnostics.slowBootHintTitle')}</strong>
        <button
          onClick={() => setHidden(true)}
          style={{ background: 'none', border: 'none', color: 'inherit', cursor: 'pointer', opacity: 0.6, fontSize: '1rem' }}
          aria-label={t('diagnostics.slowBootClose')}
        >×</button>
      </div>
      <div style={{ opacity: 0.85, lineHeight: 1.5, marginBottom: 10 }}>{t('diagnostics.slowBootHintBody')}</div>
      <code style={{
        display: 'block', padding: '8px 10px', borderRadius: 6, marginBottom: 10,
        background: 'var(--code-bg, #1a1c1f)', fontSize: '0.78rem', wordBreak: 'break-all', userSelect: 'text',
      }}>{hint.command}</code>
      <div style={{ display: 'flex', gap: 10 }}>
        <button
          onClick={onCopy}
          style={{
            background: 'var(--accent, #4f7cff)', color: '#fff', border: 'none', borderRadius: 6,
            padding: '6px 14px', cursor: 'pointer', fontSize: '0.82rem',
          }}
        >{copied ? t('diagnostics.slowBootCopied') : t('diagnostics.slowBootCopy')}</button>
        <button
          onClick={onDismiss}
          style={{
            background: 'none', border: '1px solid var(--border-color, #3a3d42)', color: 'inherit',
            borderRadius: 6, padding: '6px 14px', cursor: 'pointer', fontSize: '0.82rem',
          }}
        >{t('diagnostics.slowBootDismiss')}</button>
      </div>
    </div>
  );
}

export default SlowBootHintBanner;
