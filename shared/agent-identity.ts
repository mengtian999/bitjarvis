export const DEFAULT_AGENT_AVATAR = "assets/Jarvis.png";

const AGENT_NAME_BY_LANGUAGE: Record<string, string> = {
  ja: "ジャービス",
  ko: "자비스",
  ru: "Джарвис",
  be: "Джарвіс",
  bg: "Джарвис",
  mk: "Џарвис",
  hi: "जार्विस",
  th: "จาร์วิส",
  el: "Τζάρβις",
  ar: "جارفيس",
  he: "ג׳ארוויס",
  fa: "جارویس",
  ur: "جارویس",
  si: "ජාවිස්",
  my: "ဂျာဗစ်",
  km: "ចាវីស",
  lo: "ຈາວີສ",
};

export function resolveSystemLocale(rawLocale?: string): string {
  if (rawLocale && rawLocale.trim()) return rawLocale.trim();
  const injected = typeof process !== "undefined" ? process.env.JARVIS_SYSTEM_LOCALE : "";
  if (injected && injected.trim()) return injected.trim();
  try {
    return Intl.DateTimeFormat().resolvedOptions().locale || "en";
  } catch {
    return "en";
  }
}

export function defaultAgentDisplayName(locale?: string): string {
  const raw = resolveSystemLocale(locale).replace(/_/g, "-");
  if (/^zh/i.test(raw)) {
    return /hant|tw|hk|mo/i.test(raw) ? "賈維斯" : "贾维斯";
  }
  const language = raw.split("-")[0].toLowerCase();
  return AGENT_NAME_BY_LANGUAGE[language] || "Bit Jarvis";
}
