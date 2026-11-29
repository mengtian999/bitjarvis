import { describe, expect, it, vi } from 'vitest';
import {
  buildAtomGitReleasePayload,
  deleteExistingAtomGitAsset,
  listAtomGitReleases,
  parseArgs,
  readExistingAtomGitAssetSize,
} from '../../../../../scripts/mirror-release-to-atomgit.mjs';

describe('mirror-release-to-atomgit', () => {
  it('defaults to the BitJarvis AtomGit repository', () => {
    const args = parseArgs([], {});
    expect(args.atomgitOwner).toBe('gcw_KxmcQJPr');
    expect(args.atomgitRepo).toBe('bitjarvis');
  });

  it('marks stable latest and prerelease releases distinctly', () => {
    const stable = buildAtomGitReleasePayload({
      tag_name: 'v0.0.5',
      target_commitish: 'abc',
      name: 'v0.0.5',
      body: 'Stable',
      prerelease: false,
    }, 'v0.0.5');
    expect(stable.release_status).toBe('latest');

    const beta = buildAtomGitReleasePayload({
      tag_name: 'v0.0.6-beta.1',
      target_commitish: 'def',
      name: 'v0.0.6-beta.1',
      body: 'Beta',
      prerelease: true,
    }, 'v0.0.5');
    expect(beta.release_status).toBe('pre');
  });

  it('sends tokens only in headers and never in release API URLs', async () => {
    const fetchImpl = vi.fn(async () => new Response('[]', {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    }));

    await listAtomGitReleases(
      { atomgitOwner: 'owner', atomgitRepo: 'repo' },
      { env: { ATOMGIT_TOKEN: 'test-only-token' }, fetchImpl },
    );

    const [url, init] = fetchImpl.mock.calls[0] as unknown as [URL, RequestInit];
    expect(String(url)).not.toContain('access_token');
    expect(String(url)).toBe('https://api.atomgit.com/api/v5/repos/owner/repo/releases?direction=desc&page=1&per_page=20');
    expect((init.headers as Record<string, string>).Authorization).toBe('Bearer test-only-token');
  });

  it('uses a one-byte range request to read the total asset size', async () => {
    const fetchImpl = vi.fn(async () => new Response(null, {
      status: 206,
      headers: { 'Content-Range': 'bytes 0-0/368', 'Content-Length': '1' },
    }));

    const size = await readExistingAtomGitAssetSize(
      { atomgitOwner: 'owner', atomgitRepo: 'repo' },
      'v0.0.4',
      'latest.yml',
      { env: {}, fetchImpl },
    );

    expect(size).toBe(368);
    const [, init] = fetchImpl.mock.calls[0] as unknown as [URL, RequestInit];
    expect((init.headers as Record<string, string>).Range).toBe('bytes=0-0');
    expect(init.method).toBeUndefined();
  });

  it('deletes mutable channel attachments by id before uploading a new signed pointer', async () => {
    const fetchImpl = vi.fn(async () => new Response(null, { status: 204 }));

    await deleteExistingAtomGitAsset(
      { atomgitOwner: 'owner', atomgitRepo: 'repo' },
      'channels',
      { id: 42, name: 'stable.json' },
      { env: { ATOMGIT_TOKEN: 'test-only-token' }, fetchImpl },
    );

    const [url, init] = fetchImpl.mock.calls[0] as unknown as [URL, RequestInit];
    expect(String(url)).toBe('https://api.atomgit.com/api/v5/repos/owner/repo/releases/channels/attach_files/42');
    expect(init.method).toBe('DELETE');
    expect(String(url)).not.toContain('access_token');
  });
});
