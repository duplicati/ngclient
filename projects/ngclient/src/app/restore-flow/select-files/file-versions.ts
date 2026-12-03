import type { GetApiV1BackupByIdFilesResponse, ListFileVersionsItemDto } from '../../core/openapi';

type Fileset = { Version: number; Time: string };
type FileEntry = { Path: string; Sizes: number[] };
export type FileVersionChange = 'oldest' | 'modified' | 'metadata' | 'unchanged';
export type FileVersion = Fileset & {
  Size: number;
  Change: FileVersionChange;
  LastModified?: string;
  Hash?: string | null;
  MetadataHash?: string | null;
};

function samePath(a: string, b: string, caseSensitive: boolean) {
  return caseSensitive ? a === b : a.toLowerCase() === b.toLowerCase();
}

function changeFrom(previous: FileVersion, version: FileVersion): FileVersionChange {
  if (version.Size !== previous.Size) return 'modified';
  // An older server does not report hashes, and then only the size can show a change
  if (!version.Hash || !previous.Hash) return 'unchanged';
  if (version.Hash !== previous.Hash) return 'modified';
  return version.MetadataHash && previous.MetadataHash && version.MetadataHash !== previous.MetadataHash
    ? 'metadata'
    : 'unchanged';
}

// Compares each version with the previous backup that holds the file, and returns the newest first
function withChanges(versions: FileVersion[]) {
  const oldestFirst = [...versions].sort((a, b) => Date.parse(a.Time) - Date.parse(b.Time));
  oldestFirst.forEach((version, i) => {
    version.Change = i === 0 ? 'oldest' : changeFrom(oldestFirst[i - 1], version);
  });
  return oldestFirst.reverse();
}

/** True if every change is known from the file contents, rather than guessed from the size */
export function fileVersionsHaveHashes(versions: FileVersion[]) {
  return versions.length > 0 && versions.every((version) => !!version.Hash);
}

export function fileVersionsFromResponse(
  response: GetApiV1BackupByIdFilesResponse,
  path: string,
  caseSensitive: boolean
): FileVersion[] {
  const files = (response['Files'] ?? []) as FileEntry[];
  const filesets = (response['Filesets'] ?? []) as Fileset[];
  const entry =
    files.find((file) => file.Path === path) ??
    (!caseSensitive ? files.find((file) => samePath(file.Path, path, false)) : undefined);
  return withChanges(
    filesets.flatMap(({ Version, Time }, i): FileVersion[] => {
      const size = entry?.Sizes?.[i];
      return size !== undefined && size >= 0 ? [{ Version, Time, Size: size, Change: 'oldest' }] : [];
    })
  );
}

export function fileVersionsFromList(
  items: ListFileVersionsItemDto[],
  path: string,
  caseSensitive: boolean
): FileVersion[] {
  const files = items.filter((item) => !item.IsDirectory && item.Path != null);
  const exact = files.filter((item) => item.Path === path);
  const matches = exact.length > 0 || caseSensitive ? exact : files.filter((item) => samePath(item.Path!, path, false));
  return withChanges(
    matches.map(({ Version, Time, Size, LastModified, Hash, MetadataHash }) => ({
      Version,
      Time,
      Size,
      LastModified,
      Hash,
      MetadataHash,
      Change: 'oldest',
    }))
  );
}
