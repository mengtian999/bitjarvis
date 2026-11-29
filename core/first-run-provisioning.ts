import fs from "node:fs";
import path from "node:path";
import { GATEWAY_PROVIDER_ID } from "./gateway/gateway-sync.ts";

export type ProvisioningState = "idle" | "running" | "ready" | "pending" | "skipped";

export interface ProvisioningStatus {
  status: ProvisioningState;
  error?: string;
}

const PROVISIONING_TIMEOUT_MS = 15_000;

let currentStatus: ProvisioningStatus = { status: "idle" };
let inflight: Promise<ProvisioningStatus> | null = null;

function readPrefs(engine: any): Record<string, any> {
  try {
    return engine.preferences?.getPreferences?.() || {};
  } catch {
    return {};
  }
}

function writePrefs(engine: any, patch: Record<string, any>): void {
  const prefs = readPrefs(engine);
  engine.preferences?.savePreferences?.({ ...prefs, ...patch });
}

function hasLegacyProviderConfig(engine: any): boolean {
  try {
    const modelsPath = path.join(engine.jarvisHome, "added-models.yaml");
    if (!fs.existsSync(modelsPath)) return false;
    const content = fs.readFileSync(modelsPath, "utf-8");
    return /api_key:\s*["']?[^"'\s]+/.test(content);
  } catch {
    return false;
  }
}

function defaultAgentHasProvider(engine: any): boolean {
  try {
    const agent = engine.getAgent?.("jarvis");
    const provider = agent?.config?.api?.provider;
    return typeof provider === "string" && provider.trim().length > 0;
  } catch {
    return false;
  }
}

function isLegacyUser(engine: any): boolean {
  if (readPrefs(engine).setupComplete === true) return true;
  return hasLegacyProviderConfig(engine) || defaultAgentHasProvider(engine);
}

export function getProvisioningStatus(engine: any): ProvisioningStatus {
  if (currentStatus.status === "ready" || currentStatus.status === "running") return currentStatus;
  if (currentStatus.status === "pending") {
    if (readPrefs(engine).setupComplete === true) return { status: "ready" };
    return currentStatus;
  }
  if (isLegacyUser(engine)) return { status: "skipped" };
  return currentStatus;
}

export function migrateSeededLocaleOnce(engine: any): void {
  const prefs = readPrefs(engine);
  if (prefs.localeMigratedFromSeed === true) return;
  const systemLocale = (process.env.JARVIS_SYSTEM_LOCALE || "").trim();
  try {
    if (systemLocale && !/^en([-_]|$)/i.test(systemLocale)) {
      const agent = engine.getAgent?.("jarvis");
      const current = agent?.config?.locale;
      if (typeof current === "string" && /^en([-_]|$)/i.test(current.trim())) {
        agent?.updateConfig?.({ locale: systemLocale });
      }
    }
  } catch {}
  try {
    writePrefs(engine, { localeMigratedFromSeed: true });
  } catch {}
}

function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error(`provisioning timed out after ${ms}ms`)), ms);
    promise.then(
      (value) => { clearTimeout(timer); resolve(value); },
      (err) => { clearTimeout(timer); reject(err); },
    );
  });
}

function markPending(engine: any, message: string): ProvisioningStatus {
  currentStatus = { status: "pending", error: message };
  try {
    writePrefs(engine, {
      pendingProviderSetup: true,
      provisioning: { lastError: message, at: new Date().toISOString() },
    });
  } catch {}
  return currentStatus;
}

async function runProvisioning(engine: any): Promise<ProvisioningStatus> {
  if (isLegacyUser(engine)) return { status: "skipped" };

  currentStatus = { status: "running" };
  try {
    const { GatewayClient } = await import("./gateway/gateway-client.ts");
    const { syncGatewayModels, ensureGatewayProviderRegistered } = await import("./gateway/gateway-sync.ts");

    const result = await withTimeout((async () => {
      const client = new GatewayClient({ jarvisHome: engine.jarvisHome, appVersion: engine.appVersion });
      ensureGatewayProviderRegistered({ providerRegistry: engine.providerRegistry, baseUrl: client.chatBaseUrl });
      return syncGatewayModels({ client, providerRegistry: engine.providerRegistry });
    })(), PROVISIONING_TIMEOUT_MS);

    if (result.ok === false) {
      return markPending(engine, result.error);
    }

    const providerId = GATEWAY_PROVIDER_ID;
    const defaultModelId = result.defaultModelId || "auto";
    const agent = engine.getAgent?.("jarvis");
    await engine.onProviderChanged?.();
    await engine.setDefaultModel(defaultModelId, providerId, { agentId: "jarvis" });
    // [T-gateway-utility-tiers] utility/utility_large 指向网关隐藏档（utility_small /
    // utility_large），不能用 defaultModelId（auto）：那是用户聊天档，高频后台任务
    // （标题/摘要/记忆编译）烧主档配额正是本方案要解决的问题。与 engine.ts 启动迁移
    // gateway-default-tool-and-vision-models 的默认值保持一致；provisioning 在迁移
    // 之后异步跑，若这里仍写 auto 会把迁移结果覆盖回去（2026-11-22 实测踩过）。
    // 档名与服务端隐藏档约定（hidden-tiers.ts）一致；不可用时调用方自带降级链。
    engine.setSharedModels?.({
      utility: { id: "utility_small", provider: providerId },
      utility_large: { id: "utility_large", provider: providerId },
    });
    agent?.updateConfig?.({ api: { provider: providerId } });
    if (typeof engine.markSetupComplete === "function") engine.markSetupComplete();
    else engine.preferences?.markSetupComplete?.();
    try {
      writePrefs(engine, { pendingProviderSetup: false });
    } catch {}
    currentStatus = { status: "ready" };
    return currentStatus;
  } catch (err) {
    return markPending(engine, err instanceof Error ? err.message : String(err));
  }
}

export function ensureDefaultModelProvisioning(engine: any, opts?: { force?: boolean }): Promise<ProvisioningStatus> {
  if (process.env.JARVIS_ONBOARDING_LEGACY === "1") {
    return Promise.resolve({ status: "skipped" });
  }
  if (inflight) return inflight;
  inflight = runProvisioning(engine).finally(() => {
    inflight = null;
  });
  return inflight;
}
