# 热更操作手册

适用：桌面端 OTA 列车、移动端内容热更（ContentPack）、移动端更新通道。
最后核对：2026-12-21（桌面 `def5397` / 移动端 `d9e0e456`）。

仓库：

```
D:\Code\bitjarvis    桌面端 + 发布脚本 + 内容源 skills2set
D:\Code\mobile       移动端（Android / iOS）+ 内容源 bashism
```

两个平台各有两套仓库，镜像一一对应：

```
GitHub   mengtian999/jarvis     移动端   ↔   AtomGit gcw_KxmcQJPr/jarvis
GitHub   mengtian999/Bitjarvis  桌面端   ↔   AtomGit gcw_KxmcQJPr/bitjarvis
```

四条铁律：

1. **文件先传，清单最后**。客户端看到新清单时，它指的文件必须已经在（清单是唯一的指针）。
2. **清单必须签名**。客户端只信签名，不信来源。双源（AtomGit 主 / GitHub 备）字节必须一致。
3. **AtomGit 仓库不能是镜像仓库（Pull 镜像）**。镜像仓只读，新建 release 会被拒（400 image repository）。
4. **Kotlin / Swift / Dex 代码不进热更**。热更只覆盖数据层（规则表、skills）。要改代码就发版。

---

## 1. 移动端内容热更（ContentPack）

### 1.1 覆盖范围

| 内容 | 来源（本地） | 清单里的路径 |
| --- | --- | --- |
| bashism 规则表 | `D:\Code\mobile\src\shared\bashism\bashism_rules.json` | `bashism/bashism_rules.json` |
| 官方 skills | `D:\Code\bitjarvis\skills2set\<id>\**`（SKILL.md + references/ + scripts/） | `skills/<id>/**` |

代码（Kotlin）不在范围内。

### 1.2 客户端行为（排障先看）

- 入口：`MinisApp.onCreate` → `ContentPack.init(this)`；启动后后台 `syncIfDue`，**24h 最多一次**。
- 清单源：AtomGit jarvis → GitHub jarvis，依次试（清单 + `.sig` 成对拉到才用）。
- 文件源：条目 `url`（AtomGit）→ `mirror`（GitHub）。
- 验签：ECDSA P-256 / `SHA256withECDSA`，公钥硬编码在 `ContentPack.kt` 的 `PUBLIC_KEY_B64`。换钥必须发版。
- 校验：`schema == 1`；`version` 与当前相同直接跳过；`minAppVersion` 高于当前 `BuildConfig.VERSION_NAME` 拒；逐文件 `sha256`；`empty: true` 的条目直接落空文件。
- 落盘：`filesDir/content/<version>.tmp` → 校验通过后 rename 成 `<version>` → 写 `current.json` → 删旧版本目录。
- skills：包激活后 `SkillRepository.importFromContent` 写 DB 行 + `copyTree` 落附属文件。
- 生效时机：**要重启进程**。`BashismDetector` 是 `object`，启动时读一次就缓存。
- 日志：logcat tag `ContentPack`（`content pack activated: <ver>`）。

### 1.3 改内容

- 规则表在 `D:\Code\mobile`，skills 在 `D:\Code\bitjarvis\skills2set`。
- 版本号默认 `${YYYYMMDD}-${bitjarvis HEAD 短 sha}`。**只改 mobile 的规则表时 bitjarvis HEAD 不变 → 版本号不变 → 客户端会跳过**。显式传 `--version`，或在 bitjarvis 里也有改动。
- `minAppVersion` 默认 `0.0.6`，用 `--min-app` 改。

### 1.4 发布步骤

干跑（只生成 `dist-content/`，不上传）：

```powershell
cd D:\Code\bitjarvis
node scripts/release-content.mjs --key C:\Users\mt\.jarvis\keys\mobile-content\content-sign-ec256.key
```

看 `dist-content\mobile-content.json`：版本、skills 列表、每条的 `url`/`mirror`、`empty` 标记、`minAppVersion`。

正式发布：

```powershell
$env:GITHUB_TOKEN = "<fine-grained PAT>"
$env:ATOMGIT_TOKEN = "<AtomGit token>"
node scripts/release-content.mjs --key C:\Users\mt\.jarvis\keys\mobile-content\content-sign-ec256.key --publish
```

脚本内部顺序（不要手动拆）：

