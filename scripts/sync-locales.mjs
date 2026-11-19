import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const DESKTOP_DIR = path.join(rootDir, "desktop/src/locales");
const IM_DIR = path.join(rootDir, "im/lib/l10n");

const args = process.argv.slice(2);
const dryRun = args.includes("--dry-run");
const onlyIm = args.includes("--im");
const onlyDesktop = args.includes("--desktop-only");
const localesArg = args.find((a) => a.startsWith("--locales="));
const selectedLocales = localesArg ? localesArg.split("=")[1].split(",").map((s) => s.trim()).filter(Boolean) : null;

const ENDPOINT = process.env.JARVIS_TRANSLATE_ENDPOINT || "";
const MODEL = process.env.JARVIS_TRANSLATE_MODEL || "";
const API_KEY = process.env.JARVIS_TRANSLATE_API_KEY || "";
const BATCH_SIZE = 20;

const LOCKED_TERMS = ["Bit Jarvis", "Jarvis", "Ollama", "Matrix", "Tuwunel", "AppService"];

function flattenKeys(obj, prefix = "", out = new Map()) {
  for (const [key, value] of Object.entries(obj || {})) {
    const full = prefix ? `${prefix}.${key}` : key;
    if (value && typeof value === "object") {
      flattenKeys(value, full, out);
    } else {
      out.set(full, value);
    }
  }
  return out;
}

function setNested(obj, dotPath, value) {
  const keys = dotPath.split(".");
  let cursor = obj;
  for (let i = 0; i < keys.length - 1; i++) {
    const key = keys[i];
    if (typeof cursor[key] !== "object" || cursor[key] === null) {
      cursor[key] = /^\d+$/.test(keys[i + 1]) ? [] : {};
    }
    cursor = cursor[key];
  }
  cursor[keys[keys.length - 1]] = value;
}

function protectPlaceholders(text) {
  const tokens = [];
  const lockTerms = (input) => {
    let out = input;
    for (const term of LOCKED_TERMS) {
      out = out.replaceAll(term, (match) => {
        tokens.push(match);
        return `⟦${tokens.length - 1}⟧`;
      });
    }
    return out;
  };
  let protectedText = lockTerms(String(text));
  protectedText = protectedText.replace(/\{[A-Za-z0-9_]+\}/g, (match) => {
    tokens.push(match);
    return `⟦${tokens.length - 1}⟧`;
  });
  return { protectedText, tokens };
}

function restorePlaceholders(text, tokens) {
  let out = String(text ?? "");
  for (let i = 0; i < tokens.length; i++) {
    out = out.replaceAll(`⟦${i}⟧`, tokens[i]);
  }
  return out;
}

async function translateBatch(entries, targetLanguage) {
  const payload = entries.map(({ key, text }) => {
    const { protectedText, tokens } = protectPlaceholders(text);
    return { key, text: protectedText, tokens };
  });
  const body = {
    model: MODEL,
    temperature: 0.2,
    messages: [
      {
        role: "system",
        content:
          `You are a professional software localization translator. Translate each JSON string value into ${targetLanguage}. `
          + "Return ONLY a JSON object mapping each key to its translated string. "
          + "Keep the ⟦n⟧ sentinel tokens exactly as-is and in the same positions. "
          + "Keep technical meaning, tone concise for UI labels.",
      },
      {
        role: "user",
        content: JSON.stringify(Object.fromEntries(payload.map((p) => [p.key, p.text]))),
      },
    ],
  };
  const res = await fetch(ENDPOINT, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      ...(API_KEY ? { Authorization: `Bearer ${API_KEY}` } : {}),
    },
    body: JSON.stringify(body),
  });
  if (!res.ok) {
    throw new Error(`translate endpoint returned ${res.status}: ${await res.text().catch(() => "")}`);
  }
  const data = await res.json();
  const content = data?.choices?.[0]?.message?.content;
  if (typeof content !== "string") throw new Error("translate endpoint returned no content");
  const jsonText = content.trim().replace(/^```(?:json)?/i, "").replace(/```$/, "").trim();
  const translated = JSON.parse(jsonText);
  if (!translated || typeof translated !== "object" || Array.isArray(translated)) {
    throw new Error("translate endpoint returned a non-object JSON payload");
  }
  return payload.map(({ key, text: sourceText, tokens }) => {
    const value = translated[key];
    if (typeof value !== "string") {
      throw new Error(`translate endpoint returned no string for ${key}`);
    }
    const actualSentinels = value.match(/⟦\d+⟧/g) || [];
    const expectedSentinels = tokens.map((_, index) => `⟦${index}⟧`);
    if (actualSentinels.length !== expectedSentinels.length
      || expectedSentinels.some((token) => !actualSentinels.includes(token))) {
      throw new Error(`translate endpoint changed protected tokens for ${key}`);
    }
    const restored = restorePlaceholders(value, tokens);
    if (String(sourceText).trim() && !restored.trim()) {
      throw new Error(`translate endpoint returned an empty translation for ${key}`);
    }
    return { key, text: restored };
  });
}

