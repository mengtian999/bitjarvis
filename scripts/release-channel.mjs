#!/usr/bin/env node
/**
 * scripts/release-channel.mjs
 *
 * 把本地已构建好的 seed 套件（dist-server-artifact/<platform>-<arch>/）
 * 重新组装成一列可发布的 OTA 车次，签名后落到 dist-channel/<channel>/，
 * 可选直接上传到 GitHub 的 channels release。
 *
 * 为什么不重新打包：seed manifest 是"这台机器装出来的基线"（train 0），
 * 归档字节已经在里面了。发布会话只做三件事——换版本号、抬 train、改下载
 * 路径——归档本身一个字节都不动。所以这一步可以在任何一台拿着 seed 产物
 * 的机器上跑，不需要重跑整个构建。
 *
 * 内容版本规则（关键，别改）：
 *   shellVersion = package.json.version，也是壳的 app.getVersion()
 *   内容版本 = `${shellVersion}.${serial}`，serial 从 1 递增
 * 原因：内容版本目录名 = version 字符串；ota-core 用字符串判"同版本不可应用"，
 * 用 major.minor.patch 判方向。四段版本既不与壳冲突，又永远被判为"不比当前旧"。
 * 壳发版后 serial 归 1。
 *
 * 用法：
 *   node scripts/release-channel.mjs                     # 干跑，产物落 dist-channel/
 *   node scripts/release-channel.mjs --publish            # 签名并上传 GitHub channels
 *   node scripts/release-channel.mjs --publish --percent 5  # 5% 灰度
 * 密钥：--key 或 JARVIS_SIGN_KEY。上传：GITHUB_TOKEN（需 Contents 读写）。
 */
import crypto from "node:crypto";
import fs from "node:fs";
import https from "node:https";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

const manifestModule = require(path.join(ROOT, "shared/artifact-core/manifest.cjs"));
const { loadPinnedKeyset } = require(path.join(ROOT, "shared/artifact-core/keyset.cjs"));
const { PRELOAD_API_VERSION, SERVER_PROTOCOL_VERSION } = require(path.join(ROOT, "shared/contract-versions.cjs"));

const REPO = { owner: "mengtian999", repo: "Bitjarvis" };
const GITHUB_ASSET_BASE = `https://github.com/${REPO.owner}/${REPO.repo}/releases/download/channels`;
const SEED_ROOT = path.join(ROOT, "dist-server-artifact");

/**
 * AtomGit 是主分发源。桌面客户端先拉 AtomGit 的 channels 清单，失败再回退 GitHub；
 * 归档也从 mirrors 第一个地址开始试，两个源要放同一批字节。
 *
 * 注意：bitjarvis 仍是 Pull 镜像仓库，不能新建 release/tag，但 channels release
 * 早就存在，往已有 release 传附件可以。
 */
const ATOMGIT = {
  owner: "gcw_KxmcQJPr",
  repo: "bitjarvis",
  api: "https://api.atomgit.com/api/v5",
  assetBase: "https://atomgit.com/gcw_KxmcQJPr/bitjarvis/releases/download/channels",
};

// ── args ───────────────────────────────────────────────────────────────────

function parseArgs(argv) {
  const out = {
    key: process.env.JARVIS_SIGN_KEY || null,
    channel: "stable",
    percent: 100,
    salt: null,
    minShell: null,
    urgent: false,
    out: null,
    publish: false,
    only: [],
    prevTrain: null,
    allowPartial: false,
    note: null,
  };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    const take = () => argv[++i];
    switch (arg) {
      case "--key": out.key = take(); break;
      case "--channel": out.channel = take(); break;
      case "--percent": out.percent = Number(take()); break;
      case "--salt": out.salt = take(); break;
      case "--min-shell": out.minShell = take(); break;
      case "--urgent": out.urgent = true; break;
      case "--out": out.out = take(); break;
      case "--publish": out.publish = true; break;
      case "--only": out.only.push(take()); break;
      case "--prev-train": out.prevTrain = Number(take()); break;
      case "--allow-partial": out.allowPartial = true; break;
      case "--note": out.note = take(); break;
      default: throw new Error(`release-channel: unknown argument ${arg}`);
    }
  }
  return out;
}

