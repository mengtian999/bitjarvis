/**
 * Settings > About update history.
 *
 * 更新源自 2026-12-02 起改为双源：AtomGit（国内可达性优先）→ GitHub 回退。
 * AtomGit releases API 的字段与 GitHub 基本同构（tag_name/prerelease/draft/
 * assets[].name），digest 资产走 release download 直链。GitHub 仍是兜底。
 * The installed v2 anthology plays two roles: it fills the permanent gaps of
 * the online scan (releases whose tags predate the `vX.Y.Z` pattern can never
 * be discovered online) beneath the online entries, and it is the explicit
 * offline fallback when the network is unreachable, because older app
 * packages cannot contain releases published after they were built.
 */

const ATOMGIT_RELEASES_API = "https://api.atomgit.com/api/v5/repos/gcw_KxmcQJPr/bitjarvis/releases?per_page=20&page=1";
const ATOMGIT_RELEASE_ASSET_BASE = "https://atomgit.com/gcw_KxmcQJPr/bitjarvis/releases/download";
const GITHUB_RELEASES_API = "https://api.github.com/repos/mengtian999/Bitjarvis/releases?per_page=20&page=1";
const GITHUB_RELEASE_ASSET_BASE = "https://github.com/mengtian999/Bitjarvis/releases/download";
const DIGEST_ASSET_NAME = "release-digest.v1.json";
const HISTORY_LIMIT = 5;
const RELEASE_SCAN_LIMIT = 10;
const CACHE_TTL_MS = 10 * 60 * 1000;
const REQUEST_TIMEOUT_MS = 10_000;
const MAX_RELEASES_BODY_CHARS = 512 * 1024;
const MAX_DIGEST_BODY_CHARS = 128 * 1024;

function versionFromTag(tag) {
  const match = /^v(\d+\.\d+\.\d+)$/.exec(String(tag || "").trim());
  return match ? match[1] : null;
}

function compareVersionDesc(a, b) {
  const pa = String(a || "").split(".").map((part) => Number.parseInt(part, 10) || 0);
  const pb = String(b || "").split(".").map((part) => Number.parseInt(part, 10) || 0);
  for (let i = 0; i < Math.max(pa.length, pb.length); i += 1) {
    const diff = (pa[i] || 0) - (pb[i] || 0);
    if (diff !== 0) return diff > 0 ? -1 : 1;
  }
  return 0;
}

/**
 * Online entries win, bundled entries fill the permanent gaps (older
 * releases whose tags don't match the `vX.Y.Z` scan pattern — e.g. the
 * pre-rename v0.0.1 tag — can never be discovered online), then newest
 * first, capped at HISTORY_LIMIT.
 */
function mergeWithBundled(onlineEntries, bundledEntries) {
  const seen = new Set(onlineEntries.map((entry) => entry && entry.version).filter(Boolean));
  const merged = [...onlineEntries];
  for (const entry of Array.isArray(bundledEntries) ? bundledEntries : []) {
    if (!entry || typeof entry.version !== "string" || seen.has(entry.version)) continue;
    seen.add(entry.version);
    merged.push(entry);
  }
  merged.sort((a, b) => compareVersionDesc(a.version, b.version));
  return merged.slice(0, HISTORY_LIMIT);
}

function hasDigestAsset(release) {
  return Array.isArray(release?.assets)
    && release.assets.some((asset) => asset?.name === DIGEST_ASSET_NAME);
}

function digestUrl(assetBase, tag) {
  return `${assetBase}/${encodeURIComponent(tag)}/${DIGEST_ASSET_NAME}`;
}

async function fetchJson(fetchImpl, url, { maxChars, timeoutMs }) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetchImpl(url, {
      headers: {
        Accept: "application/json",
        "User-Agent": "Jarvis-update-history",
      },
      signal: controller.signal,
    });
    if (!response?.ok) {
      throw new Error(`request failed (${response?.status || "unknown"}) for ${url}`);
    }
    const text = await response.text();
    if (text.length > maxChars) {
      throw new Error(`response too large for ${url}`);
    }
    return JSON.parse(text);
  } finally {
    clearTimeout(timer);
  }
}

