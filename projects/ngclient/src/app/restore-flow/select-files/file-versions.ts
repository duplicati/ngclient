import type { GetApiV1BackupByIdFilesResponse } from '../../core/openapi';

type Fileset = { Version: number; Time: string };
type FileEntry = { Path: string; Sizes: number[] };
export type FileVersion = Fileset & { Size: number };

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
  return filesets.flatMap(({ Version, Time }, i) => {
    const size = entry?.Sizes?.[i];
    return size !== undefined && size >= 0 ? [{ Version, Time, Size: size }] : [];
  });
}
