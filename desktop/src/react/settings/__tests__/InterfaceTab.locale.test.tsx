// @vitest-environment jsdom
import React from 'react';
import { cleanup, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.hoisted(() => {
  if (typeof window !== 'undefined') {
    (window as any).i18n = { locale: 'zh', defaultName: '贾维斯', load: async () => {} };
  }
});

const selectCalls: any[] = [];
const storeState: any = {
  settingsConfig: {},
  platformName: 'linux',
  showToast: vi.fn(),
  agentName: '贾维斯',
};

vi.mock('../store', () => {
  const useSettingsStore: any = (selector?: any) => (selector ? selector(storeState) : storeState);
  useSettingsStore.getState = () => storeState;
  useSettingsStore.setState = () => {};
  return { useSettingsStore };
});
vi.mock('../api', () => ({ jarvisFetch: vi.fn(() => new Promise(() => {})) }));
vi.mock('../helpers', () => ({
  t: (key: string) => key,
  VALID_THEMES: [],
  autoSaveConfig: vi.fn(async () => true),
}));
vi.mock('@/ui', () => ({
  SelectWidget: (props: any) => {
    selectCalls.push(props);
    return null;
  },
  Toggle: () => null,
}));
vi.mock('../components/SettingsPrimitives', () => ({
  SettingsGrid: ({ children }: any) => <>{children}</>,
}));
vi.mock('../components/SettingsSection', () => {
  const SettingsSection: any = ({ children }: any) => <>{children}</>;
  SettingsSection.Card = ({ children }: any) => <>{children}</>;
  return { SettingsSection };
});
vi.mock('../components/SettingsRow', () => ({
  SettingsRow: ({ control }: any) => <>{control}</>,
}));
vi.mock('../components/NumberInput', () => ({ NumberInput: () => null }));
vi.mock('../components/StepSlider', () => ({ StepSlider: () => null }));
vi.mock('../../chat/layout', () => ({
  applyChatLayout: vi.fn(),
  mergeChatLayout: vi.fn(),
  normalizeChatLayout: () => ({ bodyFontSizeOffset: 0, contentWidth: 800 }),
}));
vi.mock('../../editor/typography', () => ({
  applyEditorTypography: vi.fn(),
  mergeEditorTypography: vi.fn(),
  normalizeEditorTypography: () => ({
    markdown: { fontPreset: 'follow', bodyFontSize: 16, contentWidth: 800, lineHeight: 1.6, contentPadding: 0 },
  }),
}));
vi.mock('../../../shared/appearance-preferences', () => ({
  isPaperTextureBlockedTheme: () => false,
  isPaperTextureEnabled: () => false,
}));
vi.mock('../../services/appearance-sync', () => ({ persistAppearancePreferences: vi.fn() }));
vi.mock('../../utils/font-presets', () => ({
  FOLLOW_READING_FONT_ID: 'follow',
  READING_FONT_PRESETS: [],
  fontPresetIdFromSerif: () => 'follow',
  normalizeFontSelectionId: (value: string) => value,
  serifFromFontPreset: () => false,
}));
vi.mock('../resource-state', () => ({ readConfigBoolean: () => true }));
vi.mock('../../../../../shared/sidebar-ui-state.ts', () => ({
  normalizeSidebarUiPrefs: () => ({ sessionList: { rowMode: 'two-line' } }),
}));
vi.mock('../Settings.module.css', () => ({ default: {} }));
vi.mock('../../../shared/theme-registry', () => ({
  default: {
    THEMES: {},
    AUTO_OPTION: { id: 'auto', i18nName: 'theme.auto', i18nMode: 'theme.autoMode' },
    migrateSavedTheme: () => null,
    STORAGE_KEY: 'jarvis-theme',
  },
}));

import '../../../lib/locale-map.js';
import { InterfaceTab } from '../tabs/InterfaceTab';

const LOCALE_COUNT = (window as any).JarvisLocaleMap.LOCALE_DEFINITIONS.length as number;

function languageSelectProps() {
  const props = selectCalls.find((item) => Array.isArray(item.options) && item.options.length === LOCALE_COUNT);
  expect(props, '应渲染 60 项语言选择器').toBeTruthy();
  return props;
}

beforeEach(() => {
  selectCalls.length = 0;
  storeState.settingsConfig = {};
  (window as any).platform = {};
});

afterEach(() => {
  cleanup();
});

describe('InterfaceTab 语言选择器 locale 回退', () => {
  it('未保存 locale 时回退到当前界面语言 zh，并置顶当前语言', () => {
    render(<InterfaceTab />);
    const props = languageSelectProps();
    expect(props.value).toBe('zh');
    expect(props.options[0].value).toBe('zh');
  });

  it('已保存 locale=en 时尊重用户显式选择', () => {
    storeState.settingsConfig = { locale: 'en' };
    render(<InterfaceTab />);
    const props = languageSelectProps();
    expect(props.value).toBe('en');
    expect(props.options[0].value).toBe('en');
  });

  it('保存的 zh-CN 变体归并为 zh 语言包 key', () => {
    storeState.settingsConfig = { locale: 'zh-CN' };
    render(<InterfaceTab />);
    expect(languageSelectProps().value).toBe('zh');
  });
});
