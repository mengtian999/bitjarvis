export interface MirrorArgs {
  githubOwner: string;
  githubRepo: string;
  atomgitOwner: string;
  atomgitRepo: string;
  tag: string | null;
  selection: string;
  latest: number;
  dryRun: boolean;
  help?: boolean;
}

export function parseArgs(argv?: string[], env?: NodeJS.ProcessEnv): MirrorArgs;
export function buildAtomGitReleasePayload(
  githubRelease: Record<string, unknown>,
  githubLatestTag?: string | null,
): Record<string, unknown>;
export function listAtomGitReleases(
  options: { atomgitOwner: string; atomgitRepo: string },
  dependencies: { env: NodeJS.ProcessEnv; fetchImpl: typeof fetch },
): Promise<Record<string, unknown>[]>;
export function selectGithubReleases(
  options: MirrorArgs,
  dependencies?: { env?: NodeJS.ProcessEnv; fetchImpl?: typeof fetch },
): Promise<Record<string, unknown>[]>;
export function getGithubLatestTag(
  options: MirrorArgs,
  dependencies?: { env?: NodeJS.ProcessEnv; fetchImpl?: typeof fetch },
): Promise<string | null>;
export function normalizeUploadUrlPayload(payload: unknown): {
  uploadUrl: string;
  headers: Record<string, string>;
};
export function readExistingAtomGitAssetSize(
  options: { atomgitOwner: string; atomgitRepo: string },
  tag: string,
  assetName: string,
  dependencies: { env: NodeJS.ProcessEnv; fetchImpl: typeof fetch },
): Promise<number>;
export function deleteExistingAtomGitAsset(
  options: { atomgitOwner: string; atomgitRepo: string },
  tag: string,
  asset: { id: number | string; name: string },
  dependencies: { env: NodeJS.ProcessEnv; fetchImpl: typeof fetch },
): Promise<void>;
export function mirrorRelease(
  options: MirrorArgs,
  githubRelease: Record<string, unknown>,
  dependencies?: { env?: NodeJS.ProcessEnv; fetchImpl?: typeof fetch },
): Promise<Record<string, unknown>>;
export function run(
  argv?: string[],
  dependencies?: { env?: NodeJS.ProcessEnv; fetchImpl?: typeof fetch },
): Promise<Record<string, unknown>[] | void>;
