import type { GetApiV1BackupByIdFilesResponse } from '../../core/openapi';

type Fileset = { Version: number; Time: string };
type FileEntry = { Path: string; Sizes: number[] };
// The server does not report content changes yet, so a change is only detected from the file size
export type FileVersionChange = 'oldest' | 'modified' | 'unchanged';
export type FileVersion = Fileset & { Size: number; Change: FileVersionChange };

export function fileVersionsFromResponse(
  response: GetApiV1BackupByIdFilesResponse,
  path: string,
  caseSensitive: boolean
): FileVersion[] {
  const files = (response['Files'] ?? []) as FileEntry[];
  const filesets = (response['Filesets'] ?? []) as Fileset[];
  const entry =
    files.find((file) => file.Path === path) ??
    (!caseSensitive ? files.find((file) => file.Path.toLowerCase() === path.toLowerCase()) : undefined);
  const versions = filesets.flatMap(({ Version, Time }, i): FileVersion[] => {
    const size = entry?.Sizes?.[i];
    return size !== undefined && size >= 0 ? [{ Version, Time, Size: size, Change: 'oldest' }] : [];
  });

  // Compare each version with the previous backup that holds the file
  let previous: FileVersion | undefined;
  for (const version of [...versions].sort((a, b) => Date.parse(a.Time) - Date.parse(b.Time))) {
    if (previous) version.Change = version.Size === previous.Size ? 'unchanged' : 'modified';
    previous = version;
  }
  return versions;
}
