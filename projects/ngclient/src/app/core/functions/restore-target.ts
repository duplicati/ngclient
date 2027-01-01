/** Where a restore writes to, in a form that can be shown without revealing a connection string */
export type RestoreTarget = { kind: 'original' } | { kind: 'folder'; path: string } | { kind: 'other' };

// Restore targets that are not a folder, such as a database or a storage destination, are urls with this prefix
const RESTORE_TARGET_URL_PREFIX = '@';

/**
 * Describes a restore path, as sent to the server or as reported in the result of a restore.
 * Only a plain folder is shown as it is; a url can carry credentials.
 */
export function describeRestoreTarget(restorePath: string | null | undefined): RestoreTarget {
  if (restorePath == null || restorePath === '') return { kind: 'original' };
  if (restorePath.startsWith(RESTORE_TARGET_URL_PREFIX) || restorePath.includes('://')) return { kind: 'other' };
  return { kind: 'folder', path: restorePath };
}
