/**
 * publish-local-atomgit.mjs — 用本地已构建产物发 AtomGit release + 热更新列车 + channels 指针。
 *
 * 与 publish-train.mjs 的区别：那条是"GitHub 建 release → 镜像到 AtomGit"，
 * 依赖 GitHub 可达；本机连不上 GitHub，所以这里直接从本地文件上传。
 *
 * 产出（AtomGit）：
 *   1. release v<version>          安装包 + latest.yml + blockmap
 *   2. release train-<channel>-<N> server tar + renderer tar + train.json + .sig
 *   3. release channels            <channel>.json + <channel>.json.sig
 *
 * 用法：
 *   node scripts/publish-local-atomgit.mjs --version 0.0.6 --channel stable [--dry-run]
 * Env：
 *   ATOMGIT_TOKEN       必填
 *   ATOMGIT_OWNER       默认 gcw_KxmcQJPr
 *   ATOMGIT_REPO        默认 bitjarvis
 *   JARVIS_SIGN_KEY     manifest 签名私钥
 *   JARVIS_SIGN_KEYSET  构建用 keyset（决定 keyId）
 */
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

import {
  assembleTrainManifest,
  computeNextTrain,
  computeTrainReleaseTag,
} from "./publish-train.mjs";
import { resolveBuildKeyset } from "./build-server-artifact.mjs";

const require = createRequire(import.meta.url);
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");
const manifestModule = require("../shared/artifact-core/manifest.cjs");

const API = "https://api.atomgit.com/api/v5";

function parseArgs(argv) {
  const args = { version: null, channel: "stable", dryRun: false, carrierTag: null, skipInstallerRelease: false, train: null };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--version") args.version = argv[++i];
    else if (arg === "--channel") args.channel = argv[++i];
    else if (arg === "--train") args.train = Number.parseInt(argv[++i], 10);
    else if (arg === "--carrier-tag") args.carrierTag = argv[++i];
    else if (arg === "--skip-installer-release") args.skipInstallerRelease = true;
    else if (arg === "--dry-run") args.dryRun = true;
    else throw new Error(`Unknown argument: ${arg}`);
  }
  if (!args.version) throw new Error("--version is required");
  if (args.channel !== "stable" && args.channel !== "beta") throw new Error("--channel must be stable|beta");
  if (args.train !== null && (!Number.isInteger(args.train) || args.train < 1)) {
    throw new Error("--train must be a positive integer");
  }
  return args;
}

function sha256File(filePath) {
  const hash = crypto.createHash("sha256");
  const fd = fs.openSync(filePath, "r");
  const buf = Buffer.allocUnsafe(1024 * 1024);
  try {
    let read;
    while ((read = fs.readSync(fd, buf, 0, buf.length, null)) > 0) hash.update(buf.subarray(0, read));
  } finally {
    fs.closeSync(fd);
  }
  return hash.digest("hex");
}

function headers(env, extra = {}) {
  const token = env.ATOMGIT_TOKEN || "";
  return {
    Accept: "application/json",
    "Content-Type": "application/json",
    ...(token ? { Authorization: `Bearer ${token}`, "PRIVATE-TOKEN": token } : {}),
    ...extra,
  };
}

function apiUrl(env, pathname) {
  return `${API}/repos/${encodeURIComponent(env.ATOMGIT_OWNER)}/${encodeURIComponent(env.ATOMGIT_REPO)}${pathname}`;
}

async function readJson(response, label) {
  const text = await response.text();
  if (!response.ok) throw new Error(`${label}: HTTP ${response.status} ${text.slice(0, 500)}`);
  try {
    return text ? JSON.parse(text) : null;
  } catch {
    throw new Error(`${label}: response was not JSON: ${text.slice(0, 300)}`);
  }
}

async function getRelease(env, tag, fetchImpl) {
  const response = await fetchImpl(apiUrl(env, `/releases/${encodeURIComponent(tag)}`), {
    headers: headers(env),
  });
  if (response.status === 404) return null;
  return readJson(response, `GET release ${tag}`);
}

