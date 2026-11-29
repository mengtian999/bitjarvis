// @ts-nocheck

import crypto from 'node:crypto';
import { Readable } from 'node:stream';
import { describe, expect, it, vi } from 'vitest';
import {
  channelManifestUrls,
  fetchChannelManifest,
} from '../../../../../shared/artifact-core/ota-core.cjs';

function signedFixture() {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('ed25519');
  const manifest = {
    schema: 1,
    train: 1,
    channel: 'stable',
    releasedAt: '2026-11-25T00:00:00.000Z',
    keyId: 'test-key',
    minShell: '0.0.1',
    contract: { preload: 1, serverProtocol: 1 },
    urgent: false,
    rollout: { percent: 100, salt: 'test' },
    artifacts: {
      renderer: {
        version: '0.0.1',
        sha256: '0'.repeat(64),
        size: 1,
        path: 'renderer-0.0.1.tar.gz',
      },
    },
    mirrors: [],
  };
  const bytes = Buffer.from(JSON.stringify(manifest));
  return {
    bytes,
    signature: crypto.sign(null, bytes, privateKey),
    keyset: [{ keyId: 'test-key', publicKey }],
  };
}

function response(body, statusCode = 200) {
  return {
    statusCode,
    headers: { etag: '"train-1"' },
    bodyStream: Readable.from([body]),
  };
}

describe('AtomGit OTA channel manifests', () => {
  it('orders AtomGit before GitHub by default', () => {
    const urls = channelManifestUrls('stable');
    expect(urls).toHaveLength(2);
    expect(urls[0]).toBe('https://atomgit.com/gcw_KxmcQJPr/bitjarvis/releases/download/channels/stable.json');
    expect(urls[1]).toBe('https://github.com/mengtian999/Bitjarvis/releases/download/channels/stable.json');
  });

  it('accepts a verified AtomGit manifest without calling GitHub', async () => {
    const fixture = signedFixture();
    const fetchOnce = vi.fn(async (url) => {
      if (url.endsWith('.sig')) return response(fixture.signature);
      return response(fixture.bytes);
    });

    const result = await fetchChannelManifest({
      channel: 'stable',
      keyset: fixture.keyset,
      fetchOnce,
    });

    expect(result.sourceKind).toBe('mirror');
    expect(result.manifest.train).toBe(1);
    expect(result.sourceEtagUpdate).toEqual({ mirror: '"train-1"' });
    expect(fetchOnce).toHaveBeenCalledTimes(2);
    expect(fetchOnce.mock.calls.every(([url]) => url.startsWith('https://atomgit.com/'))).toBe(true);
  });

  it('falls back to GitHub after an AtomGit transport failure and still verifies signatures', async () => {
    const fixture = signedFixture();
    const fetchOnce = vi.fn(async (url) => {
      if (url.startsWith('https://atomgit.com/')) {
        return response(Buffer.from('not found'), 404);
      }
      if (url.endsWith('.sig')) return response(fixture.signature);
      return response(fixture.bytes);
    });

    const result = await fetchChannelManifest({
      channel: 'stable',
      keyset: fixture.keyset,
      fetchOnce,
    });

    expect(result.sourceKind).toBe('origin');
    expect(result.originUnreachable).toBe(false);
    expect(result.manifest.channel).toBe('stable');
    expect(fetchOnce.mock.calls.map(([url]) => url)).toEqual([
      'https://atomgit.com/gcw_KxmcQJPr/bitjarvis/releases/download/channels/stable.json',
      'https://github.com/mengtian999/Bitjarvis/releases/download/channels/stable.json',
      'https://github.com/mengtian999/Bitjarvis/releases/download/channels/stable.json.sig',
    ]);
  });
});
