import fs from "fs";
import path from "path";

/**
 * Runtime-dead file extensions that can never be loaded from node_modules
 * at server runtime: .ts/.mts/.cts source (Node refuses type stripping inside
 * node_modules), .map source maps (server ships with --enable-source-maps
 * never set), and .md docs (no runtime code path in node_modules reads
 * package-bundled markdown; the only .md reader in the dependency tree is a
 * vendored CLI --help path the server process never executes).
 */
const RUNTIME_DEAD_EXTENSIONS = new Set([".ts", ".mts", ".cts", ".map", ".md"]);

/**
 * Basename prefixes that must be kept even when their extension matches
 * RUNTIME_DEAD_EXTENSIONS, to preserve third-party license/notice compliance
 * (e.g. LICENSE.md, LICENSE, NOTICE, COPYING.md).
 */
const PROTECTED_PREFIX_PATTERN = /^(license|licence|copying|notice)/i;

const DOC_BASENAME_PATTERN = /^(readme|changelog|changes|history|authors|contributors|contributing|code_of_conduct|maintainers)(\.|$)/i;

const PRUNABLE_DIR_NAMES = new Set([
  "docs",
  "doc",
  "test",
  "tests",
  "__tests__",
  "example",
  "examples",
  "coverage",
]);

export function shouldPruneDocFile(fileName) {
  if (PROTECTED_PREFIX_PATTERN.test(fileName)) return false;
  const ext = path.extname(fileName).toLowerCase();
  // 只裁文档本体，别把 changelog.js / readme.js 这类真代码一起带走。
  if (ext !== ".md" && ext !== ".markdown" && ext !== ".txt") return false;
  return DOC_BASENAME_PATTERN.test(fileName);
}

export function shouldPruneDirName(dirName) {
  return PRUNABLE_DIR_NAMES.has(dirName.toLowerCase());
}

/**
 * 编译产物目录：里面有名为 doc/tests/examples 的子目录时，也是真代码
 * （典型：yaml 的 dist/doc/directives.js），不能当文档裁掉。
 */
const CODE_DIR_NAMES = new Set(["dist", "lib", "build", "esm", "cjs", "mjs", "out", "src"]);

function measureTree(rootDir) {
  let files = 0;
  let size = 0;
  const stack = [rootDir];
  while (stack.length > 0) {
    const dir = stack.pop();
    let entries;
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const entry of entries) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        stack.push(full);
      } else if (entry.isFile()) {
        files++;
        try {
          size += fs.statSync(full).size || 0;
        } catch {}
      }
    }
  }
  return { files, size };
}

/**
 * Pure predicate: does this file basename represent dead weight that the
 * server bundle can never load at runtime from within node_modules?
 *
 * @param {string} fileName - basename only (not a path).
 * @returns {boolean}
 */
export function shouldPruneRuntimeDeadFile(fileName) {
  if (PROTECTED_PREFIX_PATTERN.test(fileName)) return false;
  const ext = path.extname(fileName).toLowerCase();
  return RUNTIME_DEAD_EXTENSIONS.has(ext);
}

/**
 * Recursively walk a node_modules directory and delete files/symlinks that
 * shouldPruneRuntimeDeadFile flags. Directories emptied by this pass are
 * removed too. Does not follow symlinked directories (fs.readdirSync with
 * withFileTypes reports a symlink-to-directory's isDirectory() as false, so
 * it is treated as a leaf entry and never recursed into).
 *
 * @param {string} nmDir - absolute path to a node_modules directory.
 * @returns {{ removedFiles: number, removedSize: number }}
 */
export function pruneRuntimeDeadFiles(nmDir) {
  let removedFiles = 0;
  let removedSize = 0;

  const stripDocsAndTests = process.env.JARVIS_SKIP_NM_STRIP !== "1";

  function walk(dir, inCodeDir = false) {
    let entries;
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }

    for (const entry of entries) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        const childInCodeDir = inCodeDir || CODE_DIR_NAMES.has(entry.name.toLowerCase());
        if (stripDocsAndTests && !inCodeDir && shouldPruneDirName(entry.name)) {
          const stats = measureTree(full);
          try {
            fs.rmSync(full, { recursive: true, force: true });
            removedFiles += stats.files;
            removedSize += stats.size;
          } catch {
            // Best-effort: directory may be locked or already gone; not fatal.
          }
          continue;
        }
        walk(full, childInCodeDir);
        try {
          const remaining = fs.readdirSync(full);
          if (remaining.length === 0) fs.rmdirSync(full);
        } catch {
          // Best-effort: directory may be gone already or non-empty due to a
          // concurrent process; not fatal to the prune pass.
        }
      } else if (entry.isFile() || entry.isSymbolicLink()) {
        if (
          shouldPruneRuntimeDeadFile(entry.name) ||
          (stripDocsAndTests && shouldPruneDocFile(entry.name))
        ) {
          try {
            const size = entry.isFile() ? (fs.statSync(full).size || 0) : 0;
            fs.unlinkSync(full);
            removedFiles++;
            removedSize += size;
          } catch {
            // Best-effort: file may already be gone; not fatal to the prune pass.
          }
        }
      }
    }
  }

  walk(nmDir);
  return { removedFiles, removedSize };
}
