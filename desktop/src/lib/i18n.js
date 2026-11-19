/**
 * i18n — 轻量国际化模块
 *
 * 用法：
 *   await i18n.load("zh");           // 加载语言包
 *   t("sidebar.title")               // → "对话"
 *   t("tool.bash.running", { name }) // → "💻 Jarvis 正在小心翼翼地用你的电脑"
 *
 * 占位符：{key} 格式，在第二个参数对象中查找替换
 *
 * Per-agent override：
 *   i18n.setAgentOverrides({ thinking: { phrases: ["计算中..."] } })
 *   → t("thinking.phrases") 优先返回 agent 覆盖值，找不到才走全局语言包
 */

const i18n = {
  /** 全局语言包数据 */
  _data: {},

  _fallbackData: {},

  /** Per-agent 局部覆盖（同 locale JSON 结构的子集） */
  _agentOverrides: {},

  /** 当前 locale（"zh" / "zh-TW" / "ja" / "ko" / "en"） */
  locale: "zh",

  /**
   * 最近一次 `load()` 落地的语言包 key（null = 从未加载）。
   *
   * 渲染层的首屏预加载与「服务端 locale 对齐」分别在不同时机要求加载语言包，
   * 靠这个标记判重：已经加载过同一个 JSON 时只同步 store，不再重复拉一次
   * ~180KB 的语言包（见 desktop/src/react/i18n-boot.ts）。
   */
  loadedLocale: null,

  /** 默认 agent 名（占位符 {name} 的 fallback） */
  defaultName: "Jarvis",

  async _fetchJson(relativePath) {
    const base = (typeof document !== "undefined" && document.baseURI) || location.href;
    const url = new URL(relativePath, base).href;

    // 1. 优先尝试标准的 fetch API
    try {
      const res = await fetch(url);
      if (res.ok) {
        return await res.json();
      }
    } catch {
      // 在 Electron file:// 协议下 fetch 可能会被浏览器安全策略拦截，继续尝试 XHR 回落
    }

    // 2. XMLHttpRequest 读取 (Electron file:// 协议兼容性极好)
    try {
      const jsonText = await new Promise((resolve, reject) => {
        const xhr = new XMLHttpRequest();
        xhr.open("GET", url, true);
        xhr.onload = () => {
          if (xhr.status === 200 || xhr.status === 0) {
            resolve(xhr.responseText);
          } else {
            reject(new Error(`XHR failed status ${xhr.status}`));
          }
        };
        xhr.onerror = () => reject(new Error("XHR network error"));
        xhr.send();
      });
      return JSON.parse(jsonText);
    } catch {
      // 3. Electron 渲染进程环境 IPC 读取回落
      if (typeof window !== "undefined" && window.jarvis?.readFile) {
        try {
          let filePath = decodeURIComponent(url.replace(/^file:\/\/\/?/, ""));
          if (/^[A-Za-z]:\//.test(filePath)) {
            filePath = filePath.replace(/\//g, "\\");
          }
          const content = await window.jarvis.readFile(filePath);
          if (content) return JSON.parse(content);
        } catch {
          // ignore
        }
      }
    }

    throw new Error(`Unable to load JSON at ${relativePath}`);
  },

  /**
   * 加载语言包
   * @param {string} locale  "zh-CN" / "zh-TW" / "ja" / "ko" / "en" 等
   */
  async load(locale) {
    const key = this._resolveKey(locale);
    this.locale = key;
    const [targetData, fallbackData] = await Promise.all([
      this._fetchJson(`./locales/${key}.json`).catch((err) => {
        console.error(`[i18n] Failed to load locale "${key}":`, err);
        return null;
      }),
      key !== "en" ? this._fetchJson("./locales/en.json").catch(() => null) : Promise.resolve(null),
    ]);
    this._fallbackData = key !== "en" ? (fallbackData || {}) : {};
    if (targetData) {
      this._data = targetData;
      this.loadedLocale = key;
    } else if (key !== "en" && fallbackData) {
      this._data = fallbackData;
      this.loadedLocale = "en";
    } else {
      this._data = targetData || {};
      if (key === "en") this.loadedLocale = targetData ? "en" : null;
    }
    this._applyDirection();
  },

  _applyDirection() {
    if (typeof document === "undefined") return;
    const key = this.locale || "en";
    const rtl = typeof window !== "undefined" && window.JarvisLocaleMap?.isRtlLocale
      ? window.JarvisLocaleMap.isRtlLocale(key)
      : ["ar", "he", "fa", "ur"].includes(key);
    document.documentElement.dir = rtl ? "rtl" : "ltr";
  },

  /** locale 字符串 → JSON 文件名 key */
  _resolveKey(locale) {
    const resolver = typeof window !== 'undefined' && window.JarvisLocaleMap?.resolveLocaleKey;
    if (resolver) return resolver(locale);
    if (!locale) return "en";
    if (locale === "zh-TW" || locale === "zh-Hant") return "zh-TW";
    if (locale.startsWith("zh")) return "zh";
    if (locale.startsWith("ja")) return "ja";
    if (locale.startsWith("ko")) return "ko";
    if (locale.startsWith("fr")) return "fr";
    if (locale.startsWith("de")) return "de";
    return "en";
  },

  /**
   * `_resolveKey` 的公开入口：外部（首屏预加载 / locale 对齐）需要在真正加载
   * 之前判断"目标语言是不是已经加载过"，不能依赖私有命名。
   * @param {string} locale
   * @returns {string}
   */
  resolveLocaleKey(locale) {
    return this._resolveKey(locale);
  },

  /**
   * 设置当前 agent 的 locale 覆盖
   * @param {object|null} overrides  部分 locale 对象（同 zh.json 结构的子集），null 清空
   */
  setAgentOverrides(overrides) {
    this._agentOverrides = overrides || {};
  },

  /**
   * 按 dot path 取值（agent override > 全局语言包）
   * @param {string} path  如 "sidebar.title" 或 "tool.bash.running"
   * @returns {*}
   */
  _get(path) {
    const exactOverride = this._agentOverrides?.[path];
    if (exactOverride !== undefined && exactOverride !== null) return exactOverride;
    const exact = this._data?.[path];
    if (exact !== undefined && exact !== null) return exact;
    const keys = path.split(".");
    const override = keys.reduce((obj, k) => obj?.[k], this._agentOverrides);
    if (override !== undefined && override !== null) return override;
    const value = keys.reduce((obj, k) => obj?.[k], this._data);
    if (value !== undefined && value !== null) return value;
    const fbExact = this._fallbackData?.[path];
    if (fbExact !== undefined && fbExact !== null) return fbExact;
    return keys.reduce((obj, k) => obj?.[k], this._fallbackData);
  },

  /**
   * 翻译
   * @param {string} path   如 "sidebar.title"
   * @param {object} [vars] 占位符变量，如 { name: "Jarvis", n: 3 }
   * @returns {string}
   */
  t(path, vars) {
    let val = this._get(path);
    if (val === undefined || val === null) return path; // fallback: 返回 key 本身
    if (typeof val !== "string") return val;

    // 替换占位符
    if (vars) {
      for (const [k, v] of Object.entries(vars)) {
        val = val.replaceAll(`{${k}}`, v);
      }
    }
    // 未提供 name 时用 defaultName
    val = val.replaceAll("{name}", this.defaultName);

    return val;
  },
};

/**
 * 快捷函数
 * @param {string} path
 * @param {object} [vars]
 * @returns {string}
 */
function t(path, vars) {
  return i18n.t(path, vars);
}

// React module 通过 window.i18n / window.t 访问
window.i18n = i18n;
window.t = t;
