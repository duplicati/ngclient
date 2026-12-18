import { describe, expect, it } from 'vitest';
import {
  allowedConsoleOrigins,
  allowedMachineServerOrigins,
  isAllowedMachineServerUrl,
  RelayAllowlistEnvironment,
} from './relay-allowlist.util';

const environment = (overrides: Partial<RelayAllowlistEnvironment>): RelayAllowlistEnvironment => ({
  machineServerUrl: '${WS_URL}',
  consoleOrigins: ['https://console.example.com'],
  consoleOriginsOverride: '${CONSOLE_ORIGINS}',
  machineServerOrigins: ['wss://gateway.example.com'],
  ...overrides,
});

describe('relay allowlist', () => {
  it('uses the console origins of the environment file when the build gave none', () => {
    expect(allowedConsoleOrigins(environment({}))).toEqual(['https://console.example.com']);
    expect(allowedConsoleOrigins(environment({ consoleOriginsOverride: '' }))).toEqual([
      'https://console.example.com',
    ]);
  });

  it('replaces the console origins with the ones the build gave', () => {
    const origins = allowedConsoleOrigins(
      environment({ consoleOriginsOverride: 'https://one.example.com, https://two.example.com:8443/path ,' })
    );

    expect(origins).toEqual(['https://one.example.com', 'https://two.example.com:8443']);
  });

  it('leaves out entries that are not URLs', () => {
    expect(allowedConsoleOrigins(environment({ consoleOrigins: ['not a url', 'https://console.example.com'] }))).toEqual([
      'https://console.example.com',
    ]);
  });

  it('adds the machine server the build gave to the ones of the environment file', () => {
    expect(allowedMachineServerOrigins(environment({}))).toEqual(['wss://gateway.example.com']);
    expect(allowedMachineServerOrigins(environment({ machineServerUrl: 'wss://own.example.com/portal' }))).toEqual([
      'wss://gateway.example.com',
      'wss://own.example.com',
    ]);
  });

  it('accepts a machine server address on an allowed machine server', () => {
    const allowed = ['wss://gateway.example.com', 'ws://localhost:5003'];

    expect(isAllowedMachineServerUrl('wss://gateway.example.com/portal', allowed)).toBe(true);
    expect(isAllowedMachineServerUrl('ws://localhost:5003/portal', allowed)).toBe(true);
  });

  it.each([
    'wss://attacker.example.net/portal',
    'wss://gateway.example.com.attacker.example.net/portal',
    'wss://gateway.example.com:8443/portal',
    'ws://gateway.example.com/portal',
    'https://gateway.example.com/portal',
    'wss://gateway.example.com@attacker.example.net/portal',
    'not a url',
    '',
  ])('refuses the machine server address %s', (url) => {
    expect(isAllowedMachineServerUrl(url, ['wss://gateway.example.com'])).toBe(false);
  });
});
