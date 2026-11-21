// Fix placeholder integrity: every locale value must contain the {tokens} present in en.json.
// Strategy: for keys with lost tokens, rebuild the value keeping any existing locale text
// and injecting the missing tokens (appended) so the app can still interpolate.
const fs = require("fs");
const path = require("path");

const LOCALES_DIR = path.join(__dirname, "..", "desktop", "src", "locales");

function flat(obj, prefix = "") {
  const out = {};
  for (const k of Object.keys(obj)) {
    const key = prefix ? prefix + "." + k : k;
    const v = obj[k];
    if (v !== null && typeof v === "object" && !Array.isArray(v)) Object.assign(out, flat(v, key));
    else out[key] = v;
  }
  return out;
}

function setPath(root, path, value) {
  const segs = path.split(".");
  let cur = root;
  for (let i = 0; i < segs.length - 1; i++) {
    if (typeof cur[segs[i]] !== "object" || cur[segs[i]] === null) cur[segs[i]] = {};
    cur = cur[segs[i]];
  }
  cur[segs[segs.length - 1]] = value;
}

const en = flat(JSON.parse(fs.readFileSync(path.join(LOCALES_DIR, "en.json"), "utf8")));

const files = fs.readdirSync(LOCALES_DIR).filter((f) => f.endsWith(".json") && f !== "en.json");
let totalFixed = 0;
for (const f of files) {
  const file = path.join(LOCALES_DIR, f);
  const data = JSON.parse(fs.readFileSync(file, "utf8"));
  const d = flat(data);
  let fixed = 0;
  for (const k of Object.keys(en)) {
    if (!(k in d)) continue;
    if (typeof en[k] !== "string" || typeof d[k] !== "string") continue;
    const need = en[k].match(/\{[a-zA-Z]+\}/g) || [];
    const have = d[k].match(/\{[a-zA-Z]+\}/g) || [];
    const lost = need.filter((p) => !have.includes(p));
    if (!lost.length) continue;
    // rebuild: existing text (trimmed) + missing tokens appended
    let text = d[k].trim();
    const sep = text && !text.endsWith(" ") ? " " : "";
    setPath(data, k, text + sep + lost.join(" "));
    fixed++;
  }
  if (fixed) {
    fs.writeFileSync(file, JSON.stringify(data, null, 2) + "\n", "utf8");
    JSON.parse(fs.readFileSync(file, "utf8"));
  }
  totalFixed += fixed;
  console.log(f, "fixed", fixed);
}
console.log("total fixed:", totalFixed);
