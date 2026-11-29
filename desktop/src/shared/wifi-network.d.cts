export interface WifiExecResult { stdout: string }
export type WifiExec = (command: string, args: string[]) => Promise<WifiExecResult>;
export function detectWifiConnection(options?: {
  platform?: NodeJS.Platform | string;
  exec?: WifiExec;
}): Promise<boolean>;
export function isWifiConnection(options?: {
  platform?: NodeJS.Platform | string;
  exec?: WifiExec;
}): Promise<boolean>;
export function parseWindowsWlan(output: string): boolean;
export function parseMacWifiDevice(output: string): string | null;
export function parseLinuxNmcli(output: string): boolean;
