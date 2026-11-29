"use strict";

const { execFile } = require("child_process");

const EXEC_TIMEOUT_MS = 4000;
const WIFI_CACHE_MS = 30_000;
let _cachedWifi = null;
let _inFlight = null;

function runCommand(command, args) {
  return new Promise((resolve, reject) => {
    execFile(command, args, {
      timeout: EXEC_TIMEOUT_MS,
      windowsHide: true,
      maxBuffer: 64 * 1024,
      encoding: "utf8",
    }, (error, stdout) => {
      if (error) reject(error);
      else resolve({ stdout: String(stdout || "") });
    });
  });
}

function parseWindowsWlan(output) {
  // A connected interface has an SSID line; BSSID and disconnected adapters do
  // not satisfy this anchored expression. Network names are never logged.
  return /^\s*SSID\s+:\s+\S.*$/mi.test(String(output || ""));
}

function parseMacWifiDevice(output) {
  const match = /Hardware Port:\s*(?:Wi-Fi|AirPort)\s*\r?\nDevice:\s*([A-Za-z0-9]+)/i
    .exec(String(output || ""));
  return match?.[1] || null;
}

function parseLinuxNmcli(output) {
  return String(output || "").split(/\r?\n/).some((line) => {
    const [, type, state] = line.split(":");
    return type === "wifi" && state === "connected";
  });
}

/**
 * Best-effort, fail-closed Wi-Fi detection. Returning false only disables
 * background downloading; the user can always explicitly download an update.
 */
async function detectWifiConnection({ platform = process.platform, exec = runCommand } = {}) {
  try {
    if (platform === "win32") {
      const { stdout } = await exec("netsh", ["wlan", "show", "interfaces"]);
      return parseWindowsWlan(stdout);
    }
    if (platform === "darwin") {
      const hardware = await exec("networksetup", ["-listallhardwareports"]);
      const device = parseMacWifiDevice(hardware.stdout);
      if (!device) return false;
      const current = await exec("networksetup", ["-getairportnetwork", device]);
      return /Current\s+(?:Wi-Fi|AirPort)\s+Network\s*:/i.test(current.stdout);
    }
    if (platform === "linux") {
      const { stdout } = await exec("nmcli", ["-t", "-f", "DEVICE,TYPE,STATE", "device", "status"]);
      return parseLinuxNmcli(stdout);
    }
  } catch {
    // No Wi-Fi utility, permission failure, disconnected adapter or timeout.
  }
  return false;
}

async function isWifiConnection(options = {}) {
  const now = Date.now();
  if (_cachedWifi && now - _cachedWifi.checkedAt < WIFI_CACHE_MS) return _cachedWifi.value;
  if (_inFlight) return _inFlight;
  _inFlight = detectWifiConnection(options)
    .then((value) => {
      _cachedWifi = { checkedAt: Date.now(), value };
      return value;
    })
    .finally(() => {
      _inFlight = null;
    });
  return _inFlight;
}

module.exports = {
  detectWifiConnection,
  isWifiConnection,
  parseWindowsWlan,
  parseMacWifiDevice,
  parseLinuxNmcli,
};