async function upsertRelease(env, { tag, name, body, prerelease, releaseStatus, targetCommitish }, fetchImpl) {
  const existing = await getRelease(env, tag, fetchImpl);
  const payload = {
    tag_name: tag,
    target_commitish: targetCommitish || resolveTagCommitish(env, tag),
    name: name || tag,
    body: body || "",
    draft: false,
    prerelease: Boolean(prerelease),
    ...(releaseStatus ? { release_status: releaseStatus } : {}),
  };
  const pathname = existing ? `/releases/${encodeURIComponent(tag)}` : "/releases";
  const method = existing ? "PATCH" : "POST";
  const response = await fetchImpl(apiUrl(env, pathname), {
    method,
    headers: headers(env),
    body: JSON.stringify(payload),
  });
  const release = await readJson(response, `AtomGit ${method} release ${tag}`);
  // AtomGit 偶尔 200 返回但 release 并未真正落库（upload_url 随后 404），
  // 建完必须回读一次，不信任 POST 的返回体。
  const verified = await getRelease(env, tag, fetchImpl);
  if (!verified) {
    throw new Error(`AtomGit ${method} release ${tag} reported success but the release is absent`);
  }
  return verified.assets && !release?.assets ? verified : { ...release, ...verified };
}

/**
 * AtomGit 建 release 时 target_commitish 传 "main" 不可靠；解析 tag 实际
 * 指向的 commit 传进去。annotated tag 取 peeled 的 ^{} 版本。
 */
function resolveTagCommitish(env, tag) {
  const remote = `https://atomgit.com/${env.ATOMGIT_OWNER}/${env.ATOMGIT_REPO}.git`;
  const out = execFileSync("git", ["ls-remote", remote, `refs/tags/${tag}`, `refs/tags/${tag}^{}`], {
    encoding: "utf8",
    timeout: 30_000,
  });
  const lines = out.trim().split("\n").filter(Boolean);
  const peeled = lines.find((line) => line.endsWith("^{}"));
  const chosen = peeled || lines[0];
  const sha = chosen?.split("\t")[0]?.trim();
  if (!sha || !/^[0-9a-f]{40}$/.test(sha)) {
    throw new Error(`cannot resolve git commit for tag ${tag} on AtomGit`);
  }
  return sha;
}

async function deleteAsset(env, tag, asset, fetchImpl) {
  if (asset.id === undefined || asset.id === null) {
    throw new Error(`asset ${asset.name} has no id; refusing to leave a stale file`);
  }
  const response = await fetchImpl(apiUrl(env, `/releases/${encodeURIComponent(tag)}/attach_files/${encodeURIComponent(asset.id)}`), {
    method: "DELETE",
    headers: headers(env),
  });
  await readJson(response, `DELETE asset ${tag}/${asset.name}`);
}

async function uploadAsset(env, tag, name, filePath, contentType, fetchImpl) {
  const size = fs.statSync(filePath).size;
  const urlResponse = await fetchImpl(
    apiUrl(env, `/releases/${encodeURIComponent(tag)}/upload_url?file_name=${encodeURIComponent(name)}`),
    { headers: headers(env) },
  );
  const target = await readJson(urlResponse, `AtomGit upload_url ${name}`);
  const uploadUrl = target?.url || target?.upload_url || target?.href;
  if (!uploadUrl) throw new Error(`upload_url for ${name} missing url: ${JSON.stringify(target)}`);
  const content = await fs.promises.readFile(filePath);
  const response = await fetchImpl(uploadUrl, {
    method: "PUT",
    headers: {
      "Content-Type": contentType || "application/octet-stream",
      "Content-Length": String(content.byteLength),
      ...(target?.headers && typeof target.headers === "object" ? target.headers : {}),
    },
    body: content,
    signal: AbortSignal.timeout(20 * 60 * 1000),
  });
  if (!response.ok) throw new Error(`upload ${name} failed: ${response.status} ${(await response.text()).slice(0, 400)}`);
  console.log(`[publish] uploaded ${name} (${(size / 1024 / 1024).toFixed(1)}MB)`);
}

async function replaceAsset(env, tag, name, filePath, contentType, fetchImpl) {
  const release = await getRelease(env, tag, fetchImpl);
  const existing = (release?.assets || []).find((asset) => asset?.type === "attach" && asset.name === name);
  if (existing) await deleteAsset(env, tag, existing, fetchImpl);
  await uploadAsset(env, tag, name, filePath, contentType, fetchImpl);
}

