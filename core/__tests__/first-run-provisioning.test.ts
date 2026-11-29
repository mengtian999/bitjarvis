import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  syncGatewayModels: vi.fn(),
  ensureGatewayProviderRegistered: vi.fn(),
}));

vi.mock('../gateway/gateway-sync.ts', () => ({
  GATEWAY_PROVIDER_ID: 'jarvis-gateway',
  syncGatewayModels: mocks.syncGatewayModels,
  ensureGatewayProviderRegistered: mocks.ensureGatewayProviderRegistered,
}));

vi.mock('../gateway/gateway-client.ts', () => ({
  GatewayClient: class {
    chatBaseUrl = 'https://gateway.invalid';
  },
}));

const PROVIDER = 'jarvis-gateway';
const SYNC_OK = {
  ok: true as const,
  models: ['auto', 'auto-plus'],
  defaultModelId: 'auto-plus',
  deviceId: 'device-1',
  imageModels: [],
  videoModels: [],
};

let jarvisHome = '';

function createEngine(overrides: Record<string, any> = {}) {
  const calls: string[] = [];
  const prefs: Record<string, any> = {};
  const agent = {
    config: {} as Record<string, any>,
    updateConfig: vi.fn((patch: Record<string, any>) => {
      calls.push('agent.updateConfig');
      Object.assign(agent.config, patch);
    }),
  };
  const engine = {
    jarvisHome,
    appVersion: '0.0.0-test',
    calls,
    agent,
    preferences: {
      getPreferences: () => prefs,
      savePreferences: (next: Record<string, any>) => {
        for (const key of Object.keys(prefs)) delete prefs[key];
        Object.assign(prefs, next);
      },
    },
    getAgent: vi.fn(() => agent),
    onProviderChanged: vi.fn(async () => {
      calls.push('onProviderChanged');
    }),
    setDefaultModel: vi.fn(async () => {
      calls.push('setDefaultModel');
    }),
    setSharedModels: vi.fn(),
    markSetupComplete: vi.fn(),
    ...overrides,
  };
  return { engine, agent, prefs, calls };
}

async function loadModule() {
  return import('../first-run-provisioning.ts');
}

beforeEach(() => {
  vi.resetModules();
  mocks.syncGatewayModels.mockReset();
  mocks.ensureGatewayProviderRegistered.mockReset();
  jarvisHome = fs.mkdtempSync(path.join(os.tmpdir(), 'jarvis-provisioning-'));
});

afterEach(() => {
  fs.rmSync(jarvisHome, { recursive: true, force: true });
});

describe('ensureDefaultModelProvisioning', () => {
  it('ready：经 engine.setDefaultModel 写默认模型，不再只写 agent config', async () => {
    mocks.syncGatewayModels.mockResolvedValue(SYNC_OK);
    const { engine, agent, prefs, calls } = createEngine();
    const { ensureDefaultModelProvisioning } = await loadModule();

    const status = await ensureDefaultModelProvisioning(engine);

    expect(status.status).toBe('ready');
    expect(engine.onProviderChanged).toHaveBeenCalledTimes(1);
    expect(engine.setDefaultModel).toHaveBeenCalledWith('auto-plus', PROVIDER, { agentId: 'jarvis' });
    expect(calls.indexOf('onProviderChanged')).toBeLessThan(calls.indexOf('setDefaultModel'));
    // [T-gateway-utility-tiers] utility 角色指向网关隐藏档，不随 defaultModelId（auto）
    expect(engine.setSharedModels).toHaveBeenCalledWith({
      utility: { id: 'utility_small', provider: PROVIDER },
      utility_large: { id: 'utility_large', provider: PROVIDER },
    });
    expect(agent.updateConfig).toHaveBeenCalledWith({ api: { provider: PROVIDER } });
    expect(agent.updateConfig).not.toHaveBeenCalledWith(
      expect.objectContaining({ models: expect.anything() }),
    );
    expect(engine.markSetupComplete).toHaveBeenCalledTimes(1);
    expect(prefs.pendingProviderSetup).toBe(false);
  });

  it('pending：setDefaultModel 失败时不写 setupComplete，允许重试', async () => {
    mocks.syncGatewayModels.mockResolvedValue(SYNC_OK);
    const { engine, agent } = createEngine();
    engine.setDefaultModel.mockRejectedValue(new Error('model not found'));
    const { ensureDefaultModelProvisioning } = await loadModule();

    const status = await ensureDefaultModelProvisioning(engine);

    expect(status.status).toBe('pending');
    expect(status.error).toBe('model not found');
    expect(agent.updateConfig).not.toHaveBeenCalledWith(
      expect.objectContaining({ models: expect.anything() }),
    );
    expect(engine.markSetupComplete).not.toHaveBeenCalled();
  });

  it('skipped：已完成初始化的老用户不触发网关同步', async () => {
    const prefs = { setupComplete: true };
    const { engine } = createEngine({
      preferences: {
        getPreferences: () => prefs,
        savePreferences: vi.fn(),
      },
    });
    const { ensureDefaultModelProvisioning } = await loadModule();

    const status = await ensureDefaultModelProvisioning(engine);

    expect(status.status).toBe('skipped');
    expect(mocks.syncGatewayModels).not.toHaveBeenCalled();
    expect(engine.setDefaultModel).not.toHaveBeenCalled();
  });

  it('pending：网关同步失败时不写默认模型', async () => {
    mocks.syncGatewayModels.mockResolvedValue({ ok: false as const, error: 'offline' });
    const { engine } = createEngine();
    const { ensureDefaultModelProvisioning } = await loadModule();

    const status = await ensureDefaultModelProvisioning(engine);

    expect(status.status).toBe('pending');
    expect(status.error).toBe('offline');
    expect(engine.setDefaultModel).not.toHaveBeenCalled();
    expect(engine.markSetupComplete).not.toHaveBeenCalled();
  });
});