// ── helpers ────────────────────────────────────────────────────────────────

function sha256File(filePath) {
  return crypto.createHash("sha256").update(fs.readFileSync(filePath)).digest("hex");
}

function resolveKeyId(privateKeyPath, keyset) {
  const publicKey = crypto.createPublicKey(fs.readFileSync(privateKeyPath, "utf8"))
    .export({ type: "spki", format: "pem" })
    .trim();
  const entry = keyset.find((k) => String(k.publicKey).trim() === publicKey);
  if (!entry) {
    throw new Error(`signing key ${privateKeyPath} is not in pinned-keyset.json (signature would fail on every client)`);
  }
  return entry.keyId;
}

/** @returns {{platformArch: string, dir: string, manifestPath: string, sigPath: string, manifest: object}[]} */
function loadSeeds({ only, keyset, log }) {
  if (!fs.existsSync(SEED_ROOT)) throw new Error(`no seed root: ${SEED_ROOT}`);
  const seeds = [];
  for (const dirName of fs.readdirSync(SEED_ROOT)) {
    if (only.length > 0 && !only.includes(dirName)) continue;
    const dir = path.join(SEED_ROOT, dirName);
    if (!fs.statSync(dir).isDirectory()) continue;
    const manifestName = fs.readdirSync(dir).find((n) => /^seed-train-.+\.json$/.test(n));
    if (!manifestName) continue;
    const platformArch = manifestName.replace(/^seed-train-/, "").replace(/\.json$/, "");
    const manifestPath = path.join(dir, manifestName);
    const sigPath = `${manifestPath}.sig`;
    if (!fs.existsSync(sigPath)) throw new Error(`seed manifest has no signature: ${sigPath}`);
    // 种子签名必须当场验：发布一个"本地看着对、客户端验不过"的车次，
    // 等于让所有用户下一次检查变成 error。
    const manifest = manifestModule.verifyManifest(
      fs.readFileSync(manifestPath),
      fs.readFileSync(sigPath),
      keyset,
    );
    seeds.push({ platformArch, dir, manifestPath, sigPath, manifest });
    log(`seed ${platformArch}: ${manifest.artifacts.server?.[platformArch]?.path || "?"} (train ${manifest.train})`);
  }
  if (seeds.length === 0) throw new Error(`no usable seed under ${SEED_ROOT}${only.length ? ` for ${only.join(", ")}` : ""}`);
  return seeds;
}

function compareTriplet(a, b) {
  const pa = String(a).split(".").slice(0, 3).map(Number);
  const pb = String(b).split(".").slice(0, 3).map(Number);
  for (let i = 0; i < 3; i += 1) {
    if (pa[i] !== pb[i]) return pa[i] < pb[i] ? -1 : 1;
  }
  return 0;
}

/**
 * 内容版本：`${shellVersion}.${serial}`。
 * 远端已有车次且前缀相同（同一壳版本的热更序列）就续号，否则从头开始。
 * 任何情况下都必须严格新于本地 seed 版本，否则客户端永远判 up-to-date。
 */
function nextContentVersion({ shellVersion, prevVersion, seedVersion }) {
  let serial = 1;
  if (prevVersion && String(prevVersion).startsWith(`${shellVersion}.`)) {
    const tail = String(prevVersion).slice(shellVersion.length + 1);
    if (/^\d+$/.test(tail)) serial = Number(tail) + 1;
  }
  const version = `${shellVersion}.${serial}`;
  // 客户端用字符串判"同版本不可应用"、用 triplet 判方向，所以只要字符串不同
  // 且 triplet 不降级就是可用的一列车。种子本身的版本是裸 triplet，四段必然不同。
  if (version === String(seedVersion)) {
    throw new Error(`content version ${version} equals seed version; nothing to publish`);
  }
  if (compareTriplet(version, seedVersion) < 0) {
    throw new Error(`content version ${version} is older than seed version ${seedVersion}`);
  }
  return version;
}

