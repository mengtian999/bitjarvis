"use strict";

/**
 * update-source.cjs — 内容列车 OTA 更新源（不控制 Electron 壳更新）
 *
 * 壳更新与内容列车都使用 AtomGit 优先、GitHub 回退：
 *   - Windows 商店版：Microsoft Store 负责壳更新
 *   - 普通安装包：壳由 auto-updater.cjs 解析，列车由这里返回首选源
 *
 * 不再做地区检测：AtomGit 不可达时核心会回退 GitHub，海外与国内共用
 * 同一条确定性链路。
 */

const GITHUB_OWNER = "mengtian999";
const GITHUB_REPO = "Bitjarvis";

/**
 * @returns {"atomgit"}
 */
function resolveUpdateSource() {
  return "atomgit";
}

module.exports = {
  GITHUB_OWNER,
  GITHUB_REPO,
  resolveUpdateSource,
};