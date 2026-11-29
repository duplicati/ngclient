import { describe, expect, it } from 'vitest';
import { fileVersionsFromResponse } from './file-versions';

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
      { ...response.Filesets[0], Size: 40 },
      { ...response.Filesets[2], Size: 0 },
    ]);
  });

  it('compares case only on case-sensitive filesystems', () => {
    const path = response.Files[1].Path.toLowerCase();
    expect(fileVersionsFromResponse(response, path, true)).toEqual([]);
    expect(fileVersionsFromResponse(response, path, false)).toHaveLength(2);
  });
});
