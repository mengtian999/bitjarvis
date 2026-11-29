"use strict";

const semver = require("semver");

const ATOMGIT_OWNER = "gcw_KxmcQJPr";
const ATOMGIT_REPO = "bitjarvis";
const ATOMGIT_RELEASE_BASE_URL = `https://atomgit.com/${ATOMGIT_OWNER}/${ATOMGIT_REPO}/releases/download`;
const ATOMGIT_RELEASES_API = `https://api.atomgit.com/api/v5/repos/${ATOMGIT_OWNER}/${ATOMGIT_REPO}/releases`;

function createAtomGitFeedConfig(tag = "latest", digestBaseUrl = "") {
  const feedUrl = `${ATOMGIT_RELEASE_BASE_URL}/${encodeURIComponent(tag)}/`;
  return {
    feedURL: { provider: "generic", url: feedUrl },
    source: { provider: "atomgit", feedUrl },
    digestBaseUrl: digestBaseUrl || ATOMGIT_RELEASE_BASE_URL,
    channel: "default",
    channelError: null,
    allowGithubFallback: true,
  };
}

function channelFileForPlatform(platform = process.platform) {
  if (platform === "darwin") return "latest-mac.yml";
  if (platform === "linux") return "latest-linux.yml";
  return "latest.yml";
}

/**
 * 只选择对应平台产物完整的 Release；上传了一半的 Release 不应抢占更新入口。
 * AtomGit 列表并不保证按版本排序，因此使用 semver 而不是接口返回顺序。
 */
function selectAtomGitRelease(releases, { allowPrerelease = false, platform = process.platform } = {}) {
  const channelFile = channelFileForPlatform(platform);
  const hasInstaller = (names) => {
    if (platform === "darwin") return names.some(name => name.endsWith(".zip"));
    if (platform === "linux") return names.some(name => name.endsWith(".AppImage"));
    return names.some(name => name.endsWith(".exe") && !name.endsWith(".exe.blockmap"));
  };
  return (Array.isArray(releases) ? releases : [])
    .filter(release => release && release.draft !== true)
    .filter(release => allowPrerelease || (release.prerelease !== true && release.release_status !== "pre"))
    .filter(release => typeof release.tag_name === "string" && semver.valid(release.tag_name))
    .filter(release => {
      const names = (Array.isArray(release.assets) ? release.assets : [])
        .filter(asset => asset?.type !== "source" && asset?.type !== "SOURCE")
        .map(asset => asset?.name)
        .filter(name => typeof name === "string");
      return names.includes(channelFile) && hasInstaller(names);
    })
    .sort((left, right) => semver.rcompare(left.tag_name, right.tag_name))[0] || null;
}

async function resolveAtomGitReleaseTag({ allowPrerelease = false } = {}) {
  if (typeof fetch !== "function") throw new Error("this runtime has no fetch implementation");
  const releases = [];
  // AtomGit 目前每页最多返回 20 条；翻页避免大量测试版把稳定版挤出首页。
  for (let page = 1; page <= 5; page += 1) {
    const response = await fetch(`${ATOMGIT_RELEASES_API}?per_page=20&page=${page}`, {
      headers: { Accept: "application/json" },
      signal: AbortSignal.timeout(15000),
    });
    if (!response.ok) throw new Error(`AtomGit releases request failed: ${response.status}`);
    const batch = await response.json();
    if (!Array.isArray(batch)) throw new Error("AtomGit releases response is not an array");
    releases.push(...batch);
    if (batch.length < 20) break;
  }
  const release = selectAtomGitRelease(releases, { allowPrerelease });
  if (!release) {
    throw new Error(`No published AtomGit release has complete ${process.platform} update assets`);
  }
  return release.tag_name;
}

module.exports = {
  ATOMGIT_OWNER,
  ATOMGIT_REPO,
  ATOMGIT_RELEASE_BASE_URL,
  ATOMGIT_RELEASES_API,
  createAtomGitFeedConfig,
  channelFileForPlatform,
  selectAtomGitRelease,
  resolveAtomGitReleaseTag,
};