1. GitHub `mengtian999/jarvis` 的 `content` release：传文件（内容寻址名 `<sha16>-<basename>`，已存在跳过）。
2. AtomGit `gcw_KxmcQJPr/jarvis` 的 `content` release：确保 release 存在，传缺的文件。
3. GitHub 覆盖 `mobile-content.json` + `.sig`。
4. AtomGit 覆盖 `mobile-content.json` + `.sig`（先删旧同名，再传）。
5. AtomGit 回读校验：逐个下载比对 `size` / `sha256`，缺的自动补传，最多 3 轮。

成功输出应包含：

```
github:  <n> uploaded, <m> already present
atomgit: <n> uploaded, <m> already present
atomgit: verified all assets
published content <version> (N files)
```

空文件（size 0）不上传（GitHub 拒收 0 字节 asset），清单里写 `"empty": true`，客户端直接写空文件。

### 1.5 验证

- 发布脚本已做回读校验；要手工验，拉两个源的 `mobile-content.json` + `.sig` 验签，再抽查或全量比对 sha256。
- 真机：

```powershell
adb logcat -s ContentPack
# 看 "content pack activated: <ver>"，然后杀进程重开确认 "content pack: <ver>"
```

- 当前线上版本：`20261221-7a85cb1`（AtomGit / GitHub 两个 jarvis `content` release，32 assets：30 文件 + 清单 + 签名）。

### 1.6 回滚

- 内容回滚 = 把旧内容重新发一版。版本号不同就生效（客户端没有单调 gate，只比较"是否等于当前"）。
- **不能用同一个 version 改字节**：客户端看到 version 相同直接跳过。
- 本机要强制回退 assets：删掉 App 的 `filesDir/content/` 目录，重启。

### 1.7 已知坑

- **AtomGit 镜像仓库**：`jarvis` 曾是 Pull 镜像仓，POST release 一律 400 `image repository`。已在 AtomGit 项目设置 → 仓库镜像 删掉 Pull；别再打开。
- **AtomGit PUT 成功但附件没挂上**：OBS 回调会丢（首发时丢了最后 6 个）。所以脚本有回读校验 + 补传，别只看 `uploaded` 计数。
- **AtomGit API 匿名会被限流/401**：所有调用都带 token。
- **GitHub 0 字节 asset 拒收**：用 `empty` 标记。
- **客户端不生效**：检查 24h 节流（`content_pack.last_check_at`）、version 是否相同、`minAppVersion`、进程有没有重启。
- **GitHub 下载本机经常超时**：API（`api.github.com`）正常；清单/文件优先 AtomGit。

---

## 2. 桌面端 OTA 列车（channels）

### 2.1 机制

客户端：`shared/artifact-core/ota-core.cjs`（核心）+ `desktop/src/shared/artifact-ota.cjs`（壳）。

- 检查时机：启动后 30s 首次，之后 24h 一次。
- 清单源：`channels/<channel>.json`，AtomGit bitjarvis 优先 → GitHub Bitjarvis 回退；各自 ETag。
- 验签：Ed25519，`pinned-keyset.json`；签名和 schema 校验在 `verifyManifest` 里一步做完。
- Gate 顺序（任何一个不过就短路）：
  1. channel 字段必须等于请求的 channel
  2. train 必须严格大于当前（`checkOnce` 把不大于当 up-to-date，不报错）
  3. 内容对账：本平台 server + renderer 的 sha256 与 current 指针完全一致，或 version 相同 → up-to-date
  4. `minShell`
  5. `contract.preload`（壳的 preload API 版本）
  6. rollout 桶：`sha256(rolloutId + salt) % 100 < percent`，`rolloutId` 是每安装随机 UUID
  7. quarantine（被拉黑的 train 永不自动重试）
