# BitJarvis 体验优化技术实施方案

> 范围：Windows 启动提速（模块 A）／首启零配置（模块 B）／IM 认证错误提示（模块 C）
> 版本：v1.0 ｜ 日期：2026-11-19 ｜ 基线：main 分支（v0.0.4）
> 前置文档：`docs/SIZE_AND_STARTUP_OPT.md` v1.2（A 组启动优化已落地项不在本方案重复）
> 工作量分级：S（单文件级改动）／M（跨 2~5 文件）／L（跨层改动）。不给时间承诺，按 PR 独立验收。

---

## §0 总览

| 模块 | 目标 | 关键指标 | 里程碑 |
|---|---|---|---|
| A. Windows 启动提速 | 二次冷启动 app-ready 在既有优化基础上再降 1~3s+；Defender 重症机器可自愈引导 | 二次冷启动 app-ready 中位数；dist-server 盘面文件数 | M1 |
| B. 首启零配置 | 在线新用户安装后 0 页面直达可用首页；离线/自定义用户只看 1 页；默认值全本地化（系统语言回退 en、Agent 名/头像按 §2.6） | 首启页面数；首启到可对话耗时；provisioning 成功率 | M2 |
| C. IM 认证错误提示 | 消灭原始异常直出；错误分类、归位、可恢复 | 错误文案本地化覆盖率 100%；限流可恢复 | M3 |
| D. 59 语言扩展（桌面 + IM） | 两端覆盖 Windows/macOS 系统语言；安装包增量 ≤5MB；运行时零额外开销 | 语言覆盖数；key parity 通过率；安装包增量 | M4 |

PR 拆分（每个独立可合、可回滚）：

| PR | 内容 | 模块 |
|---|---|---|
| PR-1 | splash 硬等待改造 + node_modules 二次 prune + appReadyTotalMs 计时 | A |
| PR-2 | Defender 排除引导 UI 化 + 首启 sha256 流式化 + seed gzip 档位 | A |
| PR-3 | 服务端自动 provisioning + 桌面分支改造 + provider-only 页 + 默认值本地化（§2.6） | B |
| PR-4 | 首页渐进引导 + 模型未就绪引导条 + 隐私一次性说明 | B |
| PR-5 | IM 错误映射层 + 登录/注册改造 + arb 文案 | C |
| PR-6 | IM 前置校验 + 限流倒计时 + 密码强度 + 注册成功过渡 | C |
| PR-7 | 桌面 i18n 机制增强（映射表 + en 双驻留兜底 + RTL 基础）+ 翻译生产管线 | D |
| PR-8 | 两端 59 语言包落地 + IM 缺失 17 语言补齐 + parity CI | D |

---

## §1 模块 A：Windows 启动提速

### 1.1 现状与边界

已完成（见 SIZE_AND_STARTUP_OPT.md）：V8 compile cache（A1）、import 面 3,923→2,853（A2）、engine.init critical/background 拆分（A3）、主窗口先行（A4）、首启解压并行 + 归档清理（A5）、语音模型按需下载（B1）、Defender 排除仅写日志（A6-lite）。

本模块只做**增量**，不动 seed/artifact 双包架构、不动 PI SDK external 决策、不动 Electron 壳。

### 1.2 A1′ splash 硬等待改造（S，PR-1）

**问题**：`desktop/main.cjs:6405` 与 `:6451` 两处 `minSplashMs = 3000` 为人为硬等待。主窗口先行路径中，即使 renderer artifact 与 server 全部就绪，也必须等满 3 秒才 `createMainWindow()`。

**改动**：

1. 引入分档策略，替换两处常量：

```js
// desktop/main.cjs 顶部或 shared/splash-policy.cjs（新）
function minSplashBudgetMs({ firstBoot }) {
  if (firstBoot) return 3000;              // preparing 解压阶段保留展示
  return Number(process.env.JARVIS_SPLASH_MIN_MS ?? 1000); // 二次启动默认 1s，可调
}
```

2. `earlyMainWindow` 路径（:6405）：二次启动预算 3000→1000。首启判定复用 `_bootUsedSeedActivation` 既有标记。
3. 非 early 路径（:6451）：同样处理。
4. 环境变量 `JARVIS_SPLASH_MIN_MS=0` 允许完全关闭等待（排障/灰度用）。

**注意**：splash 最短预算的原始目的是防闪烁，保留 1000ms 下限即可；不要直接删成 0 硬编码。

**验收**：二次冷启动（server 已热、artifact 已激活）`splashShownAt → createMainWindow` 间隔从 ≥3s 降到 ≥1s；首启 preparing 展示不变。

### 1.3 A2′ node_modules 二次 prune（M，PR-1，本模块收益主力）

**问题**：Defender 扫描成本与**盘面文件数**成正比，而非 import 面。P1 落地时"盘面文件数不动（懒加载需要）"，21,514 个文件的扫描面没有本质压缩。冷启动大头为 PI SDK（pi-coding-agent 1,484 文件）及其传递依赖（typebox 668、undici 110、yaml 72）。

**关键事实**（已核实 `vite.config.server.js:29-56`）：external 仅显式列出 native/特殊包与 `/^@mariozechner\//`、`/^@earendil-works\//`；**typebox/yaml 是 PI SDK 传递依赖，不在 Vite 模块图内，无法通过 external 内联**，只能走 prune；`undici` 在 external 列表中，但 proxy-agent 等 external 包仍传递依赖它，内联收益有限，列为评估项不做承诺。

**改动**（`scripts/build-server-phases.mjs`，`pruneServerNodeModulesViaNft` 之后追加一道 `stripServerNodeModulesRedundancy`）：

1. 剔除规则（glob，对所有 external 包目录生效）：
   - `**/*.map`、`**/*.d.ts`、`**/*.d.mts`、`**/*.ts`（仅当同名 `.js`/`.mjs`/`.cjs` 存在时才删 `.ts`，防 ts-node 运行时查找）；
   - `**/README*`、`**/CHANGELOG*`、`**/LICENSE*`（license 合规要求保留的改为汇总到单一 THIRD_PARTY 文件，见风险项）、`**/docs/**`、`**/test*/**`、`**/__tests__/**`、`**/example*/**`；
   - `**/package.json` 保留（运行时版本探测依赖）；`**/bin/**` 保留。
2. 白名单保护（不删）：`better-sqlite3`、`@node-rs/jieba`、`node-pty`、`ws`、`jsdom`、`qrcode` 的全部文件；任何被 `registerHooks` 实测引用过的路径（复用 P1 的 import 面计数产物做反向校验）。
3. 验收指标：`dist-server/win-x64/node_modules` 文件数 **≤ 8,000**（21,514 基线，保守目标），二次冷启动 Defender 开机中位数可测下降。

