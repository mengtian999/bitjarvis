import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const strict = process.argv.includes("--strict");

function flattenKeys(obj, prefix = "", out = new Map()) {
  for (const [key, value] of Object.entries(obj || {})) {
    const full = prefix ? `${prefix}.${key}` : key;
    if (value && typeof value === "object" && !Array.isArray(value)) {
      flattenKeys(value, full, out);
    } else {
      out.set(full, value);
    }
  }
  return out;
}

function placeholdersOf(text) {
  if (typeof text !== "string") return [];
  return [...new Set([...text.matchAll(/\{([A-Za-z0-9_]+)\}/g)].map((m) => m[1]))].sort();
}

function readJson(filePath) {
  return JSON.parse(fs.readFileSync(filePath, "utf-8").replace(/^﻿/, ""));
}

let errors = 0;
let warnings = 0;

function checkGroup({ label, dir, baseFile, fileFilter }) {
  const basePath = path.join(dir, baseFile);
  const base = flattenKeys(readJson(basePath));
  const files = fs.readdirSync(dir).filter(fileFilter).sort();
  console.log(`\n[${label}] base=${baseFile} (${base.size} keys), ${files.length} locale files`);

  for (const file of files) {
    if (file === baseFile) continue;
    const fullPath = path.join(dir, file);
    let data;
    try {
      data = readJson(fullPath);
    } catch (err) {
      console.error(`  ERROR ${file}: invalid JSON (${err.message})`);
      errors++;
      continue;
    }
    const flat = flattenKeys(data);
    const missing = [...base.keys()].filter((key) => !flat.has(key));
    const extra = [...flat.keys()].filter((key) => !base.has(key));
    const mismatched = [];
    for (const [key, baseValue] of base) {
      if (!flat.has(key)) continue;
      const a = placeholdersOf(baseValue).join(",");
      const b = placeholdersOf(flat.get(key)).join(",");
      if (a !== b) mismatched.push(key);
    }
    if (missing.length > 0) {
      warnings++;
      console.log(`  WARN  ${file}: ${missing.length} missing keys (fallback to en)${strict ? " [strict]" : ""}`);
      if (strict) errors++;
      if (process.env.PARITY_VERBOSE === "1") {
        console.log(`        ${missing.slice(0, 12).join(", ")}${missing.length > 12 ? " …" : ""}`);
      }
    }
    if (extra.length > 0 && process.env.PARITY_VERBOSE === "1") {
      console.log(`  INFO  ${file}: ${extra.length} extra keys`);
    }
    if (mismatched.length > 0) {
      errors++;
      console.error(`  ERROR ${file}: placeholder mismatch on ${mismatched.length} keys: ${mismatched.slice(0, 8).join(", ")}${mismatched.length > 8 ? " …" : ""}`);
    }
    if (missing.length === 0 && mismatched.length === 0) {
      console.log(`  OK    ${file}`);
    }
  }
}

checkGroup({
  label: "desktop",
  dir: path.join(rootDir, "desktop/src/locales"),
  baseFile: "en.json",
  fileFilter: (f) => f.endsWith(".json"),
});

checkGroup({
  label: "im",
  dir: path.join(rootDir, "im/lib/l10n"),
  baseFile: "intl_en.arb",
  fileFilter: (f) => f.endsWith(".arb"),
});

console.log(`\nparity summary: ${errors} error(s), ${warnings} warning(s)${strict ? " (strict)" : ""}`);
process.exit(errors > 0 ? 1 : 0);
