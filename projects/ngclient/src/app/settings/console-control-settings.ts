/**
 * The legacy on/off server setting for console control. A server that knows the levels keeps it
 * in step with the level: it is "True" for every level but "Full".
 */
export const DISABLE_CONSOLE_CONTROL_KEY = 'disable-console-control';

/**
 * The server setting with how much a connected console may do, on servers with the
 * "v1:serversettings:console-control-level" API extension.
 */
export const CONSOLE_CONTROL_LEVEL_KEY = 'console-control-level';

/**
 * The console control levels, from the most to the least the console may do:
 * - Full: everything, including using the machine's API through the connection
 * - NoProxy: API requests through the connection are rejected
 * - NoBackups: as NoProxy, and the console cannot manage backups, install updates or queue restore tests.
 *   This is what the legacy setting did.
 * - ReportingOnly: the console can only push what is needed to report to it
 */
export const CONSOLE_CONTROL_LEVELS = ['Full', 'NoProxy', 'NoBackups', 'ReportingOnly'] as const;

export type ConsoleControlLevel = (typeof CONSOLE_CONTROL_LEVELS)[number];

function isTrue(value: unknown): boolean {
  return typeof value === 'string' && value.trim().toLowerCase() === 'true';
}

function parseLevel(value: unknown): ConsoleControlLevel | null {
  if (typeof value !== 'string') return null;
  const name = value.trim().toLowerCase();
  return CONSOLE_CONTROL_LEVELS.find((level) => level.toLowerCase() === name) ?? null;
}

/**
 * The value of the legacy setting that goes with a level.
 */
export function toLegacyDisabled(level: ConsoleControlLevel): boolean {
  return level !== 'Full';
}

/**
 * Reads the console control level from the server settings map, the same way the server does:
 * the legacy setting decides when the level is missing, unknown or disagrees with it. A server
 * without the levels only has the legacy setting, which is "NoBackups" when set.
 */
export function toConsoleControlLevel(serverSettings: Record<string, unknown> | null | undefined): ConsoleControlLevel {
  const legacyDisabled = isTrue(serverSettings?.[DISABLE_CONSOLE_CONTROL_KEY]);
  const level = parseLevel(serverSettings?.[CONSOLE_CONTROL_LEVEL_KEY]);

  if (level !== null && toLegacyDisabled(level) === legacyDisabled) return level;
  return legacyDisabled ? 'NoBackups' : 'Full';
}

/**
 * The settings to send to store a level. The legacy setting goes with it, so the two agree
 * in the settings held here before the server sends them back.
 */
export function toConsoleControlLevelSettings(level: ConsoleControlLevel): Record<string, string> {
  return {
    [CONSOLE_CONTROL_LEVEL_KEY]: level,
    [DISABLE_CONSOLE_CONTROL_KEY]: toLegacyDisabled(level) ? 'True' : 'False',
  };
}
