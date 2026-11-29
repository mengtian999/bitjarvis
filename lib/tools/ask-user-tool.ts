/**
 * ask-user-tool.ts — 向用户提问工具
 *
 * agent 需要用户做离散选择时调用（例如在多个实现方案之间做决策）。
 * 经 ConfirmStore 阻塞等待：创建 kind='ask_user' 的 session_confirmation
 * 广播给前端，前端把问题渲染成选项卡片，用户点选后经 REST
 * POST /api/confirm/:confirmId 解除阻塞，所选选项作为工具结果回给模型。
 *
 * 边界：提问本身无任何资源副作用，声明只读 sessionPermission，
 * 所有权限档位（含 plan/read-only）都直接放行，不再叠加一层审批卡；
 * subagent 上下文固定拦截（core/session-permission-mode.ts），避免后台
 * 任务被一次 5 分钟的用户提问挂住。
 */

import { Type } from "../pi-sdk/index.ts";
import { t } from "../i18n.ts";

const MIN_OPTIONS = 2;
const MAX_OPTIONS = 6;
// 与 MCP elicitation 对齐：10 分钟。用户不在屏幕前时由超时兜底。
const DEFAULT_ASK_TIMEOUT_MS = 10 * 60 * 1000;

/** 只保留非空选项并去重，控制在 min-max 个之间；不合规返回 null。
 *  兼容两种形态：纯字符串（旧）与 { label, description }（v3，前端渲染标题+说明）。 */
function normalizeOptions(raw: unknown): Array<{ label: string; description: string | null }> | null {
  if (!Array.isArray(raw)) return null;
  const seen = new Set<string>();
  const options: Array<{ label: string; description: string | null }> = [];
  for (const item of raw) {
    const label = typeof item === "string"
      ? item.trim()
      : (item && typeof item === "object" && typeof item.label === "string" ? item.label.trim() : "");
    const description = item && typeof item === "object" && typeof item.description === "string"
      ? item.description.trim()
      : "";
    if (!label || label.length > 120 || description.length > 300) return null;
    if (seen.has(label)) continue;
    seen.add(label);
    options.push({ label, description: description || null });
  }
  if (options.length < MIN_OPTIONS || options.length > MAX_OPTIONS) return null;
  return options;
}

/**
 * @param {object} opts
 * @param {() => any} opts.getConfirmStore - 返回引擎的 ConfirmStore（阻塞确认）
 * @param {(event: object, sessionPath: string) => void} [opts.emitEvent] - 广播 session_confirmation
 * @param {() => string|null} [opts.getSessionPath] - 当前会话路径兜底（ctx.sessionPath 缺失时）
 * @param {number} [opts.timeoutMs] - 等待用户回答的超时毫秒数
 */
export function createAskUserTool({
  getConfirmStore,
  emitEvent,
  getSessionPath,
  timeoutMs = DEFAULT_ASK_TIMEOUT_MS,
}: any = {}) {
  return {
    name: "ask_user",
    label: "Ask User",
    description: "Ask the user a multiple-choice question and block until they pick one. Use it when you need a decision, preference, or clarification before continuing and the options are concrete and mutually exclusive (e.g. choosing between implementations, DONE vs alternatives). Provide 2-6 options, each with a short label and a one-line description so the user understands what each choice means. Do not use it for questions that are better answered by checking files, the web, or memory first. The user can also type a free-form answer instead of picking an option, and may refuse; then decide on your own.",
    // 无副作用的纯交互：只读边界让 Auto/Operate/Ask/read-only 全部放行，
    // 提问卡本身就是交互界面，不需要前置 tool_action_approval。
    // resolveInvocation 是启动校验要求的工具自持边界：kind=read 表示不触碰
    // 任何资源，任何权限档位都直接 allow（subagent 由固定边界另行拦截）。
    sessionPermission: {
      readOnly: true,
      resolveInvocation: () => ({
        action: "ask",
        kind: "read",
        capability: "ask_user.ask",
      }),
    },
    parameters: Type.Object({
      question: Type.String({
        description: "The question to ask. One or two sentences, self-contained; the user has not seen your reasoning.",
      }),
      options: Type.Array(Type.Object({
        label: Type.String({
          description: "Short, self-explanatory option title (a few words).",
        }),
        description: Type.Optional(Type.String({
          description: "One-line explanation of what this option means or implies. Recommended.",
        })),
      }), {
        minItems: MIN_OPTIONS,
        maxItems: MAX_OPTIONS,
        description: "2-6 mutually exclusive answer options.",
      }),
    }),
    execute: async (_toolCallId: any, params: any, _signal: any, _onUpdate: any, ctx: any) => {
      const ctxSessionPath = typeof ctx?.sessionPath === "string" ? ctx.sessionPath.trim() : "";
      const sessionPath = ctxSessionPath || (typeof getSessionPath === "function" ? getSessionPath() : null) || null;
      const confirmStore = typeof getConfirmStore === "function" ? getConfirmStore() : null;
      const question = typeof params?.question === "string" ? params.question.trim() : "";
      const options = normalizeOptions(params?.options);

      if (!confirmStore || !sessionPath) {
        return {
          content: [{
            type: "text",
            text: t("askUser.unavailable"),
          }],
          details: { asked: false, reason: "no_interactive_session" },
        };
      }
      if (!question || !options) {
        return {
          content: [{
            type: "text",
            text: t("askUser.invalidParams", { min: MIN_OPTIONS, max: MAX_OPTIONS }),
          }],
          details: { asked: false, reason: "invalid_params" },
        };
      }

      const payload = { question, options };
      const { confirmId, promise } = confirmStore.create("ask_user", payload, sessionPath, timeoutMs);
      emitEvent?.({
        type: "session_confirmation",
        request: {
          type: "session_confirmation",
          confirmId,
          kind: "ask_user",
          surface: "input",
          status: "pending",
          title: t("askUser.cardTitle"),
          body: question,
          severity: "normal",
          actions: { rejectLabel: t("approval.reject") },
          payload,
        },
      }, sessionPath);

      const decision = await promise;
      if (decision?.action === "confirmed" && typeof decision.value === "string" && decision.value.trim()) {
        return {
          content: [{ type: "text", text: t("askUser.answer", { answer: decision.value.trim() }) }],
          details: { asked: true, answer: decision.value.trim() },
        };
      }
      if (decision?.action === "rejected") {
        return {
          content: [{ type: "text", text: t("askUser.declined") }],
          details: { asked: true, answer: null, outcome: "declined" },
        };
      }
      const outcome = decision?.action === "aborted"
        ? t("askUser.outcomeAborted")
        : t("askUser.outcomeTimeout");
      return {
        content: [{ type: "text", text: t("askUser.noReply", { reason: outcome }) }],
        details: { asked: true, answer: null, outcome: decision?.action || "unanswered" },
      };
    },
  };
}
