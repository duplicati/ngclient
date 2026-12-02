/** The module key of the restore destination that writes Microsoft 365 mailboxes to an Outlook data file */
export const OFFICE365_PST_MODULE_KEY = 'office365-pst';

const PST_EXTENSION = '.pst';

/** The file name suggested for the Outlook data file */
export const DEFAULT_PST_FILE_NAME = 'mailbox' + PST_EXTENSION;

/** Gives a file name the .pst extension, which Outlook needs to open the file */
export function ensurePstExtension(name: string): string {
  const trimmed = name.trim();
  if (trimmed === '') return DEFAULT_PST_FILE_NAME;
  return trimmed.toLowerCase().endsWith(PST_EXTENSION) ? trimmed : trimmed + PST_EXTENSION;
}

export type Office365PstTargetError = 'missing-folder' | 'missing-name' | 'invalid-name' | 'invalid-path';

/**
 * Builds the restore path for an Outlook data file in a folder. The path goes
 * into a URL, so it cannot hold characters that start the query or fragment.
 */
export function buildOffice365PstRestorePath(
  folder: string | null | undefined,
  name: string | null | undefined
): { path: string } | { error: Office365PstTargetError } {
  const trimmedFolder = (folder ?? '').trim();
  const trimmedName = (name ?? '').trim();

  if (trimmedFolder === '') return { error: 'missing-folder' };
  if (trimmedName === '') return { error: 'missing-name' };
  if (/[\\/]/.test(trimmedName) || trimmedName === '.' || trimmedName === '..') return { error: 'invalid-name' };
  if (/[?#]/.test(trimmedFolder + trimmedName)) return { error: 'invalid-path' };

  const fileName = ensurePstExtension(trimmedName);
  const separator = trimmedFolder.includes('\\') && !trimmedFolder.includes('/') ? '\\' : '/';
  const joined = /[\\/]$/.test(trimmedFolder) ? trimmedFolder + fileName : trimmedFolder + separator + fileName;

  return { path: `@${OFFICE365_PST_MODULE_KEY}://${joined}` };
}
