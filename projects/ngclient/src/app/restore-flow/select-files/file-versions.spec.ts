import { describe, expect, it } from 'vitest';
import { fileVersionsFromList, fileVersionsFromResponse, fileVersionsHaveHashes } from './file-versions';

describe('file versions', () => {
  const response = {
    Filesets: [
      { Version: 0, Time: '2026-11-06T12:00:00Z' },
      { Version: 1, Time: '2026-11-01T12:00:00Z' },
      { Version: 2, Time: '2026-10-25T12:00:00Z' },
    ],
    Files: [
      { Path: 'C:\\Archive\\unrelated.txt', Sizes: [90, 90, 90] },
      { Path: 'C:\\Archive\\Report.txt', Sizes: [40, -1, 0] },
    ],
  };

  it('uses the matching path and size index, keeping zero-byte files', () => {
    expect(fileVersionsFromResponse(response, response.Files[1].Path, true)).toEqual([
      { ...response.Filesets[0], Size: 40, Change: 'modified' },
      { ...response.Filesets[2], Size: 0, Change: 'oldest' },
    ]);
  });

  it('marks a version as modified when its size differs from the previous version', () => {
    const versions = fileVersionsFromResponse(
      { Filesets: response.Filesets, Files: [{ Path: '/a', Sizes: [25, 25, 10] }] },
      '/a',
      true
    );
    expect(versions.map((version) => version.Change)).toEqual(['unchanged', 'modified', 'oldest']);
  });

  it('compares case only on case-sensitive filesystems', () => {
    const path = response.Files[1].Path.toLowerCase();
    expect(fileVersionsFromResponse(response, path, true)).toEqual([]);
    expect(fileVersionsFromResponse(response, path, false)).toHaveLength(2);
  });

  describe('from a server that reports hashes', () => {
    const item = (Version: number, day: number, Size: number, Hash?: string, MetadataHash?: string) => ({
      Version,
      Time: `2026-11-0${day}T12:00:00Z`,
      Path: '/a',
      Size,
      IsDirectory: false,
      IsSymlink: false,
      LastModified: `2026-10-0${day}T12:00:00Z`,
      Hash,
      MetadataHash,
    });

    it('detects an edit that keeps the size and a change of only the metadata', () => {
      // The server lists the oldest version first
      const versions = fileVersionsFromList(
        [item(3, 1, 10, 'a', 'm1'), item(2, 2, 10, 'b', 'm1'), item(1, 3, 10, 'b', 'm1'), item(0, 4, 10, 'b', 'm2')],
        '/a',
        true
      );

      expect(versions.map((version) => version.Version)).toEqual([0, 1, 2, 3]);
      expect(versions.map((version) => version.Change)).toEqual(['metadata', 'unchanged', 'modified', 'oldest']);
      expect(versions[0].LastModified).toBe('2026-10-04T12:00:00Z');
      expect(fileVersionsHaveHashes(versions)).toBe(true);
    });

    it('falls back to the size when the server sends no hashes', () => {
      const versions = fileVersionsFromList([item(2, 1, 10), item(1, 2, 10), item(0, 3, 12)], '/a', true);

      expect(versions.map((version) => version.Change)).toEqual(['modified', 'unchanged', 'oldest']);
      expect(fileVersionsHaveHashes(versions)).toBe(false);
    });

    it('lists only the file asked for, comparing case only on case-sensitive filesystems', () => {
      const items = [item(0, 1, 10, 'a'), { ...item(0, 1, 0), Path: '/a/', IsDirectory: true }];

      expect(fileVersionsFromList(items, '/a', true)).toHaveLength(1);
      expect(fileVersionsFromList(items, '/A', true)).toEqual([]);
      expect(fileVersionsFromList(items, '/A', false)).toHaveLength(1);
    });
  });
});
