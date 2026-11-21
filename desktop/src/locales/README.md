# 桌面端多语言翻译规范（desktop/src/locales）

## 文件与结构

- 模板：`en.json`（当前约 3116 个叶子 key）。其他语言以 `en.json` 为键结构基准。
- 命名：`<BCP-47>.json`（如 `zh.json`、`pt-BR.json`）。写入时保持 2 空格缩进 + 文件末尾换行。
- 键顺序无功能影响；合并工具按原文件顺序追加新键即可，不要重排旧键。

## 占位符规则（必须遵守）

- `{name}`、`{error}`、`{count}` 等占位符必须原样保留，**不得翻译、增删或改名**。
- 占位符可随语序移动位置，但数量与名称必须与英文完全一致。
- 校验脚本会逐条对比占位符集合，缺失即失败。

## 富文本与代码

- `settings.bridge.tutorial*` 等数组内含 `<code>...</code>` HTML 标签，标签及其内的命令（`/newbot`、`im:message`、URL 等）保持原样，仅翻译周围说明文字。
- `tool.beautify.htmlStyleGuide.*` 内的 CSS/代码块、色值、属性名一律保留英文。
- Markdown 表格结构（`|` 分隔）保留，仅翻译单元格内文字。

## 术语表

| 英文 | 处理方式 |
|---|---|
| Agent | 通常保留原文（个别语言有惯用译法可用译法） |
| Session / 会话 | 按语言惯例，技术语境保留 Session |
| Skill | 保留原文（`skills.panel.title` 等除外） |
| sandbox | 常保留原文，或按语言惯例译"沙箱/沙盒" |
| Plugin / 连接器 | UI 语言可译，MCP/协议语境保留 |
| 趣味文案（thinking.*、yuan.*、splash.*） | 意译优先，语气 > 字面 |

## 文案风格

- UI 标签尽量短（按钮、标签 1-3 词）；提示语完整句。
- `tool.*` 的 running/done/failed 三态保持同组风格一致。
- 英文为空串的值（如 `automation.newPrompt`、`cron.weekPrefix`）各语言也写空串 `""`。
- 尚无翻译基础的语言（如 lo/my/si）可暂用英文兜底，但需在提交信息中注明。

## 流程

1. 用 `scripts/validate-locales.cjs` 查看缺口：`node scripts/validate-locales.cjs`
2. 补译时只写缺失/空值键，不要覆盖已有译文。
3. 提交前必须跑校验脚本，退出码为 0 才提交。
4. 提交信息格式：`i18n: <做了什么>`，正文列出语言与区块。