**验证**：`verify:standalone:server --smoke` + 真实 boot smoke + 全量 artifact 测试；Defender 开/关各 3 次取中位数。

**风险与回滚**：误删运行时资源 → 白名单 + smoke 兜底；license 合规 → 删除前把 LICENSE 文本汇总生成 `THIRD_PARTY_NOTICES.txt` 随包；脚本支持 `JARVIS_SKIP_NM_STRIP=1` 回退。

### 1.4 A6′ Defender 排除引导 UI 化（M，PR-2）

**现状**：`main.cjs:2152` 检测 `spawnToReadyMs > 20_000` 仅 `console.warn`。

**改动**：

1. 主进程：检测命中后写入 `user/preferences.json` 的 `diagnostics.slowBootDefenderHint = { detectedAt, spawnToReadyMs }`（不写磁盘新文件，复用 preferences）。
2. 主窗口 `app-ready` 后，主进程 `webContents.send('diagnostics/slow-boot-hint', payload)`。
3. renderer：主窗口顶部显示一次性非模态提示条：
   - 文案："检测到启动较慢，可能是 Windows Defender 实时扫描导致。可将应用目录加入排除项。"
   - 按钮「复制排除命令」：复制以下 PowerShell（需管理员运行，UI 注明）：
     ```powershell
     Add-MpPreference -ExclusionPath "<安装目录>", "<JARVIS_HOME>"
     ```
   - 按钮「不再提示」：写 preferences `diagnostics.defenderHintDismissed = true`。
   - 不自动执行、不改用户安全配置、不弹 UAC。
4. 设置-诊断页保留同一入口（可重新打开提示）。

**验收**：构造 `spawnToReadyMs` 超阈值场景，提示条出现、复制内容正确、dismiss 持久化；未命中不出现。

### 1.5 A5′ 首启 sha256 流式化 + seed gzip 档位（M，PR-2）

1. **sha256 流式**：`shared/artifact-core/activation.cjs` 解压 seed 归档时，现状若为"整文件 hash → 解压"两遍 IO，合并为单遍：`fs.createReadStream` → `crypto.createHash('sha256')`（data 事件更新）→ 同时管道给 tar 解压器；hash 校验失败则清理目标目录并走既有 demote/quarantine 路径。若现状已是单遍则本项关闭（实施时先读码确认）。
2. **gzip 档位**：seed 打包脚本（`scripts/` 下 seed artifact 生成处）压缩档从最高档调为 `-6`：体积增幅 <2%，首启解压提速 20~30%。与 NSIS `compression: maximum` 无关，不动安装器配置。

**验收**：首启 preparing 段耗时 ≤ 基线 80%；损坏归档仍触发 demote；全量 artifact-boot / channel-consistency / OTA 测试绿。

### 1.6 A0′ 计时补齐：appReadyTotalMs（S，PR-1）

在既有 boot-summary 三处计时（import / spawnToReadyMs / startServerTotalMs）之外，新增：

- 主进程记录 `desktopT0`（bootstrap 入口），`app-ready` IPC 时输出 `boot-summary: appReadyTotalMs=X`（含 splash/窗口/renderer 全链）。
- 基线矩阵：{首启， 二启} × {Defender 开， 关} × ≥2 台参照机，每格 3 次取中位数，记录到 `docs/SIZE_AND_STARTUP_OPT.md` 附录。

### 1.7 模块 A 验收 DoD

1. 二次冷启动 app-ready 中位数较本方案实施前基线下降 ≥1.5s（PR-1 后）；
2. `dist-server` node_modules 文件数 ≤ 8,000，server smoke 与全量测试绿；
3. Defender 提示条三态（出现/复制/dismiss）可用，未命中不打扰；
4. 首启 preparing 段 ≤ 基线 80%，demote 回退链不回归；
5. `JARVIS_SPLASH_MIN_MS` / `JARVIS_SKIP_NM_STRIP` 回退开关有效。

---

## §2 模块 B：首启零配置

### 2.1 目标流程

```
首次启动
  ├─ server 首启：ensureFirstRun()（已有）
  │     └─ 自动 provisioning（新增，后台执行，复用 gateway sync）
  │           ├─ 成功 → preferences.setupComplete = true
  │           └─ 失败/超时(15s) → preferences.pendingProviderSetup = true
  └─ 桌面分支（main.cjs）
        ├─ setupComplete = true        → 直接 createMainWindow（0 页面）
        ├─ pendingProviderSetup = true → createOnboardingWindow({ mode: 'provider-only' })（1 页面）
        └─ 老用户迁移路径              → 不变（hasExistingConfig / skipToTutorial）
```

设计原则：**默认路径零决策；异常路径一页搞定；所有默认值事后可改。**

### 2.2 B1 服务端自动 provisioning（M，PR-3 核心）

**改动**（`core/first-run.ts` + `server/index.ts` + `core/gateway/gateway-sync.ts`）：

1. 新增 `core/first-run-provisioning.ts`：

```ts
export interface ProvisioningResult {
  status: 'ready' | 'pending' | 'skipped';   // skipped: 老用户/已有配置
  error?: string;
}
export async function ensureDefaultModelProvisioning(jarvisHome: string): Promise<ProvisioningResult>
```

逻辑：
- 若 `preferences.setupComplete === true` 或存在老配置（复用 `hasLegacyProviderConfig` 判定）→ `skipped`，不动任何状态；
- 否则调用 `ensureGatewayProviderRegistered()` + `syncGatewayModels()`（即 `server/routes/gateway.ts:25-59` 内部同款函数，**直接 import 调用，不走 HTTP 自连**）；
- 成功后写 agent config（`api.provider` + `models.chat`）与全局 utility 偏好——与 `onboarding-actions.ts:309` `applyGatewayDefaultModels` 的 patch 结构完全一致（该函数是前端编排，服务端版本抽到 `core/gateway/` 共享，前端改为调服务端结果，避免两处漂移）；
- 写 `preferences.setupComplete = true`（走 `preferences-manager.ts` 既有防回退通道）；
- 失败/15s 超时：写 `pendingProviderSetup = true`，错误原因记 `provisioning.lastError`，不阻塞 server ready。

2. 接入点：`server/index.ts` 在 `ensureFirstRun()` 之后、写 `server-info.json` **之前**启动 provisioning，但**不 await 其完成**——server-info 照常就绪；provisioning 结果通过新端点 `GET /api/preferences/provisioning-status` 暴露（`{ status, error? }`），桌面端首启时轮询（复用 server-readiness 轮询骨架，上限 20s）。

