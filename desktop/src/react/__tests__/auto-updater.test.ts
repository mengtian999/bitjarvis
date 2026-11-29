import { describe, expect, it } from 'vitest';
import {
  createAtomGitFeedConfig,
  selectAtomGitRelease,
} from '../../shared/update-feed.cjs';

function release(tag: string, {
  prerelease = false,
  assets = ['latest.yml', `BitJarvis-${tag}.exe`],
}: { prerelease?: boolean; assets?: string[] } = {}) {
  return {
    tag_name: tag,
    prerelease,
    release_status: prerelease ? 'pre' : 'latest',
    assets: assets.map(name => ({ name, type: 'attach' })),
  };
}

describe('AtomGit update feed', () => {
  it('builds versioned generic feed and digest base URLs', () => {
    const config = createAtomGitFeedConfig('v0.0.5');

    expect(config.source.provider).toBe('atomgit');
    expect(config.feedURL).toEqual({
      provider: 'generic',
      url: 'https://atomgit.com/gcw_KxmcQJPr/bitjarvis/releases/download/v0.0.5/',
    });
    expect(config.digestBaseUrl).toBe(
      'https://atomgit.com/gcw_KxmcQJPr/bitjarvis/releases/download',
    );
    expect(config.allowGithubFallback).toBe(true);
  });

  it('selects the highest stable release with complete platform assets', () => {
    const selected = selectAtomGitRelease([
      release('v0.0.9'),
      release('v0.0.11', { assets: ['latest.yml'] }),
      release('v0.0.10'),
      release('v0.0.12-beta.1', { prerelease: true }),
    ], { platform: 'win32' });

    expect(selected?.tag_name).toBe('v0.0.10');
  });

  it('includes prereleases only for the beta channel', () => {
    const releases = [
      release('v0.0.10'),
      release('v0.0.12-beta.1', { prerelease: true }),
    ];

    expect(selectAtomGitRelease(releases, { allowPrerelease: true, platform: 'win32' })?.tag_name)
      .toBe('v0.0.12-beta.1');
    expect(selectAtomGitRelease(releases, { allowPrerelease: false, platform: 'win32' })?.tag_name)
      .toBe('v0.0.10');
  });

  it('requires the metadata and installer for the current desktop platform', () => {
    const releases = [release('v0.1.0', { assets: ['latest-mac.yml', 'BitJarvis-0.1.0.dmg'] })];

    expect(selectAtomGitRelease(releases, { platform: 'darwin' })).toBeNull();
    releases[0].assets.push({ name: 'BitJarvis-0.1.0.zip', type: 'attach' });
    expect(selectAtomGitRelease(releases, { platform: 'darwin' })?.tag_name).toBe('v0.1.0');
  });
});
