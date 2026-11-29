// @ts-nocheck

import { describe, expect, it, vi } from 'vitest';
import {
  computeMirrors,
  syncAtomGitTrainReleases,
} from '../../../../../scripts/publish-train.mjs';

describe('publish-train AtomGit mirrors', () => {
  it('signs both AtomGit and GitHub artifact mirrors into the manifest', () => {
    expect(computeMirrors({
      repo: 'mengtian999/Bitjarvis',
      channel: 'stable',
      train: 7,
    })).toEqual([
      'https://atomgit.com/gcw_KxmcQJPr/bitjarvis/releases/download/train-stable-7',
      'https://github.com/mengtian999/Bitjarvis/releases/download/train-stable-7',
    ]);
  });

  it('publishes the physical train before moving the AtomGit channel pointer', async () => {
    const mirror = vi.fn(async () => []);
    const log = vi.fn();

    await syncAtomGitTrainReleases({
      trainTag: 'train-stable-7',
      env: {
        ATOMGIT_TOKEN: 'test-only-token',
        ATOMGIT_REPOSITORY: 'gcw_KxmcQJPr/bitjarvis',
      },
      log,
      mirror,
    });

    expect(mirror.mock.calls.map(([args]) => args[1])).toEqual([
      'train-stable-7',
      'channels',
    ]);
  });

  it('does not call the mirror without credentials or during a dry run', async () => {
    const mirror = vi.fn();
    const log = vi.fn();

    await syncAtomGitTrainReleases({ trainTag: 'train-beta-2', env: {}, log, mirror });
    await syncAtomGitTrainReleases({
      trainTag: 'train-beta-2',
      env: { ATOMGIT_TOKEN: 'test-only-token' },
      log,
      dryRun: true,
      mirror,
    });

    expect(mirror).not.toHaveBeenCalled();
    expect(log).toHaveBeenCalledWith(expect.stringContaining('AtomGit mirror is still pending'));
  });
});