3. 超时与重试：网关 sync 单次 15s 超时；provisioning-status 为 `pending` 时该端点支持 `POST /api/preferences/provisioning-retry`（provider-only 页的「重试内置模型」按钮调它）。

**为什么 provisioning 不阻塞 server ready**：网关慢时不能拖垮本地启动；桌面分支在 `app-ready` 前才需要结果，期间有 splash 覆盖，用户无感。

### 2.3 B2 桌面分支改造（M，PR-3）

**改动**（`desktop/main.cjs:6448-6518`）：

1. 首启（非 earlyMainWindow）且 `!hasExistingConfig()` 时：
   - 等 server ready 后轮询 `/api/preferences/provisioning-status`；
   - `ready` → `createMainWindow()`（不再创建 onboarding 窗口）；
   - `pending` → `createOnboardingWindow({ providerOnly: '1' })`；
   - 轮询 20s 超时按 `pending` 处理（宁给页面不白屏）。
2. `isSetupComplete()` 为 true 的二次启动路径完全不变（earlyMainWindow 已直进首页）。
3. 回退开关：`JARVIS_ONBOARDING_LEGACY=1` 时走原 6 步完整向导（灰度/排障）。

### 2.4 B3 provider-only 单页（M，PR-3）

**改动**（`OnboardingApp.tsx` + `steps/ProviderStep.tsx` + `onboarding-main.tsx`）：

1. `OnboardingApp` 新增 `providerOnly` prop（从 URL 参数读取，同 `skipToTutorial` 机制）：只渲染 ProviderStep，隐藏进度点与「上一步」，完成即 `window.jarvis.onboardingComplete()`。
2. ProviderStep 在 providerOnly 模式下重组为三选项卡片（默认选中第一项）：
   - **内置模型（推荐）**：显示 provisioning 失败原因（离线/网关不可达），按钮「重试」→ 调 provisioning-retry，成功即完成；
   - **本地模型（Ollama）**：选中即自动探测 `http://localhost:11434`（复用 `testConnection`），探测成功列出发现模型（复用 `loadModels`），用户选主对话模型后即完成；未探测到显示安装引导文案与官网链接；
   - **自己的 API**：展开现有 provider 下拉 + Key 输入 + 测试，保存即完成。
3. 完成动作统一走 `applyGatewayDefaultModels` / `saveProviderAction` 既有函数，完成后清除 `pendingProviderSetup` 并置 `setupComplete`（server 端 `setup-complete` 端点已存在，复用）。
4. 保留既有 `verificationPlan` 持久化校验，防写配置半截。

### 2.5 B4 首页渐进引导与引导条（M，PR-4）

1. **渐进引导**替代强制 TutorialStep：`WelcomeScreen.tsx` 增加「快速上手」卡片（3~4 条核心功能 + 「开始体验」/「不再显示」），状态存 `preferences.tutorialSeen`；原 TutorialStep 内容保留为设置里的「功能导览」入口，不删除。
2. **模型未就绪引导条**：首页检测可用模型为空或 provisioning 为 pending 时，顶部显示「配置模型以开始对话」引导条，点击直达 ProvidersTab（复用现有设置路由）。
3. **隐私一次性说明**：首页首次发送消息前，输入框上方显示一行说明（"对话由内置模型服务处理，可在设置中更换供应商" + 隐私链接），发送首条消息后消失并记录 `privacyNoticeSeen`。不阻塞、不模态。

### 2.6 默认值表（不再询问的项，2026-11-19 细化）

| 项 | 默认值 | 事后修改入口 |
|---|---|---|
| 语言 | 系统默认语言（`app.getLocale()` / `navigator.language` 经 §6 映射表归一），**无匹配回退英文 en**（不再回退 zh-CN） | 设置 |
| 用户名 | 系统用户名 | 首页 / 设置 |
| Agent 显示名 | **按 locale 本地化**：zh=贾维斯 / zh-TW=賈維斯 / en=Bit Jarvis / 其余语言按"贾维斯"音译（完整映射见 §6.5）；内部 `agentId=jarvis`、`yuan=jarvis` 不变 | 首页 / 设置 |
| Agent 头像 | **应用 LOGO（Jarvis 头像，`assets/Jarvis.png`）**，各端兜底统一 | 首页 / 设置 |
| 记忆开关 | 开（沿用现默认） | 首页 |
| 工作区 | first-run 既有默认目录 | 首页工作区切换 |
| 主对话/utility 模型 | 网关默认档 `defaultModelId` | ProvidersTab |
| 教程 | 首页渐进卡片 | 设置-功能导览 |

**默认值本地化实施（PR-3 内含）**：

1. 新增 `shared/agent-identity.ts`：导出 `defaultAgentDisplayName(locale)`（§6.5 映射表）与 `DEFAULT_AGENT_AVATAR = 'assets/Jarvis.png'`，desktop/server/core 共用唯一数据源。
2. `core/first-run.ts` 的 `seedDefaultAgent()`：写 config.yaml 时按已解析 locale（现有链条 config → prefs → en）把 `agent.name` 写为映射值，替代模板固定 `Jarvis`；只影响新建默认 agent，**已有用户的 agent 名不回写**。
3. `desktop/src/lib/i18n.js` 的 `defaultName`、splash `getSplashInfo`、onboarding `NameStep` 默认值统一从 `defaultAgentDisplayName()` 取。
4. 回退英文改动点（已核实）：`i18n-boot.ts:66` 与 `:131`、`OnboardingApp.tsx:31/113/135`、`i18n.js _resolveKey` 空值分支，统一改为系统映射 → en。
5. 头像：确认 first-run 播种、onboarding（`OnboardingApp.tsx:30` 已是 `assets/Jarvis.png`）、splash、IM 绑定虚拟用户头像（`matrix-bind.ts` refresh-profile）全部以应用 LOGO 为默认，缺失处补齐。

### 2.7 兼容与风险

- **老用户**：`setupComplete=true` / `hasExistingConfig()` 路径零变化；provisioning 对老配置一律 `skipped`。
- **风险 1**：provisioning 成功但模型列表实际为空 → B4 引导条兜底，不白屏。
- **风险 2**：网关 sync 与 ProviderStep 前台 sync 并发 → server 端 syncGatewayModels 需幂等（现路由注释已声明幂等，实施时补并发单飞行保护，复用 sherpa 下载器的 single-flight 模式）。
- **风险 3**：用户首启即离线且不用本地模型 → provider-only 页可「跳过，稍后再配」，进首页走引导条路径；不强制卡死。
- **回滚**：`JARVIS_ONBOARDING_LEGACY=1` 全量恢复原流程。

