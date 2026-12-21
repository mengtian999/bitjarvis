#!/usr/bin/env node
/**
 * scripts/release-content.mjs
 *
 * 发布移动端内容热更清单（ContentPack 的发布端）。
 *
 * 内容不是"打包上传"，而是直接引用仓库里固定 commit 的 raw 文件：
 * 清单记录每个文件的 sha256 + 完整 URL，客户端按清单逐个拉。好处是
 * 发布动作只上传两个小文件（清单 + 签名），文件本身跟着 git 走，
 * 内容变了 commit 就变了，天然不可变。
 *
 * 覆盖范围（第一期）：
 *   shared/bashism/bashism_rules.json   → bashism/bashism_rules.json
 *   skills2set/<id>/**                  → skills/<id>/**
 *
 * 用法：
 *   node scripts/release-content.mjs                        # 生成到 dist-content/
 *   node scripts/release-content.mjs --publish               # 上传 GitHub content release
 *   node scripts/release-content.mjs --publish --min-app 0.0.6
 *
 * 密钥：--key 或 JARVIS_CONTENT_SIGN_KEY。
 *       生产私钥在 C:\Users\mt\.jarvis\keys\mobile-content\content-sign-ec256.key
 *       对应公钥硬编码在 ContentPack.kt 的 PUBLIC_KEY_B64，换钥必须同时改两边。
 */
import crypto from "node:crypto";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import https from "node:https";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
// 内容包是移动端的：GitHub 和 AtomGit 都挂移动端仓库（jarvis）。
const REPO = { owner: "mengtian999", repo: "jarvis" };
const TAG = "content";
const GITHUB_ASSET_BASE = `https://github.com/${REPO.owner}/${REPO.repo}/releases/download/${TAG}`;

/**
 * AtomGit 是主分发源。境内直连 github.com 经常超时，桌面端的 OTA 列车
 * 一直把它放前面，移动端内容走同一条路。
 *
 * 两个平台各自的仓库：
 *   GitHub  mengtian999/jarvis      = 移动端，mengtian999/Bitjarvis = 桌面端
 *   AtomGit gcw_KxmcQJPr/jarvis     = 移动端，gcw_KxmcQJPr/bitjarvis = 桌面端
 * 内容包属于移动端，两边都挂 jarvis。
 */
const ATOMGIT = {
  owner: "gcw_KxmcQJPr",
  // 移动端仓库（桌面端是 bitjarvis）。内容包跟移动端走。
  repo: "jarvis",
  api: "https://api.atomgit.com/api/v5",
  assetBase: `https://atomgit.com/gcw_KxmcQJPr/jarvis/releases/download/${TAG}`,
};

/**
 * 内容来源。规则表的权威副本在移动端仓库（Android / iOS 构建都从
 * src/shared/bashism 复制），skills 在桌面仓库的 skills2set。
 */
const BASHISM_DIR = path.resolve(ROOT, "../mobile/src/shared/bashism");
const SKILLS_DIR = path.join(ROOT, "skills2set");

const FILE_MAP = [
  { from: path.join(BASHISM_DIR, "bashism_rules.json"), to: "bashism/bashism_rules.json" },
];

function parseArgs(argv) {
  const out = {
    key: process.env.JARVIS_CONTENT_SIGN_KEY || null,
    version: null,
    commit: null,
    minApp: "0.0.6",
    publish: false,
    out: null,
  };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    const take = () => argv[++i];
    switch (arg) {
      case "--key": out.key = take(); break;
      case "--version": out.version = take(); break;
      case "--commit": out.commit = take(); break;
      case "--min-app": out.minApp = take(); break;
      case "--publish": out.publish = true; break;
      case "--out": out.out = take(); break;
      default: throw new Error(`release-content: unknown argument ${arg}`);
    }
  }
  return out;
}

function sha256(buf) {
  return crypto.createHash("sha256").update(buf).digest("hex");
}

