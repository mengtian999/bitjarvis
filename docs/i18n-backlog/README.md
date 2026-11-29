# i18n 待译清单（native-translators-backlog）

本目录存放**待母语译者翻译**的桌面端 UI 文案清单（JSON 数组字段的"英文兜底"条目）。

## 文件

- `native-translators-backlog.csv` —— 当前待译条目

## 列说明

| 列 | 含义 |
|---|---|
| `locale` | 目标语言代码（lo 老挝 / mt 马耳他 / my 缅甸 / km 高棉 / ku 库尔德） |
| `section` | 文案所属区块的中文说明（如"欢迎语""思考状态短语""Telegram绑定教程步骤"） |
| `key_path` | 该文案在 `desktop/src/locales/<locale>.json` 中的数组字段路径 |
| `index` | 数组下标（0 起） |
| `english` | 英文原文（翻译依据） |

## 译者使用方式

1. 在表格右侧新增一列 `translation`，逐行填写目标语言译文。
2. **必须原样保留** `{name}`、`{error}`、`{sec}`、`{url}` 等占位符；`<code>...</code>` 内的命令/URL/标识符（如 `@BotFather`、`im:message`、`Robot Code`）保持原样。
3. 回填时写入对应 `key_path` 数组的 `index` 位置即可（脚本会按结构核对）。

> 说明：这些条目当前以英文原文兜底（可读、不报错）。请交母语译者处理，机翻不替代母语审校。