### 2.8 模块 B 验收 DoD

1. 全新 JARVIS_HOME + 在线：安装后首启 0 页面直达首页，模型可对话；
2. 全新 + 断网：首启出现 provider-only 单页，三选项可用，跳过后首页引导条出现；
3. 全新 + 本地已装 Ollama：单页自动列出本地模型，选择后立即可对话；
4. 老用户升级：不出现任何 onboarding 变化；
5. provisioning 失败重试成功后可无刷新完成配置；
6. `JARVIS_ONBOARDING_LEGACY=1` 恢复 6 步；全量 onboarding 相关测试更新后绿。

---

## §3 模块 C：IM 认证错误提示

### 3.1 现状问题（已核实）

- `im/lib/pages/login/login.dart:78,81`：`MatrixException.errorMessage` 与 `exception.toString()` 直出，全部挂在密码字段；
- `im/lib/pages/register/register_page.dart:151`：所有错误挂在用户名字段 `errorText`；
- 已有 `im/lib/utils/localized_exception_extension.dart` 但登录/注册未使用，且仅覆盖 2 个 errcode；
- `_coolDown` Timer 声明未用（`login.dart:88`）；无前置校验；错误色为橙色。

### 3.2 C1 统一认证错误映射层（M，PR-5 核心）

新增 `im/lib/utils/auth_error_mapper.dart`：

```dart
enum AuthFlow { login, register }
enum AuthErrorTarget { usernameField, passwordField, formBanner }
enum AuthErrorKind {
  emptyField, invalidCredentials, usernameTaken, invalidUsername,
  weakPassword, passwordMismatch, rateLimited, networkUnreachable,
  tlsFailure, serverUnavailable, registrationDisabled,
  captchaRequired, unknown,
}

class AuthError {
  final AuthErrorKind kind;
  final AuthErrorTarget target;
  final String message;        // 本地化主文案（唯一面向用户的内容）
  final String? detail;        // 技术详情（折叠区，exception.toString() 只进这里）
  final Duration? retryAfter;  // 限流倒计时
  final AuthErrorKind? action; // 附带动作（重试/去登录等由 UI 按 kind 决定）
  const AuthError(...);
}

AuthError mapAuthError(Object error, {required AuthFlow flow, required L10n l10n});
```

映射规则（`MatrixException` 用 `.error`（MatrixError 枚举）与 `.retryAfterMs`，与 `chat_access_settings_controller.dart:235` 用法一致）：

| 异常 | flow | kind | target | 主文案（zh-CN） |
|---|---|---|---|---|
| M_FORBIDDEN | login | invalidCredentials | formBanner | 用户名或密码不正确，请重试 |
| M_FORBIDDEN | register | registrationDisabled | formBanner | 当前服务器未开放注册，请联系管理员 |
| M_USER_IN_USE | register | usernameTaken | usernameField | 该用户名已被注册，换一个试试（附「直接登录」） |
| M_INVALID_USERNAME | register | invalidUsername | usernameField | 用户名仅限小写字母、数字和 _ - . = |
| M_WEAK_PASSWORD | register | weakPassword | passwordField | 密码强度不足，请按下方要求设置 |
| M_LIMIT_EXCEEDED | both | rateLimited | formBanner | 操作太频繁，请 N 秒后重试（N 取 retryAfterMs，缺省 30） |
| 非 dummy UIAA（如 recaptcha） | register | captchaRequired | formBanner | 服务器要求人机验证，当前版本暂不支持，请稍后再试 |
| SocketException / ClientException / TimeoutException / SyncConnectionException | both | networkUnreachable | formBanner | 无法连接服务器，请检查网络后重试 |
| HandshakeException | both | tlsFailure | formBanner | 安全连接建立失败，请检查系统时间后重试 |
| MatrixException 且 http 5xx | both | serverUnavailable | formBanner | 服务器暂时不可用，请稍后重试 |
| 其余 | both | unknown | formBanner | 出了点问题，请重试 |

原则：**主文案 100% 本地化；原始堆栈只进 detail；字段错误归字段，表单错误归横幅。**

### 3.3 C2 登录/注册改造（M，PR-5）

**login.dart**：
- `usernameError/passwordError` 保留字段级语义；新增 `AuthError? formError`；
- catch 块改为 `final e = mapAuthError(exception, flow: AuthFlow.login, l10n: ...)`，按 `e.target` 分发到字段或 formError；
- 登录失败后密码框 `requestFocus` + 全选；输入框 onChanged 清除对应错误；
- 用户名/密码为空的既有校验改走同一 AuthError（kind=emptyField）。

**login_view.dart**：
- 表单顶部新增 `AuthErrorBanner`（公共 widget，`im/lib/widgets/auth_error_banner.dart`）：图标 + 主文案 + 可选「重试」按钮 + 「详细信息」折叠区（含一键复制）；
- 错误色统一 `theme.colorScheme.error`（替换橙色 errorStyle）。

**register_page.dart**：
- `_error` 拆为 `_usernameError/_passwordError/_formError`；UIAA dummy 分支保留，非 dummy 阶段走 captchaRequired；
- 密码不一致挂密码字段（现在挂用户名字段）；
- 注册成功先显示「注册成功，正在进入…」再 `go('/backup')`。

### 3.4 C3 前置校验与恢复（M，PR-6）

1. **用户名实时预校验**：正则 `^[a-z0-9_\-.=]+$`（Matrix 规则），非法即字段提示，不发请求；
2. **密码强度**：注册页密码框下显示要求 checklist（≥8 位、含字母与数字，具体以服务端策略为准），实时勾选；确认密码 onChanged 即时比对；
3. **限流倒计时**：rateLimited 时登录/注册按钮禁用并显示「N 秒后重试」倒计时（启用既有 `_coolDown`，用 `retryAfter` 驱动）；
4. **网络错误重试**：横幅「重试」按钮重发上一次操作，保留已输入内容；
5. **用户名可用性检查**（可选，服务端支持时开启）：注册页用户名失焦/防抖 500ms 调 `client.register(username: ...)` 的 available 探测或 `/register/available`，提前提示占用；
6. **详情复制**：banner 折叠区「复制错误信息」，内容含 errcode + detail，便于反馈。

### 3.5 arb 文案清单（新增 key，zh-CN / en 先行，其余语言走既有翻译流程）

