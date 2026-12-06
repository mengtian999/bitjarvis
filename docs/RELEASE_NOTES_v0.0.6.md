# Bit Jarvis v0.0.6 更新说明 / Release Notes

## 启动更快 / Faster startup

Windows 上冷启动慢的主因是 Defender 实时保护逐个扫描 server 的 node_modules。本版本把大部分纯 JS 依赖内联进 server bundle，并把频道 SDK 改成启用时才加载：

- PI SDK（pi-coding-agent / pi-ai / pi-agent-core）、typebox、yaml、highlight.js、undici 内联进 bundle；
- 飞书、Telegram SDK 改为懒加载，频道关闭时不进冷启动路径；
- server 冷启动需要读取的模块文件：**2909 → 79**。

首次启用飞书或 Telegram 频道时会当场加载一次对应 SDK（约 1–2 秒），之后正常。Bedrock 供应商走动态 import，内联后不可用；产品当前未接入该供应商。

On Windows, slow cold starts were caused by Defender real-time protection scanning the server's node_modules file by file. This release inlines most pure-JS dependencies into the server bundle and loads channel SDKs only when a channel is enabled:

- PI SDK (pi-coding-agent / pi-ai / pi-agent-core), typebox, yaml, highlight.js and undici are inlined into the bundle;
- Feishu and Telegram SDKs are now lazy-loaded and stay out of the cold-start path while those channels are disabled;
- Module files read during a cold server start: **2909 → 79**.

The first time Feishu or Telegram is enabled, its SDK is loaded once (about 1–2 seconds); afterwards it is normal. The Bedrock provider relies on a dynamic import and is unavailable after inlining; the product does not currently use that provider.

## 首启提示不再每次弹出 / First-run notice no longer repeats

修复主界面那句"对话由当前模型供应商处理，可在设置中更换供应商"每次启动都出现的问题。原因是渲染器在 server 就绪之前就去读偏好，请求失败被当成"没看过"，于是每次启动都当首启再弹一次。现在会等连接就绪再读偏好，点过「知道了」之后永久记住。

Fixed the main-screen notice "Chats are processed by the current model provider..." appearing on every launch. The renderer used to read the preference before the server was ready; a failed request was treated as "never seen", so it re-popped on every start. It now waits for the connection before reading the preference and remembers the acknowledgement permanently.

## 内部 / Internal

- 内联 PI 后，`@earendil-works/*` 三个包仍保留在安装目录的 node_modules 里，供 pi-ai 运行时 `import.meta.resolve` 读取自身版本号与资源。
- PI packages stay in the installed node_modules after inlining, because pi-ai resolves its own package at runtime for its version and assets.