async function translateEntries(entries, targetLanguage) {
  const result = new Map();
  for (let i = 0; i < entries.length; i += BATCH_SIZE) {
    const batch = entries.slice(i, i + BATCH_SIZE);
    const translated = await translateBatch(batch, targetLanguage);
    for (const item of translated) result.set(item.key, item.text);
    console.log(`    ${result.size}/${entries.length} keys translated`);
  }
  return result;
}

function readJson(filePath) {
  return JSON.parse(fs.readFileSync(filePath, "utf-8").replace(/^\uFEFF/, ""));
}

async function syncDesktopLocales() {
  const base = flattenKeys(readJson(path.join(DESKTOP_DIR, "en.json")));
  const files = fs.readdirSync(DESKTOP_DIR).filter((f) => f.endsWith(".json") && f !== "en.json").sort();
  const targets = selectedLocales ? files.filter((f) => selectedLocales.includes(f.replace(/\.json$/, ""))) : files;
  console.log(`[desktop] ${targets.length} target locales`);

  for (const file of targets) {
    const locale = file.replace(/\.json$/, "");
    const fullPath = path.join(DESKTOP_DIR, file);
    const existing = fs.existsSync(fullPath) ? readJson(fullPath) : {};
    const flat = flattenKeys(existing);
    const missing = [...base.entries()]
      .filter(([key]) => !flat.has(key))
      .map(([key, text]) => ({ key, text }));
    console.log(`  ${locale}: ${missing.length} missing keys`);
    if (dryRun || missing.length === 0) continue;
    const translated = await translateEntries(missing, locale);
    const merged = structuredClone(existing);
    for (const [key, text] of translated) setNested(merged, key, text);
    fs.writeFileSync(fullPath, JSON.stringify(merged, null, 2) + "\n", "utf-8");
    console.log(`  ${locale}: written ${translated.size} keys`);
  }
}

async function syncImLocales() {
  const baseArb = readJson(path.join(IM_DIR, "intl_en.arb"));
  const base = new Map(Object.entries(baseArb).filter(([k]) => !k.startsWith("@")));
  const files = fs.readdirSync(IM_DIR).filter((f) => f.endsWith(".arb") && f !== "intl_en.arb").sort();
  const targets = selectedLocales ? files.filter((f) => selectedLocales.includes(f.replace(/^intl_|\.arb$/g, ""))) : files;
  console.log(`[im] ${targets.length} target locales`);

  for (const file of targets) {
    const fullPath = path.join(IM_DIR, file);
    const existing = readJson(fullPath);
    const missing = [...base.entries()]
      .filter(([key]) => !(key in existing))
      .map(([key, text]) => ({ key, text }));
    console.log(`  ${file}: ${missing.length} missing keys`);
    if (dryRun || missing.length === 0) continue;
    const translated = await translateEntries(missing, file.replace(/^intl_|\.arb$/g, ""));
    const merged = { ...existing };
    for (const [key, text] of translated) {
      merged[key] = text;
      const metaKey = `@${key}`;
      if (!(metaKey in merged) && baseArb[metaKey]) merged[metaKey] = baseArb[metaKey];
    }
    fs.writeFileSync(fullPath, "﻿" + JSON.stringify(merged, null, 2) + "\n", "utf-8");
    console.log(`  ${file}: written ${translated.size} keys`);
  }
}

if (!dryRun && (!ENDPOINT || !MODEL)) {
  console.error("Missing translation endpoint configuration.");
  console.error("Set JARVIS_TRANSLATE_ENDPOINT (OpenAI-compatible /v1/chat/completions URL), JARVIS_TRANSLATE_MODEL, and optionally JARVIS_TRANSLATE_API_KEY.");
  console.error("Use --dry-run to inspect missing keys without translating.");
  process.exit(2);
}

if (!onlyIm) await syncDesktopLocales();
if (!onlyDesktop) await syncImLocales();
console.log("sync-locales done.");