- outcome：`not-modified` / `up-to-date` / `available` / `minshell-blocked` / `rollout-excluded` / `quarantined` / `error`。
- 下载 / 应用：**只有用户点更新才下载**（`downloadAndApplyArtifacts`），按 `manifest.mirrors` 依次下，逐包 sha256；server 先、renderer 后；写 `next` 指针；**下次启动** promote 到 `current`，`previous` 留底。
- 失败保护：连续 3 次启动失败 → `demoteToPrevious` + 写 `quarantine.json` 拉黑该 train。
- 状态文件（都在 `JARVIS_HOME\artifacts\`）：
  - `pointers\stable.{current,previous,next}.json`
  - `quarantine.json`
  - `ota-state.json`（ETag / 最近检查结果）
- 内容版本：`${shellVersion}.${serial}`，如 `0.0.6.1`；同一壳版本 serial 递增，壳版本变了归 1。

### 2.2 发布前准备

- 4 平台 seed 齐全（缺平台会导致该平台客户端拿不到自己的 server 包，直接报 `manifest missing needed kind(s)`）：

```
dist-server-artifact\win32-x64\seed-train-win32-x64.json (+ .sig)
dist-server-artifact\mac-x64\seed-train-darwin-x64.json (+ .sig)
dist-server-artifact\mac-arm64\seed-train-darwin-arm64.json (+ .sig)
dist-server-artifact\linux-x64\seed-train-linux-x64.json (+ .sig)
```

- Windows 能在本机 `npm run build:server` 出；darwin / linux 走 GitHub Actions `Seed kit` 工作流（`ci/seed-kit` 分支或手动触发），产物挂到 release `ci-seed-kit`：

```
seed-kit-darwin-arm64.tar.gz （解到 dist-server-artifact/，解出 mac-arm64/）
seed-kit-darwin-x64.tar.gz   （解出 mac-x64/）
seed-kit-linux-x64.tar.gz    （解出 linux-x64/）
```

  本地取用：

```powershell
$env:GITHUB_TOKEN = "<fine-grained PAT>"
node -e "..."   # 或直接 curl 带 Accept: application/octet-stream 拉 release asset
tar -xzf seed-kit-darwin-arm64.tar.gz -C dist-server-artifact
```

- 签名钥：`JARVIS_SIGN_KEY` 或 `--key`。本机 dev 钥：

```
C:\Users\mt\.jarvis\keys\artifact-signing\jarvis-sign-2026f00ae9.key   (keyId 2026f00ae9)
```

  keyId 必须已在 `shared/artifact-core/pinned-keyset.json`，否则脚本直接拒绝。正式列车用生产钥 `2026b7eb63`（私钥不在本机）。

### 2.3 发布步骤

干跑（组装 `dist-channel\<channel>\`，自动验 seed 签名与归档 sha256）：

```powershell
cd D:\Code\bitjarvis
$env:JARVIS_SIGN_KEY = "C:\Users\mt\.jarvis\keys\artifact-signing\jarvis-sign-2026f00ae9.key"
node scripts/release-channel.mjs            # 或 npm run release:channel
```

正式发布（灰度 `--percent`，0..100）：

```powershell
$env:GITHUB_TOKEN = "<fine-grained PAT>"
$env:ATOMGIT_TOKEN = "<AtomGit token>"
node scripts/release-channel.mjs --publish --percent 5   # 或 npm run release:channel:publish
```

- 常见参数：`--channel stable|beta`、`--percent N`、`--salt`、`--min-shell`、`--urgent`、`--only <platform-arch>`、`--allow-partial`（仅自测）、`--note`、`--prev-train`。
- 上传内容：先归档（`renderer-<ver>.tar.gz`、`server-<ver>-<platform>.tar.gz`），最后覆盖 `stable.json` + `stable.json.sig`。设了 `ATOMGIT_TOKEN` 就同时上 AtomGit `bitjarvis` 的 `channels` release，并把 `mirrors` 写成 `[AtomGit, GitHub]`。
- 脚本会读 **两个货架**（GitHub + AtomGit）取最大 train：train = max + 1，serial 续号；不能回退 train。
- 存档在 `dist-channel\` 和 `dist-content\`，已被 `.gitignore`。

**放量**：用更大 `--percent` 再发一列车（train+1）。已经装上的用户内容 sha 一致 → 判 up-to-date，不会重装。

**止血**：`--percent 0` 发一列车（所有人 rollout-excluded），或修好后再发新列车。

**同步到 AtomGit**（主分发源）：GitHub Actions 手动跑 `Sync release to AtomGit`（`workflow_dispatch`，tag 填 `channels`），或本地：

```powershell
$env:GITHUB_TOKEN=...; $env:ATOMGIT_TOKEN=...
node scripts/mirror-release-to-atomgit.mjs --tag channels
```

注意：

- AtomGit `bitjarvis` 目前仍是 Pull 镜像仓库，不能新建 release/tag；`channels` release 已存在，往已有 release 传附件可以（12-11 的 train 1 就是这么上的）。
- `release-channel.mjs` 生成的 `mirrors` 只有 GitHub 地址；国内下载走 AtomGit 需要 mirrors 指向 AtomGit（现有 train 1 是 `publish-local-atomgit.mjs` 发的，mirrors 先 AtomGit 后 GitHub，且只支持 win32-x64）。

### 2.4 验证

- 干跑输出里 `manifest written` 后脚本已自签自验一遍。
- 检查 `dist-channel\stable\stable.json`：`train` 递增、`channel` 对、`rollout.percent`、`minShell`、`contract.preload`、`artifacts.server` 四个平台都在、`mirrors` 可达。
- 客户端可看 `ota-state.json` 的 `outcome`。

### 2.5 回滚

- 客户端自动：crash-loop（连续 3 次）→ `current` 回到 `previous`，该 train 进 `quarantine.json`。
- 本机手工：把 `JARVIS_HOME\artifacts\pointers\stable.current.json` 改回 `previous` 的内容；或删掉 `quarantine.json` 里对应条目让该 train 可重试。
- 远端只能前进：`train` 必须比客户端当前大，**不能把 `stable.json` 指回旧 train**。回滚 = 修好后发新列车。

### 2.6 已知坑

- seed 不足 4 平台会被拒（`--allow-partial` 只给自测）。
- 壳版本变了 serial 归 1，四段版本号规则别改。
- 一列车上传量很大：renderer ~81 MB + server ~173 MB × 平台数；AtomGit OBS 对境外链路限速，GitHub 上传走 `uploads.github.com`。
- `quarantined` 后同一 train 永远不会再被应用，只能发新 train。
- 发完列车忘了同步 AtomGit / 忘了覆盖 GitHub `channels` 上的 `stable.json.sig` → 客户端验签失败或看不到更新。

---

## 3. 客户端更新通道（Android APK / macOS / iOS）

### 3.1 Android APK

| 渠道 | 包 | 更新方式 | 代码入口 |
| --- | --- | --- | --- |
| 官网 / GitHub / Gitee | `full` flavor | 应用内下载 APK 自更新（`UpdateChecker` 三源：AtomGit → GitHub → Gitee；`WifiUpdateScheduler` 仅 Wi-Fi 预下载） | `Settings → About → 检查更新` → `CheckUpdateSection` |
| Google Play | `play` flavor | Play In-App Updates（IMMEDIATE），商店下载安装 | 同上入口，按 `Capabilities.storeBuild` 分流 |

`play` 包由 `src/play/AndroidManifest.xml` 和 `Capabilities.kt` 关掉：自更新、无障碍、悬浮窗、全盘文件、Shizuku、通知监听、联系人、日历、定位、精确闹钟、电池豁免。

发 APK（非热更）：

1. bump `src/android/app/build.gradle.kts` 的 `versionCode` / `versionName`。
2. 官网包：`fullRelease` 构建 → GitHub release `vX.Y.Z` → workflow 同步到 AtomGit `jarvis` / Gitee。
3. Play 包：`playRelease` 构建后传 Play Console。
4. 已知：`UpdateChecker` 的 AtomGit 源走 `api.atomgit.com` 匿名拉 releases 会被 401/429，实际回退 GitHub / Gitee。

### 3.2 macOS

和 Windows 共用同一个桌面壳、同一条列车。壳更新走 electron-updater（GitHub `mengtian999/Bitjarvis`）；内容热更需要 `darwin-x64` + `darwin-arm64` 两个 seed（见 2.2），缺了 Mac 客户端会报 `manifest missing needed kind(s)`。

列车 2（`0.0.6.1`）起四个平台都在：`win32-x64 / darwin-x64 / darwin-arm64 / linux-x64`。

### 3.3 iOS

iOS 是原生 App，`src/ios/Agent/Update/ContentPack.swift` 是和 Android 同一份清单、同一把 ECDSA P-256 公钥的 Swift 实现：

- 清单源：AtomGit jarvis → GitHub jarvis；文件 `url` → `mirror` 回退
- 验签：CryptoKit `P256.Signing`（DER 签名，与 `SHA256withECDSA` 一致）
- 落盘：`Library/MinisChat/content/<version>/` + `current.json`；24h 一次，前台触发
- skills：`SkillStore.importSkill` + 把附属文件拷到 `skillDirectoryURL(for:)`
- 读取：`BashismDetector` 先读热更目录，没有回退 bundle

政策边界（写死在 `isAllowedForIOS`）：

- `scripts/` 目录、`.py/.sh/.mjs/.tgz/.zip/...` 一律跳过
- 只下发 markdown / json / html 这类数据；Apple 2.5.2 不许下载可执行代码

iOS 的壳更新只能走 App Store；编译验证用 workflow `iOS compile check`（模拟器构建，不签名，push 到 `ci/ios-check` 触发）。

---

## 4. 凭证与密钥

| 用途 | 位置 |
| --- | --- |
| GitHub 发布 | `GITHUB_TOKEN`（fine-grained PAT，目标仓库 Contents 读+写） |
| AtomGit 发布 | `ATOMGIT_TOKEN` |
| 桌面列车签名（dev） | `C:\Users\mt\.jarvis\keys\artifact-signing\jarvis-sign-2026f00ae9.key`（keyId `2026f00ae9`） |
| 桌面列车签名（生产） | keyId `2026b7eb63`，私钥不在本机 |
| 内容包签名（生产） | `C:\Users\mt\.jarvis\keys\mobile-content\content-sign-ec256.key` |
| 内容包公钥 | 硬编码 `ContentPack.kt` `PUBLIC_KEY_B64` = `MFkwEwYHKoZIzj0CAQYIKoZIzj0DAQcDQgAEsJz2Z6tyTCjp6e1VEiqE7GdSfqq5FDGunxNUcziK672HZxJxixSYthOAHE79kZGCc0yeBAGB4wUH0li6vT1/Kw==` |

密钥不进库，不进代码。

---

## 5. 故障速查

| 症状 | 原因 | 处理 |
| --- | --- | --- |
| AtomGit 400 `image repository` | 仓库是 Pull 镜像仓 | 项目设置 → 仓库镜像 → 删除 Pull；或改用已存在的 release |
| AtomGit 上传后下载 404 | OBS 回调丢包 | 重跑脚本（自动回读校验补传） |
| AtomGit 429 / 401 | 匿名限流 / 需认证 | 带 `ATOMGIT_TOKEN` |
| 内容发布后客户端没变化 | 24h 节流 / version 相同 / minAppVersion / 没重启/没触发同步 | 对应检查；`--version` 换号重发 |
| 桌面检查报 `minshell-blocked` | 壳版本低于 `minShell` 或 `contract.preload` 不够 | 先升壳（装安装包） |
| `rollout-excluded` | 不在灰度桶 | 放量重发新列车 |
| `quarantined` | 该 train 曾 crash-loop 被拉黑 | 发新 train；本机可删 quarantine 条目 |
| 发布列车失败 "only N platform seed(s)" | seed 不满 4 平台 | 补齐 seed；`--allow-partial` 仅自测 |
| Mac 客户端报 `manifest missing needed kind(s): server(darwin-arm64)` | 列车缺 darwin seed | 跑 `Seed kit` 工作流，解到 dist-server-artifact 后重发列车 |
| macOS runner 排队被取消（`not acquired by Runner`） | GitHub 托管 mac 机容量紧张 | 重推 `ci/seed-kit` / `ci/ios-check` 重试；或错峰 |
| GitHub 资产下载超时 | 境内直连 github.com 不稳 | 用 AtomGit 源 / 走 API（`Accept: application/octet-stream`） |

---

## 6. 一页检查单

**内容包发布**

- [ ] 改了 `bashism_rules.json` 或 `skills2set/`，且版本号会变（或传 `--version`）
- [ ] 干跑看清单：version / minAppVersion / url / mirror
- [ ] `--publish` 后输出 `atomgit: verified all assets`
- [ ] 两个源清单 + 签名都能下载、验签通过

**桌面列车发布**

- [ ] 4 平台 seed 齐（win32-x64 / darwin-x64 / darwin-arm64 / linux-x64），`npm run verify:seed-kit` 过（或 `release-channel.mjs` 干跑过）
- [ ] 干跑看 `train` / 内容版本 / `percent` / `minShell`
- [ ] `--publish` 后两个源（GitHub + AtomGit）的 `channels/stable.json` + `.sig` 都是新的
- [ ] 验签通过，`mirrors` 第一个是 AtomGit，归档大小与清单一致
- [ ] 灰度 → 观察 → 放量（再发一列车）

**iOS**

- [ ] 改了 `ContentPack.swift` 后用 `iOS compile check` 编译验证
- [ ] 客户端日志 tag `ContentPack` 能看到版本/拒绝原因
