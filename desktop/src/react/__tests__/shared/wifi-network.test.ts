import { describe, expect, it, vi } from 'vitest';
import {
  detectWifiConnection,
  parseLinuxNmcli,
  parseMacWifiDevice,
  parseWindowsWlan,
} from '../../../shared/wifi-network.cjs';

describe('desktop Wi-Fi detection', () => {
  it('recognizes a connected Windows WLAN interface without exposing its SSID', () => {
    expect(parseWindowsWlan(`
    Name                   : Wi-Fi
    State                  : connected
    SSID                   : PrivateNetwork
    BSSID                  : 00:00:00:00:00:00
`)).toBe(true);
    expect(parseWindowsWlan('State: connected\nBSSID: 00:00:00:00:00:00')).toBe(false);
    expect(parseWindowsWlan('There is 0 interface on the system')).toBe(false);
  });

  it('uses netsh on Windows and fails closed on command errors', async () => {
    const exec = vi.fn(async () => ({ stdout: 'SSID : HomeNetwork' }));
    await expect(detectWifiConnection({ platform: 'win32', exec })).resolves.toBe(true);
    expect(exec).toHaveBeenCalledWith('netsh', ['wlan', 'show', 'interfaces']);

    const failed = vi.fn(async () => { throw new Error('unavailable'); });
    await expect(detectWifiConnection({ platform: 'win32', exec: failed })).resolves.toBe(false);
  });

  it('finds the macOS Wi-Fi device and checks its current association', async () => {
    expect(parseMacWifiDevice('Hardware Port: Wi-Fi\nDevice: en0\nEthernet Address: 00:00:00:00:00:00'))
      .toBe('en0');
    const exec = vi.fn()
      .mockResolvedValueOnce({ stdout: 'Hardware Port: Wi-Fi\nDevice: en0' })
      .mockResolvedValueOnce({ stdout: 'Current Wi-Fi Network: HomeNetwork' });

    await expect(detectWifiConnection({ platform: 'darwin', exec })).resolves.toBe(true);
    expect(exec).toHaveBeenNthCalledWith(2, 'networksetup', ['-getairportnetwork', 'en0']);
  });

  it('accepts only connected Wi-Fi from NetworkManager output', () => {
    expect(parseLinuxNmcli('eth0:ethernet:connected\nwlp3s0:wifi:connected')).toBe(true);
    expect(parseLinuxNmcli('eth0:ethernet:connected\nwlp3s0:wifi:disconnected')).toBe(false);
    expect(parseLinuxNmcli('ppp0:gsm:connected')).toBe(false);
  });
});