```
authErrorInvalidCredentials   用户名或密码不正确，请重试 / Incorrect username or password. Please try again.
authErrorUsernameTaken        该用户名已被注册，换一个试试 / This username is already taken. Try another one.
authErrorInvalidUsername      用户名仅限小写字母、数字和 _ - . = / Usernames may only contain lowercase letters, digits and _ - . =
authErrorWeakPassword         密码强度不足，请按下方要求设置 / Password is too weak. Please follow the requirements below.
authErrorRateLimited          操作太频繁，请 {seconds} 秒后重试 / Too many attempts. Retry in {seconds}s.
authErrorNetwork              无法连接服务器，请检查网络后重试 / Cannot reach the server. Check your connection and retry.
authErrorTls                  安全连接建立失败，请检查系统时间 / Secure connection failed. Check your system clock.
authErrorServerUnavailable    服务器暂时不可用，请稍后重试 / Server is temporarily unavailable. Try again later.
authErrorRegistrationDisabled 当前服务器未开放注册，请联系管理员 / Registration is disabled on this server. Contact your admin.
authErrorCaptchaRequired      服务器要求人机验证，当前版本暂不支持 / The server requires a captcha, which is not supported yet.
authErrorUnknown              出了点问题，请重试 / Something went wrong. Please try again.
authErrorRetry                重试 / Retry
authErrorDetails              详细信息 / Details
authErrorCopyDetails          复制错误信息 / Copy error details
authErrorGoToLogin            直接登录 / Log in instead
authRegisterSuccess           注册成功，正在进入… / Account created. Signing you in…
authUsernameRuleHint          小写字母、数字和 _ - . = / Lowercase letters, digits and _ - . =
authPasswordRuleLength        至少 8 个字符 / At least 8 characters
authPasswordRuleMixed         包含字母和数字 / Contains letters and digits
```

### 3.6 测试用例（mapper 纯函数单测 + 两页 widget test）

| # | 注入 | 期望 |
|---|---|---|
| 1 | 登录 M_FORBIDDEN | 横幅"用户名或密码不正确"，字段无错误，密码框全选 |
| 2 | 注册 M_USER_IN_USE | 用户名字段提示 + 「直接登录」按钮跳转带回用户名 |
| 3 | 注册 M_WEAK_PASSWORD | 密码字段提示，checklist 高亮未满足项 |
| 4 | M_LIMIT_EXCEEDED(retryAfterMs=5000) | 按钮禁用倒计时 5s，倒计时结束恢复 |
| 5 | SocketException | 横幅网络文案 + 重试按钮可重发 |
| 6 | HandshakeException | TLS 专属文案 |
| 7 | 注册非 dummy UIAA | captchaRequired 文案，不显示原始 JSON |
| 8 | 任意未知 Error('xyz') | 主文案为 unknown，'xyz' 仅出现在详情折叠区 |
| 9 | 密码不一致 | 错误挂在确认密码字段，非用户名字段 |
| 10 | 输入 onChanged | 对应字段/横幅错误即时清除 |

### 3.7 模块 C 验收 DoD

1. 全代码库登录/注册路径不再有 `exception.toString()` / `errorMessage` 直出到 UI；
2. 上述 10 用例全绿；arb 新增 key 通过 locale-parity 检查；
3. 限流可恢复、网络错误可重试、字段错误归位；
4. 原有 UIAA dummy 注册流程与 OIDC/SSO 路径不回归。

---

## §4 里程碑与依赖

```
M1（PR-1 → PR-2）：启动提速，独立于 B/C，可先行合入
M2（PR-3 → PR-4）：首启零配置，依赖 gateway sync 幂等与 preferences 防回退（均已存在）
M3（PR-5 → PR-6）：IM 体验，完全独立，可与 M1/M2 并行
```

跨模块唯一耦合点：B 的 provider-only 页复用 onboarding 组件，与 A 的 splash 策略无依赖；C 不涉及 desktop/server。

## §5 总回归清单

- `npm test` 全量（注意仓库 engines 锁 node 24，node 26 下 sqlite ABI 失败属环境问题，CI 为准）；
- server standalone smoke、artifact-boot / channel-consistency / OTA / gpu-startup contract；
- onboarding 全流程（legacy 开关开/关各一遍）；
- IM Flutter 侧既有测试 + 新增 mapper/widget 测试；
- 启动基线矩阵回填 `docs/SIZE_AND_STARTUP_OPT.md` 附录，本方案文档同步记录实测收益；
- 模块 D：locale 映射单测、en 兜底单测、parity CI、安装包体积对比（§6.9）。

---

## §6 模块 D：59 语言扩展（桌面 Agent 端 + IM）

### 6.1 两端现状（2026-11-19 已核实）

**桌面端**：自研轻量 i18n（`desktop/src/lib/i18n.js`），JSON 语言包**按需单包加载**（fetch → XHR → IPC 三级读取），`_resolveKey` 硬编码 7 语言前缀匹配，整包加载失败回退 en.json；**单 key 缺失直接返回 key 本身，无 en 兜底**。语言包位于 `desktop/src/locales/`，7 个文件共 **1.41MB**（en 195KB / de 217KB / fr 225KB / ja 243KB / ko 220KB / zh 187KB / zh-TW 188KB）。

**IM 端**：Flutter gen-l10n，**已有 58 个 arb**（FluffyChat 上游自带），共 **4.0MB**；`intl_en.arb` 777 key，de 缺 45 key、zh 缺 19 key（上游各语言翻译不同步属常态）；gen-l10n **内建"缺 key 回退模板语言 en"**，无运行时生 key 风险。

### 6.2 结论：i18n 不需要重新设计

| 端 | 结论 | 需要的改动 |
|---|---|---|
| 桌面 | **不重构**。按需单包 + 回退的架构天然适配 59 语言 | 3 处增强：映射表数据驱动、en 双驻留兜底、RTL 基础（§6.6） |
| IM | **不重构**。gen-l10n 已支持 58 语言，缺 key 回退内建 | 补 17 个缺失 arb + 定制 key 补译（§6.7） |
| 跨端 | 真正的新增工作是**翻译生产与 parity 管线** | `scripts/sync-locales.mjs`（§6.8） |

### 6.3 体积测算：安装包增大多少，划算么

用户 59 项清单中：en-US/en-GB 合并为单 en 包（差异不值得双包），pt 拆 pt(=pt-PT) + pt-BR 双包 → **桌面 60 个 JSON**（实施确认：59 项清单 + pt-BR 单立 = 60 个 key，其中 7 个为既有完整包、53 个为新增）。