function walk(dir) {
  const out = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...walk(full));
    else out.push(full);
  }
  return out;
}

/** SKILL.md 的 frontmatter：只取 name / description / version，够写清单了。 */
function readSkillFrontmatter(filePath) {
  const text = fs.readFileSync(filePath, "utf8");
  const match = /^---\r?\n([\s\S]*?)\r?\n---/.exec(text);
  const meta = {};
  if (!match) return meta;
  for (const line of match[1].split(/\r?\n/)) {
    const kv = /^(name|description|version)\s*:\s*(.+)$/.exec(line.trim());
    if (!kv) continue;
    meta[kv[1]] = kv[2].replace(/^["']|["']$/g, "").trim();
  }
  return meta;
}

function githubRequest(method, urlPath, { token, body, contentType, contentLength } = {}) {
  return new Promise((resolve, reject) => {
    const req = https.request({
      method,
      hostname: "api.github.com",
      path: urlPath,
      headers: {
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
        Accept: "application/vnd.github+json",
        "User-Agent": "jarvis-release-content",
        ...(contentType ? { "Content-Type": contentType } : {}),
        ...(contentLength ? { "Content-Length": contentLength } : {}),
      },
    }, (res) => {
      const chunks = [];
      res.on("data", (c) => chunks.push(c));
      res.on("end", () => {
        const text = Buffer.concat(chunks).toString("utf8");
        if (res.statusCode >= 200 && res.statusCode < 300) resolve(text ? JSON.parse(text) : null);
        else reject(new Error(`github ${method} ${urlPath} -> ${res.statusCode} ${text.slice(0, 300)}`));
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

async function ensureContentRelease(token) {
  try {
    return await githubRequest("GET", `/repos/${REPO.owner}/${REPO.repo}/releases/tags/${TAG}`, { token });
  } catch (err) {
    if (!/-> 404/.test(err.message)) throw err;
    return githubRequest("POST", `/repos/${REPO.owner}/${REPO.repo}/releases`, {
      token,
      body: JSON.stringify({
        tag_name: TAG,
        name: TAG,
        body: "Mobile content pack. mobile-content.json / .sig are overwritten in place.",
        prerelease: true,
        draft: false,
      }),
      contentType: "application/json",
    });
  }
}

function uploadAsset(token, releaseId, filePath, name = path.basename(filePath)) {
  return new Promise((resolve, reject) => {
    const stat = fs.statSync(filePath);
    const req = https.request({
      method: "POST",
      hostname: "uploads.github.com",
      path: `/repos/${REPO.owner}/${REPO.repo}/releases/${releaseId}/assets?name=${encodeURIComponent(name)}`,
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: "application/vnd.github+json",
        "User-Agent": "jarvis-release-content",
        "Content-Type": "application/octet-stream",
        "Content-Length": stat.size,
      },
    }, (res) => {
      const chunks = [];
      res.on("data", (c) => chunks.push(c));
      res.on("end", () => {
        const text = Buffer.concat(chunks).toString("utf8");
        if (res.statusCode >= 200 && res.statusCode < 300) resolve(JSON.parse(text));
        else reject(new Error(`upload ${name} -> ${res.statusCode} ${text.slice(0, 300)}`));
      });
    });
    req.on("error", reject);
    fs.createReadStream(filePath).pipe(req);
  });
}

async function deleteAssetIfExists(token, releaseId, name) {
  const assets = await githubRequest("GET", `/repos/${REPO.owner}/${REPO.repo}/releases/${releaseId}/assets?per_page=100`, { token });
  const hit = (assets || []).find((a) => a.name === name);
  if (hit) await githubRequest("DELETE", `/repos/${REPO.owner}/${REPO.repo}/releases/assets/${hit.id}`, { token });
}

// ── AtomGit（主分发源）─────────────────────────────────────────────────────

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

async function ensureAtomGitRelease(token) {
  const base = `/repos/${ATOMGIT.owner}/${ATOMGIT.repo}`;
  try {
    return await atomgitJson("GET", `${base}/releases/tags/${TAG}`, null, token);
  } catch (err) {
    if (!/-> 404/.test(err.message)) throw err;
    return atomgitJson("POST", `${base}/releases`, {
      tag_name: TAG,
      name: TAG,
      body: "Mobile content pack. mobile-content.json / .sig are overwritten in place.",
      draft: false,
      prerelease: true,
    }, token);
  }
}

async function atomgitUpload(token, assetName, filePath) {
  const target = await atomgitJson(
    "GET",
    `/repos/${ATOMGIT.owner}/${ATOMGIT.repo}/releases/${TAG}/upload_url?file_name=${encodeURIComponent(assetName)}`,
    null,
    token,
  );
  const uploadUrl = target.url || target.upload_url || target.href;
  if (!uploadUrl) throw new Error(`atomgit upload_url missing for ${assetName}`);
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
  if (!res.ok) throw new Error(`atomgit upload ${assetName} -> ${res.status} ${(await res.text()).slice(0, 200)}`);
}

/** 可变的指针文件（清单/签名）：先删旧再传，否则同名会被拒。 */
async function atomgitReplace(token, assetName, filePath, release) {
  const existing = (release.assets || []).find((a) => a.name === assetName);
  if (existing && existing.id !== undefined) {
    await atomgitJson(
      "DELETE",
      `/repos/${ATOMGIT.owner}/${ATOMGIT.repo}/releases/${TAG}/attach_files/${existing.id}`,
      null,
      token,
    );
  }
  await atomgitUpload(token, assetName, filePath);
}

/**
 * 回读验证。AtomGit 的 OBS 回调偶尔丢：PUT 返回 success，附件却没挂上
 * （第一次发 content 时最后 6 个就丢了，直接 404）。
 * 所以传完必须逐个下载校验，缺的补传。
 */
async function atomgitVerifyAsset(assetName, expected) {
  const res = await fetch(`${ATOMGIT.assetBase}/${assetName}`, { redirect: "follow" });
  if (!res.ok) return false;
  const buf = Buffer.from(await res.arrayBuffer());
  if (expected.size !== undefined && buf.length !== expected.size) return false;
  if (expected.sha256 && sha256(buf) !== expected.sha256) return false;
  return true;
}

async function atomgitRepair(token, items, release, log) {
  for (let pass = 1; pass <= 3; pass += 1) {
    const missing = [];
    for (const item of items) {
      if (await atomgitVerifyAsset(item.name, item)) continue;
      missing.push(item);
    }
    if (missing.length === 0) return;
    log(`atomgit verify pass ${pass}: ${missing.length} missing, re-uploading`);
    for (const item of missing) {
      if (item.name.startsWith("mobile-content.json")) {
        await atomgitReplace(token, item.name, item.source, release);
      } else {
        await atomgitUpload(token, item.name, item.source);
      }
    }
    await new Promise((resolve) => setTimeout(resolve, 1000));
  }
  throw new Error("atomgit assets still incomplete after 3 repair passes");
}

function collectFiles() {
  const files = {};

  for (const entry of FILE_MAP) {
    if (!fs.existsSync(entry.from)) throw new Error(`missing content source: ${entry.from}`);
    files[entry.to] = describeFile(fs.readFileSync(entry.from), entry.from);
  }

  const skills = [];
  if (fs.existsSync(SKILLS_DIR)) {
    for (const dirName of fs.readdirSync(SKILLS_DIR)) {
      const dir = path.join(SKILLS_DIR, dirName);
      if (!fs.statSync(dir).isDirectory()) continue;
      const mdPath = path.join(dir, "SKILL.md");
      if (!fs.existsSync(mdPath)) continue;

      for (const full of walk(dir)) {
        const rel = path.relative(dir, full).split(path.sep).join("/");
        files[`skills/${dirName}/${rel}`] = describeFile(fs.readFileSync(full), full);
      }

      const meta = readSkillFrontmatter(mdPath);
      skills.push({
        id: dirName,
        name: meta.name || dirName,
        // 大多数 SKILL.md 没有 version 字段；用内容 hash 当版本，改一个字就变。
        version: meta.version || sha256(fs.readFileSync(mdPath)).slice(0, 8),
        description: meta.description || "",
        sourceUrl: `https://github.com/${REPO.owner}/${REPO.repo}/tree/main/${SKILLS_DIR}/${dirName}`,
      });
    }
  }

  return { files, skills };
}

/**
 * 内容寻址的 asset 名：同一字节永远叫同一个名字，重复发布只需跳过。
 * 前缀是 sha256 前 16 位，后缀保留原文件名（下载时人是能看懂的）。
 */
function assetName(bytes, filePath) {
  const base = path.basename(filePath).replace(/[^A-Za-z0-9._-]/g, "_");
  return `${sha256(bytes).slice(0, 16)}-${base}`;
}

/**
 * 单个文件的清单条目。空文件不上传（GitHub 拒绝 size 0 的 asset），
 * 改成清单里打 empty 标记，客户端直接落一个空文件。
 */
function describeFile(bytes, sourcePath) {
  if (bytes.length === 0) {
    return { sha256: sha256(bytes), size: 0, empty: true, asset: null, source: sourcePath };
  }
  const name = assetName(bytes, sourcePath);
  return {
    sha256: sha256(bytes),
    size: bytes.length,
    // 主源 AtomGit，备源 GitHub。客户端先试 url，不行换 mirror。
    url: `${ATOMGIT.assetBase}/${name}`,
    mirror: `${GITHUB_ASSET_BASE}/${name}`,
    asset: name,
    source: sourcePath,
  };
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const log = (m) => console.log(`[release-content] ${m}`);

  if (!args.key) throw new Error("missing signing key: --key <path> or JARVIS_CONTENT_SIGN_KEY");
  if (!fs.existsSync(args.key)) throw new Error(`signing key not found: ${args.key}`);

  const commit = args.commit || execFileSync("git", ["rev-parse", "HEAD"], { cwd: ROOT }).toString().trim();
  const shortCommit = commit.slice(0, 7);
  const version = args.version || `${new Date().toISOString().slice(0, 10).replace(/-/g, "")}-${shortCommit}`;
  const outDir = args.out || path.join(ROOT, "dist-content");

  const { files, skills } = collectFiles();
  const totalBytes = Object.values(files).reduce((sum, f) => sum + f.size, 0);
  log(`version ${version} (source commit ${shortCommit})`);
  log(`files ${Object.keys(files).length} (${(totalBytes / 1024).toFixed(1)} KB), skills ${skills.length}`);

  // 清单里不能出现本地路径：只留客户端需要的字段。
  const manifestFiles = {};
  for (const [target, entry] of Object.entries(files)) {
    manifestFiles[target] = entry.empty
      ? { sha256: entry.sha256, size: 0, empty: true }
      : { sha256: entry.sha256, size: entry.size, url: entry.url, mirror: entry.mirror };
  }

  const manifest = {
    schema: 1,
    version,
    releasedAt: new Date().toISOString(),
    minAppVersion: args.minApp,
    files: manifestFiles,
    skills,
  };

  fs.rmSync(outDir, { recursive: true, force: true });
  fs.mkdirSync(outDir, { recursive: true });
  const manifestPath = path.join(outDir, "mobile-content.json");
  const bytes = Buffer.from(`${JSON.stringify(manifest, null, 2)}\n`, "utf8");
  fs.writeFileSync(manifestPath, bytes);

  const signature = crypto.sign("sha256", bytes, crypto.createPrivateKey(fs.readFileSync(args.key, "utf8")));
  fs.writeFileSync(`${manifestPath}.sig`, signature);

  // 自签自验：客户端只会认这把钥，签错了宁可现在失败。
  const publicKey = crypto.createPublicKey(fs.readFileSync(args.key, "utf8"));
  if (!crypto.verify("sha256", bytes, publicKey, signature)) {
    throw new Error("self-verification failed — wrong key or corrupt signature");
  }
  log(`manifest written: ${manifestPath}`);
  for (const skill of skills) log(`  skill ${skill.id} v${skill.version}`);

  if (!args.publish) {
    log("dry run — nothing uploaded. add --publish to ship this content");
    return;
  }

  const token = process.env.GITHUB_TOKEN || process.env.GH_TOKEN;
  if (!token) throw new Error("--publish needs GITHUB_TOKEN");
  const atomToken = process.env.ATOMGIT_TOKEN || process.env.GITCODE_TOKEN || null;

  const pending = new Map();
  for (const entry of Object.values(files)) {
    if (!entry.asset) continue;
    pending.set(entry.asset, entry.source);
  }

  // ① GitHub：备份源，也是 AtomGit 拉不到时唯一退路。
  const release = await ensureContentRelease(token);
  const existingAssets = await githubRequest(
    "GET", `/repos/${REPO.owner}/${REPO.repo}/releases/${release.id}/assets?per_page=100`, { token },
  );
  const existing = new Set((existingAssets || []).map((a) => a.name));
  let ghUploaded = 0;
  for (const [name, source] of pending) {
    if (existing.has(name)) continue;
    await uploadAsset(token, release.id, source, name);
    ghUploaded += 1;
  }
  log(`github: ${ghUploaded} uploaded, ${pending.size - ghUploaded} already present`);

  // ② AtomGit：主分发源。没有 token 就跳过，客户端会回退 GitHub。
  let atomRelease = null;
  if (!atomToken) {
    log("atomgit: ATOMGIT_TOKEN not set — skipped (clients will fall back to GitHub)");
  } else {
    atomRelease = await ensureAtomGitRelease(atomToken);
    const have = new Set((atomRelease.assets || []).filter((a) => !a.type || a.type === "attach").map((a) => a.name));
    let atomUploaded = 0;
    for (const [name, source] of pending) {
      if (have.has(name)) continue;
      await atomgitUpload(atomToken, name, source);
      atomUploaded += 1;
    }
    log(`atomgit: ${atomUploaded} uploaded, ${pending.size - atomUploaded} already present`);
  }

  // ③ 清单最后上：两个源都要先看到文件、再看到清单。
  for (const name of ["mobile-content.json", "mobile-content.json.sig"]) {
    await deleteAssetIfExists(token, release.id, name);
    log(`uploading ${name} (github)`);
    await uploadAsset(token, release.id, path.join(outDir, name));
  }
  if (atomRelease) {
    for (const name of ["mobile-content.json", "mobile-content.json.sig"]) {
      log(`uploading ${name} (atomgit)`);
      await atomgitReplace(atomToken, name, path.join(outDir, name), atomRelease);
    }
    // 回读校验：缺什么补什么。清单先验，确保它指的文件全都在。
    const verifyItems = [
      ...Object.values(files)
        .filter((entry) => entry.asset)
        .map((entry) => ({ name: entry.asset, source: entry.source, sha256: entry.sha256, size: entry.size })),
      { name: "mobile-content.json", source: path.join(outDir, "mobile-content.json") },
      { name: "mobile-content.json.sig", source: path.join(outDir, "mobile-content.json.sig") },
    ];
    await atomgitRepair(atomToken, verifyItems, atomRelease, log);
    log("atomgit: verified all assets");
  }
  log(`published content ${version} (${Object.keys(files).length} files)`);
}

main().catch((err) => {
  console.error(`[release-content] FAILED: ${err.message}`);
  process.exit(1);
});
