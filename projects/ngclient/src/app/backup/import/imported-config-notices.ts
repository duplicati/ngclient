/**
 * Something an imported configuration does on this machine that the user should know about
 * before the configuration is saved or used.
 */
export type ImportedConfigNotice = {
  /** A script or program the server runs, a file it writes, or where it keeps the local database */
  kind: 'script' | 'program' | 'file-write' | 'database';
  /** The option name, without leading dashes */
  option: string;
  /** The path the option points to */
  value: string;
};

/** The parts of an imported configuration that can hold the options */
export type ImportedConfigLike = {
  Settings?: Array<{ Name?: string | null; Value?: string | null }> | null;
  TargetURL?: string | null;
  AdditionalTargetURLs?: Array<{ TargetUrl?: string | null }> | null;
  Sources?: Array<string> | null;
};

// The run-script module runs its scripts for every operation, including listing the versions for
// a restore. Every option of the module counts as a script, so a new one is not missed, except
// the ones known to only configure how the scripts run.
const SCRIPT_OPTION_PREFIX = 'run-script-';
const SCRIPT_SETTING_OPTIONS = [
  'run-script-timeout',
  'run-script-with-arguments',
  'run-script-log-level',
  'run-script-log-filter',
  'run-script-result-output-format',
];

const KINDS = new Map<string, ImportedConfigNotice['kind']>([
  // The executables the rclone destination and the GPG encryption module start
  ['rclone-executable', 'program'],
  ['gpg-program-path', 'program'],
  // The WebDAV destination writes the server response to this path, and the path is not restricted
  ['debug-propfind-file', 'file-write'],
  ['log-file', 'file-write'],
  // The local database is created at this path, and deleting the database deletes the file there
  ['dbpath', 'database'],
]);

function kindOf(option: string): ImportedConfigNotice['kind'] | undefined {
  if (option.startsWith(SCRIPT_OPTION_PREFIX)) return SCRIPT_SETTING_OPTIONS.includes(option) ? undefined : 'script';
  return KINDS.get(option);
}

function decode(value: string) {
  try {
    return decodeURIComponent(value.replace(/\+/g, ' '));
  } catch {
    return value;
  }
}

/** The options given in the query string of a destination or source URL */
function urlOptions(url: string | null | undefined): [string, string][] {
  const query = url?.split('?').slice(1).join('?') ?? '';
  return query
    .split('&')
    .filter((part) => part.length > 0)
    .map((part) => {
      const separator = part.indexOf('=');
      return separator < 0 ? [decode(part), ''] : [decode(part.slice(0, separator)), decode(part.slice(separator + 1))];
    });
}

/**
 * Finds the options in an imported configuration that run a script or program, or write to a path
 * of the configuration's choosing. The result is for informing the user, it is not a complete list of
 * what a configuration can do.
 */
export function findImportedConfigNotices(config: ImportedConfigLike | null | undefined): ImportedConfigNotice[] {
  if (!config) return [];

  const candidates: [string, string][] = [
    ...(config.Settings ?? []).map((x): [string, string] => [x?.Name ?? '', x?.Value ?? '']),
    ...urlOptions(config.TargetURL),
    ...(config.AdditionalTargetURLs ?? []).flatMap((x) => urlOptions(x?.TargetUrl)),
    ...(config.Sources ?? []).flatMap((x) => urlOptions(x)),
  ];

  const notices: ImportedConfigNotice[] = [];
  for (const [rawName, rawValue] of candidates) {
    const option = rawName.trim().replace(/^-+/, '').toLowerCase();
    const value = rawValue.trim();
    const kind = kindOf(option);
    if (!kind || !value) continue;
    if (notices.some((x) => x.option === option && x.value === value)) continue;
    notices.push({ kind, option, value });
  }

  return notices;
}
