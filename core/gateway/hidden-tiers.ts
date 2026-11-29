/**
 * 网关隐藏档（hidden tiers）声明。
 *
 * 隐藏档不在 /v1/models 下发（服务端 hidden:true 过滤），客户端按固定档名直调
 * /v1/chat/completions（同 im_translate 已验证模式）。服务端管理员可随时更换
 * 上游模型池，客户端零发版；key 永不进客户端，规则收敛在服务端。
 *
 * known-models.json 的 jarvis-gateway 段为这些档位提供 name/context/maxOutput/
 * image 等展示与门控元数据；网关同步（gateway-sync.ts）不会覆盖隐藏档，
 * 因为它们从不出现在 /v1/models 里。
 */
export const GATEWAY_HIDDEN_TIERS = {
  /** 后台轻任务：标题生成、短摘要等（快、便宜） */
  utilitySmall: "utility_small",
  /** 后台重任务：压缩摘要、批量整理等（理解力优先） */
  utilityLarge: "utility_large",
  /** 辅助视觉：图片理解兜底（supports_image_input=true） */
  visionAux: "vision_aux",
} as const;

export type GatewayHiddenTierId =
  | (typeof GATEWAY_HIDDEN_TIERS)[keyof typeof GATEWAY_HIDDEN_TIERS];

/** 引用格式：{ provider: "jarvis-gateway", id: "<tier>" } */
export function hiddenTierRef(tier: GatewayHiddenTierId): { provider: string; id: string } {
  return { provider: "jarvis-gateway", id: tier };
}