async function loadOnlineEntriesFromSource({ fetchImpl, normalize, timeoutMs }, { releasesApi, assetBase, sourceLabel }) {
  const releases = await fetchJson(fetchImpl, releasesApi, {
    maxChars: MAX_RELEASES_BODY_CHARS,
    timeoutMs,
  });
  if (!Array.isArray(releases)) {
    throw new Error(`${sourceLabel} releases response is not an array`);
  }

  const candidates = releases
    .filter((release) => release && release.draft === false)
    .filter((release) => versionFromTag(release.tag_name) && hasDigestAsset(release))
    .slice(0, RELEASE_SCAN_LIMIT);

  const settled = await Promise.all(candidates.map(async (release) => {
    const version = versionFromTag(release.tag_name);
    if (!version) return null;
    try {
      const payload = await fetchJson(fetchImpl, digestUrl(assetBase, release.tag_name), {
        maxChars: MAX_DIGEST_BODY_CHARS,
        timeoutMs,
      });
      return normalize(payload, version);
    } catch {
      return null;
    }
  }));

  return settled.filter(Boolean).slice(0, HISTORY_LIMIT);
}

/**
 * 双源加载：AtomGit（国内直连优先）→ GitHub 回退。任一源返回至少一条
 * 有效条目即成功；全部失败时抛出最后一个错误，由调用方落 bundled 兜底。
 */
async function loadOnlineEntries({ fetchImpl, normalize, timeoutMs, log = () => {} }) {
  const sources = [
    { releasesApi: ATOMGIT_RELEASES_API, assetBase: ATOMGIT_RELEASE_ASSET_BASE, sourceLabel: "AtomGit" },
    { releasesApi: GITHUB_RELEASES_API, assetBase: GITHUB_RELEASE_ASSET_BASE, sourceLabel: "GitHub" },
  ];
  let lastError = null;
  for (const source of sources) {
    try {
      const entries = await loadOnlineEntriesFromSource(
        { fetchImpl, normalize, timeoutMs },
        source,
      );
      if (entries.length > 0) return entries;
      lastError = new Error(`${source.sourceLabel} returned no valid release digests`);
    } catch (error) {
      lastError = error;
      log(`update history ${source.sourceLabel} load failed: ${error?.message || String(error)}`);
    }
  }
  throw lastError || new Error("no valid release digests found");
}

function createUpdateDigestHistoryLoader({
  fetchImpl = globalThis.fetch,
  normalize,
  readBundledEntries,
  log = () => {},
  now = () => Date.now(),
  cacheTtlMs = CACHE_TTL_MS,
  timeoutMs = REQUEST_TIMEOUT_MS,
} = {}) {
  if (typeof fetchImpl !== "function") throw new TypeError("fetchImpl must be a function");
  if (typeof normalize !== "function") throw new TypeError("normalize must be a function");
  if (typeof readBundledEntries !== "function") throw new TypeError("readBundledEntries must be a function");

  let cached = null;
  let inFlight = null;

  return async function loadUpdateDigestHistory() {
    const currentTime = now();
    if (cached && currentTime - cached.storedAt < cacheTtlMs) return cached.result;
    if (inFlight) return inFlight;

    inFlight = (async () => {
      try {
        const entries = await loadOnlineEntries({ fetchImpl, normalize, timeoutMs, log });
        if (entries.length === 0) throw new Error("no valid release digests found");
        const result = {
          entries: mergeWithBundled(entries, readBundledEntries()),
          source: "online",
          complete: entries.length === HISTORY_LIMIT,
        };
        cached = { result, storedAt: now() };
        return result;
      } catch (error) {
        log(`update history online load failed: ${error?.message || String(error)}`);
        const entries = readBundledEntries().slice(0, HISTORY_LIMIT);
        return {
          entries,
          source: entries.length > 0 ? "bundled" : "none",
          complete: false,
        };
      } finally {
        inFlight = null;
      }
    })();

    return inFlight;
  };
}

module.exports = {
  createUpdateDigestHistoryLoader,
  versionFromTag,
};