| 端 | 原始文件增量 | 安装包增量（压缩后） | 运行时开销 |
|---|---|---|---|
| 桌面 | +53 包 × 平均 ~200KB（全量翻译后）≈ **+10.6MB**（win-unpacked；骨架阶段仅含 meta，体积可忽略） | NSIS lzma 对多语言 JSON 压缩率约 75~85% → **约 +1.5~3MB** | **零**：仍单包加载 ~200KB，内存/启动不变 |
| IM | +17 arb × 平均 ~70KB ≈ +1.2MB 源 | 编译进 main.dart.js 约 **+1~1.5MB**（现 11MB，im-web 61MB 占比 <3%） | **零**：gen-l10n 按 locale 取 messages |
| **合计** | — | **约 +3~5MB**，占优化后 ~460MB 安装包 **约 1%** | — |

**结论：划算，全量随包，不做按需下载。** 按需下载语言包只能省 <5MB，却引入首屏网络等待、离线缺包、额外的下载/校验/重试基础设施，违背离线优先原则，得不偿失。

### 6.4 系统 locale 映射（新增 `shared/locale-map`，唯一数据源）

映射算法：**精确匹配 → 变体归并 → 语言前缀 → en**。

特殊规则：

| 系统 locale | 语言包 key |
|---|---|
| zh-HK / zh-MO / zh-Hant* / zh-TW | zh-TW |
| 其余 zh*（zh-CN/zh-SG/zh-Hans*） | zh |
| pt-BR | pt-BR |
| pt-PT 及其余 pt* | pt |
| en-US / en-GB / 其余 en* | en |
| nb-NO / nn-NO | nb |
| fil-PH | fil |
| ku-IQ | ku |
| 其余（de-AT、es-MX、fr-CA……） | 主语言码 |
| 无匹配 / 空 | **en** |

使用点：Electron 主进程 `app.getLocale()`（首启播种 config locale）、renderer `navigator.language`（i18n-boot）、server first-run、IM（Flutter `WidgetsBinding.locale`，同规则 Dart 侧实现或映射表 JSON 随包）。四端共用一份映射定义，杜绝漂移。

### 6.5 Agent 显示名映射（`shared/agent-identity.ts`）

规则：**中文特殊处理；拉丁文字语言统一 Bit Jarvis（品牌名）；非拉丁文字语言按"贾维斯"音译；未列出回退 Bit Jarvis。**

| 语言 | 默认显示名 | 语言 | 默认显示名 |
|---|---|---|---|
| zh | 贾维斯 | ru / bg | Джарвис |
| zh-TW | 賈維斯 | be | Джарвіс |
| en 及全部拉丁字母语言（fr/de/es/it/pt/nl/pl/cs/hu/ro/hr/sk/sl/da/sv/nb/fi/et/lv/lt/ca/eu/gl/ga/is/mt/cy/lb/sq/id/ms/vi/fil/sw/ha/zu/af/tr 等） | Bit Jarvis | mk | Џарвис |
| ja | ジャービス | hi | जार्विस |
| ko | 자비스 | th | จาร์วิส |
| el | Τζάρβις | ar | جارفيس |
| he | ג׳ארוויס | fa / ur | جارویس |
| si / my / km / lo | 音译初值机翻生成，发布前人工评审 | 其余未列出 | Bit Jarvis |

只影响**新建默认 agent 的显示名**；内部 `agentId=jarvis`、`yuan=jarvis` 不变；已有用户配置不回写。

### 6.6 桌面 i18n 机制增强（PR-7）

1. **`_resolveKey` 数据驱动**：支持语言清单与映射规则来自 §6.4 shared 定义（i18n.js 为 plain JS，映射表编译期注入或 JSON 随包读取），替换现有硬编码 if 链。
2. **en 双驻留兜底**：`load(locale)` 目标 key≠en 时并行加载 en.json 存 `_fallbackData`；`_get`/`t()` 在目标包找不到 key 时先查 `_fallbackData`，仍无才返回 key。内存 +~200KB，**消除机翻漏 key 显示生 key 的风险**（59 语言机翻必漏，此机制是质量底线）。
3. **RTL 基础**：ar-SA/he-IL/fa-IR/ur-PK 四语言，`i18n.load` 成功后设置 `document.documentElement.dir = 'rtl' | 'ltr'`；CSS 逐步迁移 logical properties（margin-inline/padding-inline/inset-inline），首版允许已知布局瑕疵并记录清单，不阻塞发布。
4. **语言选择器**：设置页改为完整清单（分组：常用 / 亚洲 / 欧洲 / 中东非 / 其他），每项显示本地名（endonym：Deutsch、日本語、العربية……）；当前语言置顶。

### 6.7 IM 端落地（PR-8）

对照 59 清单，IM 已有 58 arb 中**缺 17 个**：ms、si、my、km、lo（亚洲 5）、bg、is、mt、cy、lb、mk（欧洲 6）、ur、ku（中东 2）、sw、ha、zu、af（其他 4）。

1. 以 `intl_en.arb` 为模板机翻生成 17 个新 arb，`@key` 元数据保留；gen-l10n 自动发现，无需改 `l10n.yaml` 结构；确认 `supportedLocales` 覆盖新增语言。
2. **定制 key 补译**：脚本对比 en（777 key 基线）与各语言 key 集合，缺失机翻补齐；gen-l10n 缺 key 自动回退 en，无运行时风险。
3. 清单外已有语言（uk/tr/az/bn/bo/eo/ia/ie/ka/kab/ta/te/uz/yue_Hant 等）**保留不删**。
4. RTL 由 Flutter `Directionality` 内建处理，重点验证登录/注册/聊天列表布局。
5. 系统 locale 自动匹配为 Flutter 内建机制，无需额外代码；与桌面共用 §6.4 的特殊归并规则（zh-Hant、pt_BR 等）。

### 6.8 翻译生产管线（PR-7，59 语言的真正长期成本）

新增 `scripts/sync-locales.mjs`：

1. **唯一权威源**：桌面 `en.json` + IM `intl_en.arb`；日常开发新增 key 人工只写 en/zh（zh 作第二校对源）。
2. **机翻批处理**：调用可配置 OpenAI 兼容翻译端点（复用项目 provider 配置），批量生成其余语言包；
   - **占位符保护**：`{name}`/`{key}`/arb 的 ICU 占位符先替换为哨兵 token，译后还原，防止占位符被翻译；
   - **术语表锁定**：Bit Jarvis、贾维斯、provider 名、Matrix 协议术语不译或按表统一。
3. **parity 校验进 CI**：key 集合与 en 对齐、占位符数量一致、JSON/arb 语法合法；缺失**警告不阻塞**（两端均有 en 兜底，不会出生 key）。
4. **校对策略**：核心 10 语言（zh/zh-TW/ja/ko/fr/de/es/ru/pt/ar）人工校对先行，其余机翻上线、迭代修正；arb 的 `@key` 描述保留供译者上下文。
5. **不引入运行时在线翻译**（隐私与离线原则）。

