/**
 * MDW（模型下拉组件）的 React 版本
 * 从 /api/models 读取唯一信源，按 provider 分组、支持搜索和自定义输入
 */
import React, { useState, useRef, useEffect, useMemo } from 'react';
import { ProviderIcon } from '@/ui';
import { jarvisFetch } from '../api';
import { useStore } from '../../stores';
import { localizedModelName } from '../../utils/localized-model-name';
import styles from '../Settings.module.css';

interface ModelInfo {
  id: string;
  name: string;
  nameEn?: string;
  provider: string;
  contextWindow?: number | null;
  input?: string[];
  /** 网关隐藏档投影：不进下拉，但已选值名称解析要用全量列表。 */
  hidden?: boolean;
}

interface ModelRef {
  id: string;
  provider: string;
}

interface ModelWidgetProps {
  /** @deprecated 不再使用，保留兼容签名 */
  providers?: Record<string, { models?: string[]; base_url?: string }>;
  value?: ModelRef | null;
  onSelect: (ref: ModelRef) => void;
  placeholder?: string;
  lookupModelMeta?: (id: string) => any;
  formatContext?: (n: number) => string;
  filterModel?: (model: ModelInfo) => boolean;
}

export function ModelWidget({
  value, onSelect,
  placeholder, formatContext, filterModel,
}: ModelWidgetProps) {
  const t = window.t || ((k: string) => k);
  const locale = useStore(s => s.locale);
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState('');
  const [customInput, setCustomInput] = useState('');
  const [models, setModels] = useState<ModelInfo[]>([]);
  const ref = useRef<HTMLDivElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);

  // 从唯一信源获取模型列表
  const refreshModels = React.useCallback(() => {
    jarvisFetch('/api/models').then(r => r.json()).then(data => {
      setModels(data.models || []);
    }).catch(() => {});
  }, []);

  // mount 时首次拉取
  useEffect(() => { refreshModels(); }, [refreshModels]);

  useEffect(() => {
    if (!open) return;
    const handler = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('click', handler);
    return () => document.removeEventListener('click', handler);
  }, [open]);

  useEffect(() => {
    if (open) {
      setSearch('');
      requestAnimationFrame(() => searchRef.current?.focus());
    }
  }, [open]);

  const query = search.toLowerCase();
  // 隐藏模型（网关隐藏档）：下拉不列出，但已选值的名称解析仍用全量列表，
  // 否则设置页会显示原始 provider/id 而不是友好名。
  const selectableModels = useMemo(
    () => models.filter(m => m.hidden !== true),
    [models],
  );
  const visibleModels = useMemo(
    () => (filterModel ? selectableModels.filter(filterModel) : selectableModels),
    [selectableModels, filterModel],
  );
  const valueKey = value?.id && value?.provider ? `${value.provider}/${value.id}` : '';
  const selectedModel = valueKey
    ? models.find(m => m.id === value?.id && m.provider === value?.provider)
    : null;
  const displayValue = (selectedModel ? localizedModelName(selectedModel, locale) : '')
    || (value?.id ? (value.provider ? `${value.provider}/${value.id}` : value.id) : '');

  // 按 provider 分组
  const grouped = useMemo(() => {
    const groups: Record<string, ModelInfo[]> = {};
    for (const m of visibleModels) {
      if (query && !m.id.toLowerCase().includes(query) && !localizedModelName(m, locale).toLowerCase().includes(query) && !m.name.toLowerCase().includes(query)) continue;
      const g = m.provider || '';
      if (!groups[g]) groups[g] = [];
      groups[g].push(m);
    }
    return groups;
  }, [visibleModels, query, locale]);

  const handleCustomSubmit = () => {
    const val = customInput.trim();
    if (!val) return;
    const slashIdx = val.indexOf('/');
    if (slashIdx <= 0 || slashIdx >= val.length - 1) return;
    const provider = val.slice(0, slashIdx).trim();
    const id = val.slice(slashIdx + 1).trim();
    if (!provider || !id) return;
    onSelect({ id, provider });
    setCustomInput('');
    setOpen(false);
  };

  return (
    <div className={styles['mdw']} ref={ref}>
      <button
        className={styles['mdw-trigger']}
        type="button"
        data-open={open}
        onClick={(e) => { e.stopPropagation(); if (!open) refreshModels(); setOpen(!open); }}
      >
        {value?.provider && (
          <ProviderIcon provider={value.provider} className={styles['mdw-provider-icon']} />
        )}
        <span className={styles['mdw-value']}>{displayValue || `— ${placeholder || t('settings.api.selectModel')} —`}</span>
        <span className={styles['mdw-arrow']}>▾</span>
      </button>
      <div className={`${styles['mdw-popup']}${open ? ' ' + styles['open'] : ''}`}>
        <input
          ref={searchRef}
          className={styles['mdw-search']}
          type="text"
          placeholder={t('settings.api.searchModel')}
          spellCheck={false}
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          onClick={(e) => e.stopPropagation()}
        />
        <div className={styles['mdw-options']}>
          {Object.entries(grouped).map(([provider, items]) => (
            <div key={provider || '__none'}>
              {provider && <div className={styles['mdw-group-header']}>{provider}</div>}
              {items.map(m => (
                <button
                  key={`${m.provider}/${m.id}`}
                  className={`${styles['mdw-option']}${`${m.provider}/${m.id}` === valueKey ? ' ' + styles['selected'] : ''}`}
                  type="button"
                  onClick={() => { onSelect({ id: m.id, provider: m.provider }); setOpen(false); }}
                >
                  <span className={styles['mdw-option-name']}>{localizedModelName(m, locale)}</span>
                  {m.contextWindow && formatContext && (
                    <span className={styles['mdw-option-ctx']}>{formatContext(m.contextWindow)}</span>
                  )}
                </button>
              ))}
            </div>
          ))}
          <div className={styles['mdw-custom-row']}>
            <input
              type="text"
              className={styles['mdw-custom-input']}
              placeholder={t('settings.api.customInput')}
              spellCheck={false}
              value={customInput}
              onChange={(e) => setCustomInput(e.target.value)}
              onClick={(e) => e.stopPropagation()}
              onKeyDown={(e) => {
                if (e.key === 'Enter') handleCustomSubmit();
                e.stopPropagation();
              }}
            />
            <button
              type="button"
              className={styles['mdw-custom-confirm']}
              onClick={(e) => { e.stopPropagation(); handleCustomSubmit(); }}
            >
              ↵
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
