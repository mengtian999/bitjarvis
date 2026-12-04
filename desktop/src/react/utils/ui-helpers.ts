/**
 * ui-helpers.ts — 连接状态 / 错误提示 / 模型加载
 *
 * 纯 store 操作，无 DOM 依赖。
 */

import { useStore } from '../stores';
import { jarvisFetch } from '../hooks/use-jarvis-fetch';
import { errorBus } from '../../../../shared/error-bus.ts';
import { AppError } from '../../../../shared/errors.ts';
import type { Model } from '../types';

// ── 连接状态 ──

export function setStatus(key: string, connected: boolean, vars: Record<string, string | number> = {}): void {
  useStore.setState({ connected, statusKey: key, statusVars: vars });
}

// ── 错误显示 ──

export function showError(message: string): void {
  errorBus.report(new AppError('UNKNOWN', { message }));
}

/**
 * 隐藏模型（网关隐藏档投影）：执行链可用，但不出现在任何选择型 UI。
 * 对话模型选择器、自动化、频道等从 store.models 读列表的地方一律过滤；
 * 设置页下拉用 ModelWidget 内部过滤（那里还要解析已选值的显示名）。
 */
export function filterSelectableModels<T>(models: (T & { hidden?: boolean })[] | undefined | null): T[] {
  return ((models || []) as (T & { hidden?: boolean })[]).filter((m) => m.hidden !== true);
}

// ── 模型加载 ──

export async function loadModels(): Promise<void> {
  try {
    const res = await jarvisFetch('/api/models');
    const data = await res.json();
    const { pendingNewSession } = useStore.getState();
    const activeModel = data.activeModel;
    let models: Model[] = filterSelectableModels<Model>(data.models || []);

    // 非 pending 状态：用 session 实际绑定的 model 重写 isCurrent 标记
    // pending 状态：保持 API 返回的 isCurrent（跟 agent Chat model 走）
    if (!pendingNewSession && activeModel) {
      models = models.map((m: any) => ({
        ...m,
        isCurrent: m.id === activeModel.id && m.provider === activeModel.provider,
      }));
    }
    // 服务端在 gateway 后台同步/重绑 defaultModel 的瞬态窗口里，currentModel 可能
    // 临时为 null，整个 models 一个 isCurrent 都没有，选择器就退化成「请选择模型」。
    // 顶层 current 是同一份事实的投影，用它兜底标位，避免这种瞬态把默认模型显示成未选中。
    if (!models.some((m: any) => m.isCurrent) && data.current) {
      models = models.map((m: any) => ({
        ...m,
        isCurrent: m.id === data.current,
      }));
    }

    const currentModelObj = models.find((m: any) => m.isCurrent);
    useStore.setState({
      models,
      currentModel: currentModelObj ? { id: currentModelObj.id, provider: currentModelObj.provider } : null,
    });
  } catch { /* silent */ }
}

