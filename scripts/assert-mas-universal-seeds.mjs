#!/usr/bin/env node
/**
 * MAS Universal ships both arch seed kits in one Resources/seed/ directory.
 * The renderer archive name is platform-agnostic (`renderer-<version>.tar.gz`),
 * so the two kits must carry identical renderer bytes; otherwise the second
 * extraResources copy would silently overwrite the first and one arch's
 * signed manifest would fail at first launch.
 */
import crypto from "crypto";
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
import { seedManifestFileName } from "./build-server-artifact.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

function sha256File(filePath) {
  return crypto.createHash("sha256").update(fs.readFileSync(filePath)).digest("hex");
}

function readKit(arch) {
  const dir = path.join(ROOT, "dist-server-artifact", `mac-${arch}`);
  const manifestName = seedManifestFileName(`darwin-${arch}`);
  const manifestPath = path.join(dir, manifestName);
  const sigPath = `${manifestPath}.sig`;
  if (!fs.existsSync(manifestPath) || !fs.existsSync(sigPath)) {
    throw new Error(`[assert-mas-universal-seeds] missing ${arch} seed manifest: ${manifestPath}`);
  }
  const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
  const renderer = manifest?.artifacts?.renderer;
  const server = manifest?.artifacts?.server && Object.values(manifest.artifacts.server)[0];
  if (!renderer?.path || !server?.path) {
    throw new Error(`[assert-mas-universal-seeds] ${arch} manifest is missing renderer/server entries`);
  }
  const rendererPath = path.join(dir, renderer.path);
  const serverPath = path.join(dir, server.path);
  if (!fs.existsSync(rendererPath) || !fs.existsSync(serverPath)) {
    throw new Error(`[assert-mas-universal-seeds] ${arch} seed archives missing under ${dir}`);
  }
  return {
    arch,
    rendererName: renderer.path,
    rendererSha256: sha256File(rendererPath),
    serverName: server.path,
  };
}

const arm64 = readKit("arm64");
const x64 = readKit("x64");
if (arm64.rendererName !== x64.rendererName) {
  throw new Error(
    `[assert-mas-universal-seeds] renderer archive names differ: ${arm64.rendererName} vs ${x64.rendererName}`,
  );
}
if (arm64.rendererSha256 !== x64.rendererSha256) {
  throw new Error(
    "[assert-mas-universal-seeds] arm64/x64 renderer archives are not identical; "
      + "Universal packaging would overwrite one kit's renderer and break seed verification.",
  );
}
if (arm64.serverName === x64.serverName) {
  throw new Error(
    `[assert-mas-universal-seeds] server archive names collided: ${arm64.serverName}`,
  );
}
console.log(
  `[assert-mas-universal-seeds] OK — ${arm64.serverName} + ${x64.serverName}, shared ${arm64.rendererName}`,
);
