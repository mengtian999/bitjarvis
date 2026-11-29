export interface AtomGitReleaseAsset {
  name?: string;
  type?: string;
}

export interface AtomGitRelease {
  tag_name?: string;
  draft?: boolean;
  prerelease?: boolean;
  release_status?: string;
  assets?: AtomGitReleaseAsset[];
}

export interface AtomGitFeedConfig {
  feedURL: { provider: 'generic'; url: string };
  source: { provider: 'atomgit'; feedUrl: string };
  digestBaseUrl: string;
  channel: 'default';
  channelError: null;
  allowGithubFallback: true;
}

export const ATOMGIT_OWNER: string;
export const ATOMGIT_REPO: string;
export const ATOMGIT_RELEASE_BASE_URL: string;
export const ATOMGIT_RELEASES_API: string;
export function createAtomGitFeedConfig(tag?: string, digestBaseUrl?: string): AtomGitFeedConfig;
export function channelFileForPlatform(platform?: NodeJS.Platform | string): string;
export function selectAtomGitRelease(
  releases: AtomGitRelease[],
  options?: { allowPrerelease?: boolean; platform?: NodeJS.Platform | string },
): AtomGitRelease | null;
export function resolveAtomGitReleaseTag(options?: { allowPrerelease?: boolean }): Promise<string>;
