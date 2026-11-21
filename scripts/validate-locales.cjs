#!/usr/bin/env node
// Validate desktop locale files against en.json:
//  1. every file must parse as JSON
//  2. report missing leaf keys (relative to en.json)
//  3. check {placeholder} integrity for keys present in both files
//
// Usage: node scripts/validate-locales.cjs [--json]
// Exit code: 0 = all checks passed, 1 = problems found.

const fs = require("fs");
const path = require("path");

const LOCALES_DIR = path.join(__dirname, "..", "desktop", "src", "locales");

function flat(obj, prefix = "") {
  const out = {};
  for (const k of Object.keys(obj)) {
    const key = prefix ? prefix + "." + k : k;
    const v = obj[k];
    if (v !== null && typeof v === "object" && !Array.isArray(v)) {
      Object.assign(out, flat(v, key));
    } else {
      out[key] = v;
    }
  }
  return out;
}

const enPath = path.join(LOCALES_DIR, "en.json");
const en = flat(JSON.parse(fs.readFileSync(enPath, "utf8")));
const enKeys = Object.keys(en);

let problems = 0;
const report = [];

for (const f of fs.readdirSync(LOCALES_DIR).filter((f) => f.endsWith(".json"))) {
  const file = path.join(LOCALES_DIR, f);
  let raw;
  try {
    raw = JSON.parse(fs.readFileSync(file, "utf8"));
  } catch (e) {
    report.push({ file: f, error: "PARSE FAIL: " + e.message });
    problems++;
    continue;
  }
  const d = flat(raw);
  const missing = enKeys.filter((k) => !(k in d) || (d[k] === "" && en[k] !== ""));
  let phBad = 0;
  const phBadKeys = [];
  for (const k of enKeys) {
    if (!(k in d) || typeof d[k] !== "string" || typeof en[k] !== "string") continue;
    const need = en[k].match(/\{[a-zA-Z]+\}/g) || [];
    const have = d[k].match(/\{[a-zA-Z]+\}/g) || [];
    const lost = need.filter((p) => !have.includes(p));
    if (lost.length) {
      phBad += lost.length;
      phBadKeys.push({ key: k, lost });
    }
  }
  if (missing.length || phBad) {
    problems++;
    report.push({ file: f, missingCount: missing.length, missingSample: missing.slice(0, 20), placeholderIssues: phBad, placeholderKeys: phBadKeys.slice(0, 10) });
  } else {
    report.push({ file: f, missingCount: 0, placeholderIssues: 0 });
  }
}

if (process.argv.includes("--json")) {
  console.log(JSON.stringify(report, null, 2));
} else {
  for (const r of report) {
    if (r.error) console.log(r.file, r.error);
    else if (r.missingCount || r.placeholderIssues)
      console.log(r.file, "missing=" + r.missingCount, "placeholderIssues=" + r.placeholderIssues);
  }
  console.log(problems ? problems + " file(s) need attention" : "all locale files OK");
}
process.exit(problems ? 1 : 0);