async function fetchPublishedPointer(env, channel, fetchImpl) {
  const url = `https://atomgit.com/${env.ATOMGIT_OWNER}/${env.ATOMGIT_REPO}/releases/download/channels/${channel}.json`;
  const response = await fetchImpl(url, { signal: AbortSignal.timeout(20_000) });
  if (response.status === 404) return null;
  if (!response.ok) throw new Error(`read published ${channel}.json failed: ${response.status}`);
  return response.json();
}

function signManifest(manifestPath, signKeyPath) {
  execFileSync(process.execPath, [path.join(ROOT, "scripts", "artifact-sign.mjs"), "--key", signKeyPath, "--file", manifestPath], {
    stdio: "inherit",
  });
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const env = {
    ...process.env,
    ATOMGIT_OWNER: process.env.ATOMGIT_OWNER || "gcw_KxmcQJPr",
    ATOMGIT_REPO: process.env.ATOMGIT_REPO || "bitjarvis",
  };
  const fetchImpl = fetch;

  if (!args.dryRun && !env.ATOMGIT_TOKEN) throw new Error("ATOMGIT_TOKEN is required");
  const signKeyPath = env.JARVIS_SIGN_KEY;
  if (!args.dryRun && (!signKeyPath || !fs.existsSync(signKeyPath))) {
    throw new Error("JARVIS_SIGN_KEY must point at the PKCS8 private key");
  }

  const version = args.version;
  const channel = args.channel;
  const installer = path.join(ROOT, "dist", `Bit Jarvis-${version}-Windows-x64.exe`);
  const blockmap = `${installer}.blockmap`;
  const latestYml = path.join(ROOT, "dist", "latest.yml");
  const seedArtifactDir = path.join(ROOT, "dist-server-artifact", "win-x64");
  const serverArchive = path.join(seedArtifactDir, `server-${version}-win32-x64.tar.gz`);
  const rendererArchive = path.join(seedArtifactDir, `renderer-${version}.tar.gz`);
  const notesPath = path.join(ROOT, "docs", `RELEASE_NOTES_v${version}.md`);

  for (const [label, file] of [
    ["installer", installer],
    ["blockmap", blockmap],
    ["latest.yml", latestYml],
    ["server archive", serverArchive],
    ["renderer archive", rendererArchive],
    ["release notes", notesPath],
  ]) {
    if (!fs.existsSync(file)) throw new Error(`${label} missing: ${file}`);
  }

  const releaseBody = fs.readFileSync(notesPath, "utf8");
  const latestYmlText = fs.readFileSync(latestYml, "utf8");
  const latestPath = /^path:\s*(.+)$/m.exec(latestYmlText)?.[1]?.trim();
  if (!latestPath) throw new Error(`latest.yml has no path: ${latestYml}`);
  if (!/^version:\s*([^\s]+)$/m.exec(latestYmlText)?.[1]?.includes(version)) {
    throw new Error(`latest.yml version does not match --version ${version}`);
  }
  const keyset = resolveBuildKeyset(env).keyset;
  const keyId = keyset[0]?.keyId;
  if (!keyId) throw new Error("build keyset is empty");

  const publishedPointer = await fetchPublishedPointer(env, channel, fetchImpl);
  if (publishedPointer) manifestModule.validateManifest(publishedPointer);
  const publishedTrain = Number.isInteger(publishedPointer?.train) ? publishedPointer.train : 0;
  const train = args.train ?? computeNextTrain(publishedPointer);
  if (train < publishedTrain) {
    throw new Error(`--train ${train} would roll back published train ${publishedTrain}`);
  }
  if (args.train !== null && train === publishedTrain) {
    console.log(`[publish] re-publishing train ${train} (same number, new carrier/assets)`);
  }
  // 镜像仓库不允许新建 tag；`--carrier-tag` 允许把列车资产落在已存在的 tag
  // （例如 channels）下，mirrors 指向那里。后续 tag 同步后可改回 train-*。
  const trainTag = args.carrierTag || computeTrainReleaseTag({ channel, train });
  const mirrors = [
    `https://atomgit.com/${env.ATOMGIT_OWNER}/${env.ATOMGIT_REPO}/releases/download/${trainTag}`,
    ...(args.carrierTag ? [] : [`https://github.com/mengtian999/Bitjarvis/releases/download/${trainTag}`]),
  ];
  const releasedAt = new Date().toISOString();

  const manifest = assembleTrainManifest({
    version,
    releasedAt,
    keyId,
    channel,
    train,
    rendererEntry: {
      sha256: sha256File(rendererArchive),
      size: fs.statSync(rendererArchive).size,
      archiveName: path.basename(rendererArchive),
    },
    serverEntries: [{
      platform: "win32",
      arch: "x64",
      sha256: sha256File(serverArchive),
      size: fs.statSync(serverArchive).size,
      archiveName: path.basename(serverArchive),
    }],
    mirrors,
    rolloutSalt: `publish-local-${releasedAt}`,
  });
  manifestModule.validateManifest(manifest);
  const manifestJson = `${JSON.stringify(manifest, null, 2)}\n`;

  console.log(`[publish] version=${version} channel=${channel} train=${train} tag=${trainTag} keyId=${keyId}`);
  if (args.dryRun) {
    console.log(manifestJson);
    return;
  }

  const workDir = path.join(ROOT, ".publish", `${version}-${channel}`);
  fs.mkdirSync(workDir, { recursive: true });
  const trainManifestPath = path.join(workDir, "train.json");
  const pointerPath = path.join(workDir, `${channel}.json`);
  fs.writeFileSync(trainManifestPath, manifestJson, "utf8");
  fs.writeFileSync(pointerPath, manifestJson, "utf8");
  signManifest(trainManifestPath, signKeyPath);
  signManifest(pointerPath, signKeyPath);

  console.log("[publish] training release...");
  if (!args.carrierTag) {
    await upsertRelease(env, {
      tag: trainTag,
      name: trainTag,
      body: "Hot-update train release. Signed archives + train.json for installed clients.",
      prerelease: false,
    }, fetchImpl);
  }
  for (const [name, file, type] of [
    [path.basename(serverArchive), serverArchive, "application/gzip"],
    [path.basename(rendererArchive), rendererArchive, "application/gzip"],
    ["train.json", trainManifestPath, "application/json"],
    ["train.json.sig", `${trainManifestPath}.sig`, "application/octet-stream"],
  ]) {
    await replaceAsset(env, trainTag, name, file, type, fetchImpl);
  }

  console.log("[publish] channels pointer release...");
  await upsertRelease(env, {
    tag: "channels",
    name: "channels",
    body: "Live channel pointer release. stable.json / beta.json are overwritten in place.",
    prerelease: false,
  }, fetchImpl);
  await replaceAsset(env, "channels", `${channel}.json`, pointerPath, "application/json", fetchImpl);
  await replaceAsset(env, "channels", `${channel}.json.sig`, `${pointerPath}.sig`, "application/octet-stream", fetchImpl);

  console.log("[publish] installer release...");
  if (!args.skipInstallerRelease) {
    await upsertRelease(env, {
      tag: `v${version}`,
      name: `Bit Jarvis v${version}`,
      body: releaseBody,
      prerelease: false,
      releaseStatus: "latest",
    }, fetchImpl);
    for (const [name, file, type] of [
      [latestPath, installer, "application/vnd.microsoft.portable-executable"],
      [`${latestPath}.blockmap`, blockmap, "application/octet-stream"],
      ["latest.yml", latestYml, "text/yaml"],
    ]) {
      await replaceAsset(env, `v${version}`, name, file, type, fetchImpl);
    }
    // 更新历史（设置-关于）只收带 release-digest.v1.json 资产的 release。
    // digest 放 docs/release-digests/v<version>.json，存在就一并上传。
    const digestPath = path.join(ROOT, "docs", "release-digests", `v${version}.json`);
    if (fs.existsSync(digestPath)) {
      await replaceAsset(env, `v${version}`, "release-digest.v1.json", digestPath, "application/json", fetchImpl);
    } else {
      console.warn(`[publish] no digest at ${digestPath}; update history will skip v${version}`);
    }
  }

  console.log("[publish] done");
}

main().catch((error) => {
  console.error(`[publish] failed: ${error?.stack || error?.message || error}`);
  process.exitCode = 1;
});