function copyArchive(sourcePath, targetPath) {
  fs.mkdirSync(path.dirname(targetPath), { recursive: true });
  if (fs.existsSync(targetPath)) {
    if (sha256File(targetPath) === sha256File(sourcePath)) return;
    throw new Error(`refusing to overwrite different bytes already at ${targetPath}`);
  }
  fs.copyFileSync(sourcePath, targetPath);
}

// ── github release transport ───────────────────────────────────────────────

function githubRequest(method, urlPath, { token, body, contentType, contentLength } = {}) {
  return new Promise((resolve, reject) => {
    const req = https.request({
      method,
      hostname: "api.github.com",
      path: urlPath,
      headers: {
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
        Accept: "application/vnd.github+json",
        "User-Agent": "jarvis-release-channel",
        ...(contentType ? { "Content-Type": contentType } : {}),
        ...(contentLength ? { "Content-Length": contentLength } : {}),
      },
    }, (res) => {
      const chunks = [];
      res.on("data", (c) => chunks.push(c));
      res.on("end", () => {
        const text = Buffer.concat(chunks).toString("utf8");
        if (res.statusCode >= 200 && res.statusCode < 300) {
          resolve(text ? JSON.parse(text) : null);
        } else {
          reject(new Error(`github ${method} ${urlPath} -> ${res.statusCode} ${text.slice(0, 400)}`));
        }
      });
    });
    req.on("error", reject);
    if (body && typeof body.pipe === "function") body.pipe(req);
    else if (body) {
      req.write(body);
      req.end();
    } else req.end();
  });
}

async function ensureChannelRelease(token) {
  try {
    return await githubRequest("GET", `/repos/${REPO.owner}/${REPO.repo}/releases/tags/channels`, { token });
  } catch (err) {
    if (!/-> 404/.test(err.message)) throw err;
    const body = JSON.stringify({
      tag_name: "channels",
      name: "channels",
      body: "Live channel pointer release. stable.json / beta.json are overwritten in place.",
      prerelease: true,
      draft: false,
    });
    return githubRequest("POST", `/repos/${REPO.owner}/${REPO.repo}/releases`, {
      token,
      body,
      contentType: "application/json",
    });
  }
}

async function deleteAssetIfExists(token, releaseId, name) {
  const assets = await githubRequest("GET", `/repos/${REPO.owner}/${REPO.repo}/releases/${releaseId}/assets?per_page=100`, { token });
  const hit = (assets || []).find((a) => a.name === name);
  if (hit) {
    await githubRequest("DELETE", `/repos/${REPO.owner}/${REPO.repo}/releases/assets/${hit.id}`, { token });
  }
}

function uploadAsset(token, releaseId, filePath) {
  const name = path.basename(filePath);
  const uploadPath = `/repos/${REPO.owner}/${REPO.repo}/releases/${releaseId}/assets?name=${encodeURIComponent(name)}`;
  return new Promise((resolve, reject) => {
    const stat = fs.statSync(filePath);
    const req = https.request({
      method: "POST",
      hostname: "uploads.github.com",
      path: uploadPath,
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: "application/vnd.github+json",
        "User-Agent": "jarvis-release-channel",
        "Content-Type": "application/octet-stream",
        "Content-Length": stat.size,
      },
    }, (res) => {
      const chunks = [];
      res.on("data", (c) => chunks.push(c));
      res.on("end", () => {
        const text = Buffer.concat(chunks).toString("utf8");
        if (res.statusCode >= 200 && res.statusCode < 300) resolve(JSON.parse(text));
        else reject(new Error(`upload ${name} -> ${res.statusCode} ${text.slice(0, 400)}`));
      });
    });
    req.on("error", reject);
    fs.createReadStream(filePath).pipe(req);
  });
}

