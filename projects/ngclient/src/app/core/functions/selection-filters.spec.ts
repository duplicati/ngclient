import { describe, expect, it } from 'vitest';
import { toPathSelection, toRequestSelection } from './selection-filters';

describe('toPathSelection', () => {
  it('splits what is left out from the selected paths and selects everything in a folder', () => {
    expect(toPathSelection(['/data/', '-/data/cache/', '-/data/a.tmp', '/etc/hosts'])).toEqual({
      paths: ['/data/*', '/etc/hosts'],
      filters: ['-/data/cache/*', '-/data/a.tmp'],
    });
  });

  it('keeps a path selected inside a folder that is left out, ahead of the exclusions', () => {
    expect(toPathSelection(['C:\\a\\', '-C:\\a\\b\\', 'C:\\a\\b\\keep.txt', 'C:\\a\\b\\sub\\'])).toEqual({
      paths: ['C:\\a\\*', 'C:\\a\\b\\keep.txt', 'C:\\a\\b\\sub\\*'],
      filters: ['+C:\\a\\b\\keep.txt', '+C:\\a\\b\\sub\\*', '-C:\\a\\b\\*'],
    });
  });

  it('keeps a path that an excluded file only shares a prefix with', () => {
    expect(toPathSelection(['/data/', '-/data/a', '/data/ab'])).toEqual({
      paths: ['/data/*', '/data/ab'],
      filters: ['-/data/a'],
    });
  });

  it('ignores empty entries', () => {
    expect(toPathSelection(['', '/data/file.txt'])).toEqual({ paths: ['/data/file.txt'], filters: [] });
  });
});

describe('toRequestSelection', () => {
  const entries = ['/data/', '-/data/cache/'];

  it('sends filters to a server that takes them', () => {
    expect(toRequestSelection(entries, true)).toEqual({ paths: ['/data/*'], filters: ['-/data/cache/*'] });
  });

  it('sends everything as paths to an older server, as before', () => {
    expect(toRequestSelection(entries, false)).toEqual({ paths: ['/data/*', '-/data/cache/*'], filters: [] });
  });

  it('sends the entries unchanged when nothing is left out', () => {
    expect(toRequestSelection([''], true)).toEqual({ paths: [''], filters: [] });
    expect(toRequestSelection(['/data/'], true)).toEqual({ paths: ['/data/*'], filters: [] });
  });
});