### 6.9 模块 D 验收 DoD

1. 59 项清单两端全覆盖：桌面 60 个 JSON（59 项清单 + pt-BR 单立，含 7 个既有完整包）、IM 58+17=75 个 arb；
2. 映射单测通过：zh-HK→zh-TW、zh-SG→zh、pt-BR→pt-BR、pt-PT→pt、nb-NO→nb、en-GB→en、未知→en；
3. 桌面任意语言人为删除某 key 后，界面显示 en 文案而非生 key；
4. 新装用户默认 Agent 名/头像符合 §2.6/§6.5，老用户配置零变化；
5. CI dist 打印安装包体积对比，增量 ≤5MB；首屏 i18n 加载不突破 i18n-boot 1.2s 上限；
6. RTL 四语言可完成登录与对话主流程，已知瑕疵清单入文档；
7. parity CI 通过；语言切换即时生效（桌面 store 重渲染、IM setLocale 既有机制）。

---

## §7 实施与验证记录（2026-11-19，PR-1~PR-8 已全部落地）

### 7.1 实际改动清单

| PR | 落地内容 | 关键文件 |
|---|---|---|
| PR-1 | splash 分档（首启 3s/二次 1s/`JARVIS_SPLASH_MIN_MS` 可调）；prune 增强（docs/tests/examples/README/CHANGELOG 剔除 + `JARVIS_SKIP_NM_STRIP=1` 回退）；`appReadyTotalMs` 全链计时 | `desktop/main.cjs`、`desktop/bootstrap.cjs`、`scripts/build-server-prune.mjs` |
| PR-2 | sha256 单遍流式化（`ustar.extract` 新增 `options.hash`，activation 前置保护用 manifest 值、解压后 digest 校验）；Defender 提示全链（检测→广播→dismiss 持久化（`user/diagnostics-ui.json`，独立文件避免与 server preferences 写竞争）→复制命令）；gzip 档核实为默认 level 6 等效无需改 | `shared/artifact-core/ustar.cjs`、`shared/artifact-core/activation.cjs`、`desktop/main.cjs`、`desktop/preload.cjs`、`desktop/src/react/components/SlowBootHintBanner.tsx`、`desktop/src/react/App.tsx`、7 包 `diagnostics` 文案 |
| PR-3 | 服务端自动 provisioning（`core/first-run-provisioning.ts`：legacy/setupComplete/老配置 skipped、15s 超时、单飞行、成功写 agent config+utility 偏好+setupComplete、失败 pending）；`GET/POST /preferences/provisioning-status(-retry)`；桌面 `waitForProvisioningOutcome`（20s 轮询）驱动 ready 直进首页/pending provider-only；onboarding `providerOnly` 模式（仅 Provider+Model 两步、完成即 `onboardingComplete`、跳过按钮）；`shared/agent-identity.ts`（59 音译映射）；first-run 播种本地化姓名/系统 locale；语言回退 en 五处 | `core/first-run-provisioning.ts`、`server/routes/preferences.ts`、`server/index.ts`、`desktop/main.cjs`、`desktop/src/onboarding-main.tsx`、`desktop/src/react/onboarding/OnboardingApp.tsx`、`shared/agent-identity.ts`、`core/first-run.ts`、`desktop/src/react/i18n-boot.ts`、`desktop/src/lib/i18n.js` |
| PR-4 | `GET/PUT /preferences/onboarding-ui`（tutorialSeen/privacyNoticeSeen/modelSetupGuideDismissed 白名单字段）；`OnboardingGuide.tsx`（快速上手卡片 + 模型引导条（直达 ProvidersTab）+ 隐私一行（无外链，避免编造 URL））；WelcomeScreen 挂载；7 包 `welcome.guide` 文案 | `server/routes/preferences.ts`、`desktop/src/react/components/OnboardingGuide.tsx`、`desktop/src/react/components/WelcomeScreen.tsx` |
| PR-5 | `auth_error_mapper.dart`（11 类 kind + target 归位 + retryAfter + detail 折叠）；`auth_error_banner.dart`（重试/去登录/详情/复制）；login/login_view/register 全面改造（错误归位、横幅、密码聚焦全选、onChanged 清除、error 色统一）；3 个 arb（en/zh/zh_Hant）20 个新 key | `im/lib/utils/auth_error_mapper.dart`、`im/lib/widgets/auth_error_banner.dart`、`im/lib/pages/login/login.dart`、`im/lib/pages/login/login_view.dart`、`im/lib/pages/register/register_page.dart`、`im/lib/l10n/intl_{en,zh,zh_Hant}.arb` |
| PR-6 | login/register 限流倒计时（`_startCooldown` + 按钮禁用与秒数文本）；register 用户名实时预校验（`^[a-z0-9_\-.=]+$`，onChanged + 提交前）；密码强度 checklist（≥8 位、字母+数字实时勾选）；确认密码 onChanged 即时比对；注册成功过渡（900ms「注册成功，正在进入…」） | 同 PR-5 三个页面文件 |
| PR-7 | `desktop/src/lib/locale-map.js`（60 定义 + endonym + 映射 + RTL，IIFE 全局 script，与 i18n.js 同分发机制）；6 个 HTML 注入引用；i18n.js 三增强（`_resolveKey` 数据驱动、en 双驻留兜底、`_applyDirection` RTL）；InterfaceTab 60 项选择器（当前语言置顶）；`global.d.ts` 类型；`scripts/sync-locales.mjs`（占位符哨兵保护 + 术语锁定 + 增量翻译 + OpenAI 兼容端点）；`scripts/check-locale-parity.mjs`（嵌套/扁平 key 展开、占位符去重比较、BOM 处理） | 上述文件 |
| PR-8 | 桌面 53 个骨架包（`meta.endonym/englishName/rtl`）；IM 17 个骨架 arb（`@@locale` + BOM）；`package.json` 新增 `locale:parity`/`locale:sync` 命令；parity **0 错误**（127 警告均为预期缺失回退）；顺带修复 4 处存量翻译缺陷（de/fr 补扁平 `error.fetchTimeout`、eo 第二处 `{username}`→`{displayname}`、ro/vi 补 `{max}`） | `desktop/src/locales/*.json`（53）、`im/lib/l10n/*.arb`（17）、`scripts/` |

### 7.2 验证结果