// ── atomgit transport ─────────────────────────────────────────────────

function atomgitHeaders(token) {
  return {
    Accept: "application/json",
    "Content-Type": "application/json",
    ...(token ? { Authorization: `Bearer ${token}`, "PRIVATE-TOKEN": token } : {}),
  };
}

async function atomgitJson(method, urlPath, body, token) {
  const res = await fetch(`${ATOMGIT.api}${urlPath}`, {
    method,
    headers: atomgitHeaders(token),
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  const text = await res.text();
  if (!res.ok) throw new Error(`atomgit ${method} ${urlPath} -> ${res.status} ${text.slice(0, 300)}`);
  return text ? JSON.parse(text) : null;
}

/** channels release 已存在（镜像仓库不能新建），不存在就直接报人话。 */
async function ensureAtomGitChannelsRelease(token) {
  const base = `/repos/${ATOMGIT.owner}/${ATOMGIT.repo}`;
  try {
    return await atomgitJson("GET", `${base}/releases/tags/channels`, null, token);
  } catch (err) {
    if (!/-> 404/.test(err.message)) throw err;
    throw new Error(
      "AtomGit bitjarvis 没有 channels release。镜像仓库不能新建 release，" +
      "需要在 AtomGit 网页上先建一次 `channels` release（或把仓库转为普通仓库）。",
    );
  }
}

async function atomgitDeleteAsset(token, release, name) {
  const existing = (release.assets || []).find((a) => a.name === name);
  if (!existing || existing.id === undefined) return;
  await atomgitJson(
    "DELETE",
    `/repos/${ATOMGIT.owner}/${ATOMGIT.repo}/releases/channels/attach_files/${existing.id}`,
    null,
    token,
  );
}

async function atomgitUpload(token, name, filePath) {
  const target = await atomgitJson(
    "GET",
    `/repos/${ATOMGIT.owner}/${ATOMGIT.repo}/releases/channels/upload_url?file_name=${encodeURIComponent(name)}`,
    null,
    token,
  );
  const uploadUrl = target.url || target.upload_url || target.href;
  if (!uploadUrl) throw new Error(`atomgit upload_url missing for ${name}`);
  const bytes = fs.readFileSync(filePath);
  const res = await fetch(uploadUrl, {
    method: "PUT",
    headers: {
      "Content-Length": String(bytes.length),
      "Content-Type": "application/octet-stream",
      ...(target.headers || {}),
    },
    body: bytes,
  });
  if (!res.ok) throw new Error(`atomgit upload ${name} -> ${res.status} ${(await res.text()).slice(0, 200)}`);
}

/** 读 AtomGit 货架，只为拿上一列车的 train/serial（历史 train 可能只在 AtomGit）。 */
async function readAtomGitShelf(channel) {
  const res = await fetch(`${ATOMGIT.assetBase}/${channel}.json`, { redirect: "follow" });
  if (!res.ok) return null;
  return res.json();
}

// ── main ───────────────────────────────────────────────────────────────────

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const log = (m) => console.log(`[release-channel] ${m}`);
  const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, "package.json"), "utf8"));
  const shellVersion = pkg.version;
  const outDir = args.out || path.join(ROOT, "dist-channel", args.channel);

  if (!args.key) throw new Error("missing signing key: pass --key <path> or set JARVIS_SIGN_KEY");
  if (!fs.existsSync(args.key)) throw new Error(`signing key not found: ${args.key}`);
  if (!Number.isFinite(args.percent) || args.percent < 0 || args.percent > 100) {
    throw new Error(`--percent must be 0..100 (got ${args.percent})`);
  }
  const token = process.env.GITHUB_TOKEN || process.env.GH_TOKEN;
  if (args.publish && !token) throw new Error("--publish needs GITHUB_TOKEN");
  const atomToken = process.env.ATOMGIT_TOKEN || process.env.GITCODE_TOKEN || null;

  const keyset = loadPinnedKeyset();
  const keyId = resolveKeyId(args.key, keyset);
  log(`shell ${shellVersion}, keyId ${keyId}, channel ${args.channel}`);

  const seeds = loadSeeds({ only: args.only, keyset, log });
  if (args.publish && seeds.length < 4 && !args.allowPartial) {
    throw new Error(`only ${seeds.length} platform seed(s) present; publishing a partial manifest breaks every other platform. `
      + "Use --allow-partial only for self-testing.");
  }
  log(`seeds: ${seeds.map((s) => s.platformArch).join(", ")}`);

  // 上一列车次：发布前从货架取，干跑时允许显式传 --prev-train。
  let prevTrain = args.prevTrain;
  let prevVersion = null;
  if (args.publish || prevTrain === null) {
    const release = await ensureChannelRelease(token || "").catch((err) => {
      if (args.publish) throw err;
      log(`skipping shelf read (${err.message}); assuming empty shelf`);
      return null;
    });
    if (release) {
      const assets = await githubRequest("GET", `/repos/${REPO.owner}/${REPO.repo}/releases/${release.id}/assets?per_page=100`, { token }).catch(() => []);
      const stable = (assets || []).find((a) => a.name === `${args.channel}.json`);
      if (stable) {
        const res = await fetch(stable.browser_download_url);
        const prev = await res.json();
        prevTrain = Math.max(prevTrain ?? -1, prev.train);
        prevVersion = prev.version ?? prev.artifacts?.renderer?.version ?? null;
        log(`shelf github/${args.channel}: train ${prev.train}, version ${prevVersion ?? "?"}`);
      }
    }
    // AtomGit 货架不能不看：主分发源可能比 GitHub 新（历史列车可能只在 AtomGit 上）。
    const atomPrev = await readAtomGitShelf(args.channel).catch(() => null);
    if (atomPrev) {
      if (atomPrev.train > (prevTrain ?? -1)) {
        prevTrain = atomPrev.train;
        prevVersion = atomPrev.version ?? atomPrev.artifacts?.renderer?.version ?? prevVersion;
      }
      log(`shelf atomgit/${args.channel}: train ${atomPrev.train}, version ${atomPrev.version ?? "?"}`);
    }
  }
  const train = (prevTrain === null ? 0 : prevTrain) + 1;
  const seedVersion = seeds[0].manifest.artifacts.renderer.version;
  const contentVersion = nextContentVersion({ shellVersion, prevVersion, seedVersion });
  log(`train ${train}, content version ${contentVersion}`);

  // ── 组装 artifacts：换版本、换路径，字节不动 ──
  const rendererSource = path.join(seeds[0].dir, seeds[0].manifest.artifacts.renderer.path);
  if (!fs.existsSync(rendererSource)) throw new Error(`renderer archive missing: ${rendererSource}`);
  const rendererName = `renderer-${contentVersion}.tar.gz`;
  const rendererSha = sha256File(rendererSource);
  if (rendererSha !== seeds[0].manifest.artifacts.renderer.sha256) {
    throw new Error("renderer archive changed after it was packed; rebuild instead of publishing stale bytes");
  }

  fs.rmSync(outDir, { recursive: true, force: true });
  fs.mkdirSync(outDir, { recursive: true });
  copyArchive(rendererSource, path.join(outDir, rendererName));

  const serverEntries = {};
  for (const seed of seeds) {
    const entry = seed.manifest.artifacts.server?.[seed.platformArch];
    if (!entry) throw new Error(`seed ${seed.platformArch} has no server entry for its own platform`);
    const sourcePath = path.join(seed.dir, entry.path);
    if (!fs.existsSync(sourcePath)) throw new Error(`server archive missing: ${sourcePath}`);
    if (sha256File(sourcePath) !== entry.sha256) {
      throw new Error(`server archive changed after it was packed (${entry.path})`);
    }
    const targetName = `server-${contentVersion}-${seed.platformArch}.tar.gz`;
    copyArchive(sourcePath, path.join(outDir, targetName));
    serverEntries[seed.platformArch] = { version: contentVersion, sha256: entry.sha256, size: entry.size, path: targetName };
  }

  const manifest = {
    schema: 1,
    train,
    channel: args.channel,
    releasedAt: new Date().toISOString(),
    keyId,
    minShell: args.minShell || seeds[0].manifest.minShell,
    contract: { preload: PRELOAD_API_VERSION, serverProtocol: SERVER_PROTOCOL_VERSION },
    urgent: args.urgent,
    rollout: { percent: args.percent, salt: args.salt || `jarvis-${args.channel}` },
    artifacts: {
      renderer: {
        version: contentVersion,
        sha256: rendererSha,
        size: seeds[0].manifest.artifacts.renderer.size,
        path: rendererName,
      },
      server: serverEntries,
    },
    mirrors: [...(atomToken ? [ATOMGIT.assetBase] : []), GITHUB_ASSET_BASE],
  };
  if (args.note) manifest.note = args.note;

  const manifestPath = path.join(outDir, `${args.channel}.json`);
  const manifestBytes = Buffer.from(`${JSON.stringify(manifest, null, 2)}\n`, "utf8");
  fs.writeFileSync(manifestPath, manifestBytes);
  const signature = crypto.sign(null, manifestBytes, crypto.createPrivateKey(fs.readFileSync(args.key, "utf8")));
  fs.writeFileSync(`${manifestPath}.sig`, signature);
  // 自己签、自己验一遍：发布出去的字节必须能被 pinned keyset 验过。
  manifestModule.verifyManifest(fs.readFileSync(manifestPath), fs.readFileSync(`${manifestPath}.sig`), keyset);
  log(`manifest written: ${manifestPath}`);

  if (!args.publish) {
    log("dry run — nothing uploaded. add --publish to ship this train");
    log(`files: ${fs.readdirSync(outDir).join(", ")}`);
    return;
  }

  const release = await ensureChannelRelease(token);
  const archives = fs.readdirSync(outDir).filter((n) => n.endsWith(".tar.gz"));
  // 归档先上，指针后上：客户端看到新 stable.json 时，包必须已经在那儿。
  for (const name of archives) {
    const filePath = path.join(outDir, name);
    await deleteAssetIfExists(token, release.id, name);
    log(`uploading ${name} (${(fs.statSync(filePath).size / 1048576).toFixed(1)} MB)`);
    await uploadAsset(token, release.id, filePath);
  }
  for (const name of [`${args.channel}.json`, `${args.channel}.json.sig`]) {
    await deleteAssetIfExists(token, release.id, name);
    log(`uploading ${name}`);
    await uploadAsset(token, release.id, path.join(outDir, name));
  }

  // AtomGit 主源：同一批字节再上一份，mirrors 第一个地址指向它。
  if (atomToken) {
    const atomRelease = await ensureAtomGitChannelsRelease(atomToken);
    for (const name of archives) {
      await atomgitDeleteAsset(atomToken, atomRelease, name);
      log(`uploading ${name} (atomgit)`);
      await atomgitUpload(atomToken, name, path.join(outDir, name));
    }
    for (const name of [`${args.channel}.json`, `${args.channel}.json.sig`]) {
      await atomgitDeleteAsset(atomToken, atomRelease, name);
      log(`uploading ${name} (atomgit)`);
      await atomgitUpload(atomToken, name, path.join(outDir, name));
    }
  } else {
    log("atomgit: ATOMGIT_TOKEN not set — only GitHub shelf updated");
  }
  log(`published train ${train} (${contentVersion}) at ${(atomToken ? ATOMGIT.assetBase : GITHUB_ASSET_BASE)}/${args.channel}.json`);
}

main().catch((err) => {
  console.error(`[release-channel] FAILED: ${err.message}`);
  process.exit(1);
});