| 验证项 | 结果 |
|---|---|
| `npm run typecheck`（三套 tsconfig） | **exit=0 全绿**（PR-3、PR-4、PR-7/8 后各跑一轮均绿） |
| `npm run build:renderer` | **exit=0（44.75s）**，`dist-renderer/lib/locale-map.js` 与 60 个语言包正确分发 |
| prune 功能（临时 nm 树） | 12 项断言全过（js/license/notice 保留，readme/changelog/d.ts/map/test/docs/examples/ts 剔除） |
| activation 单遍 hash（真实 pack→activate） | 8 项断言全过（激活/receipt/篡改 mismatch/tmp 清理/二次激活 claim） |
| provisioning + agent-identity（vitest） | 9 项全过（4 个 skipped 分支 + fresh 非 skipped + 中文变体/拉丁/音译/空值映射） |
| locale-map 映射 | 19 项断言全过（60 定义、zh-HK/zh-Hant/pt/nb/fil/ku/未知/空值、RTL 集合） |
| i18n.js 双驻留与 RTL（mock fetch） | 11 项断言全过（fr 缺 key 落 en、嵌套回退、未知 key 返回 key、ar dir=rtl、缺包回退 en、未知归一 en） |
| IM 静态一致性 | 16 个 auth key 引用在 en.arb 无缺失；login/register 原始异常直出为零 |
| locale parity（桌面 60 包 + IM 75 arb） | **0 错误**；127 警告均为预期缺失（en 兜底） |
| `desktop/main.cjs`/`bootstrap.cjs`/`preload.cjs`/脚本语法 | `node --check` 全过 |

### 7.3 遗留事项（需在对应环境继续）

1. **IM gen-l10n 再生成**：本环境无 Flutter SDK，新增 arb key 需在构建前执行 `flutter gen-l10n` 重新生成 `l10n.dart`（`nullable-getter: false`，生成后 `L10n.of(context).authErrorXxx` 可用）；Dart 侧未做编译验证。
2. **59 语言实际翻译内容**：当前为骨架阶段——新语言以 en 兜底显示、语言选择器显示本地名（endonym），不会出生 key。配置 `JARVIS_TRANSLATE_ENDPOINT`/`JARVIS_TRANSLATE_MODEL`/`JARVIS_TRANSLATE_API_KEY` 后运行 `npm run locale:sync`（增量、占位符保护）填充翻译；`--dry-run` 可先看缺失统计。
3. **Windows 参照机实测**：splash 提速幅度、Defender 提示条三态、首启零配置端到端（在线 0 页面/离线单页）、prune 后 dist-server 文件数与安装包体积、首启 preparing 耗时，需按 §1.6 基线矩阵实测回填。
4. **仓库 tests/ 目录未随 main 分支导出**（vitest setup 引用的 `tests/setup-auto-updater.ts 不存在`），无法运行仓库既有 vitest 套件（artifact-boot 等），已用自包含 fixture 覆盖关键路径；CI 有完整测试时应跑全量。
5. `package-lock.json` 因本地 `npm install` 产生 16+/43- 环境性变化，提交前可评估是否还原。
6. 本方案 PR-3 的 provider-only 复用 ProviderStep/ModelStep 原组件（goToStep 拦截实现），未新做三卡片式 UI；如需方案 §2.4 的卡片式精简页可作为后续 UI 迭代。

---

## §8 后续修复（2026-11-19，本地 npm run start:dev 实测反馈）

### 8.1 现象与根因

| 现象 | 根因 |
|---|---|
| 中文界面下「设置-界面-语言和地区」的语言框显示 English | 首启不再播种 locale 后 agent config 无 `locale` 字段，`InterfaceTab` 选择器回退硬编码 `'en'`。该区块标题/标签在 zh 包中本就有中文（`settings.locale.*`），并非缺翻译 |
| 启动后模型框要手动再选一次 | provisioning 旧实现只 `agent.updateConfig(models.chat)` 持久化配置，不更新 `ModelManager._defaultModel`，`/api/models` 因此没有 `isCurrent`，`ModelSelector` 显示未选择 |
| 新增语言选择后全英文 | 53 个新语言包仍是骨架（§7.3 第 2 条）：每包仅 `meta`，按当前数组展开规则缺 3212 条界面文案，由 en 双驻留兜底。需要翻译端点跑 `locale:sync`，不是代码缺陷 |

### 8.2 改动

- `InterfaceTab.tsx`：选择器 locale 回退改为 `settingsConfig.locale → i18n.locale → navigator.language → 'en'`；已保存的显式选择仍优先。
- `app-init.ts`：主窗口 `syncLocale` 回退由硬编码 `'zh-CN'` 改为 `navigator.language → 'en'`，与设置窗口、系统语言一致。
- `first-run-provisioning.ts`：`onProviderChanged()` 刷新可用模型后改走 `engine.setDefaultModel(defaultModelId, providerId, { agentId: 'jarvis' })`，同时写 agent config 和运行时默认模型指针；失败进入 pending/provider-only，允许重试，不再误报 ready。
- `sync-locales.mjs`：数组按元素展开并恢复，校验响应 key、字符串类型、占位符哨兵和空译文，避免结构破坏及静默写入空值；parity 同步支持数组元素检查。
- 回归测试：`core/__tests__/first-run-provisioning.test.ts`（4 项）、`desktop/src/react/settings/__tests__/InterfaceTab.locale.test.tsx`（3 项）；补齐并单独放开 `tests/setup-auto-updater.ts`，其余 `tests/` 内容仍忽略。

### 8.3 验证

- `npm run typecheck` 三套全绿；`npm run build:renderer` 通过；`npm run locale:parity` 0 错误 / 127 警告（均为预期缺失回退）。
- 两项回归套件共 7 项全部通过；模拟 OpenAI 兼容端点验证翻译脚本 12 项断言全部通过（数组结构、占位符、缺 key/哨兵异常时不写半包）；语言脚本 ESLint 0 错误。
- 本环境 Node 22.11 低于仓库要求的 24.12，构建有版本警告但已通过；jsdom 套件需 `NODE_OPTIONS=--experimental-require-module` 规避依赖的 `ERR_REQUIRE_ESM`。

### 8.4 仍待办：53 语言实际翻译

配置 `JARVIS_TRANSLATE_ENDPOINT`（OpenAI 兼容 /v1/chat/completions）、`JARVIS_TRANSLATE_MODEL`、可选 `JARVIS_TRANSLATE_API_KEY` 后执行 `npm run locale:sync`（增量、占位符/术语保护、数组结构保护）。总量约 53 × 3212 条，可按语言分批，例如 `npm run locale:sync -- --desktop-only --locales=es,ru,pt,ar`；`--dry-run` 只统计缺失不翻译。翻译完成前这些语言继续以 en 兜底显示，选择器仍显示各语言本地名。
