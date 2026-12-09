import { TestBed } from '@angular/core/testing';
import { of, Subject, throwError } from 'rxjs';
import { describe, expect, it, vi } from 'vitest';
import { DuplicatiServer } from '../../openapi';
import { BackupRootPages } from './backup-root-pages';

describe('BackupRootPages', () => {
  const backup = { id: '42', time: '2026-12-01T00:00:00Z' };
  const newer = { ...backup, time: '2026-12-02T00:00:00Z' };
  const item = { Path: '/a/' };
  const response = (page: number, total = 2) => ({ Data: [item], PageInfo: { Page: page, Pages: 2, Total: total } });

  function setup() {
    const list = vi.fn();
    TestBed.configureTestingModule({
      providers: [{ provide: DuplicatiServer, useValue: { postApiV2BackupListFolder: list } }],
    });
    return { list, pages: TestBed.runInInjectionContext(() => new BackupRootPages()) };
  }

  it('keeps the original all-roots request without the capability', () => {
    const { list, pages } = setup();
    list.mockReturnValue(of(response(0)));
    pages.first(backup, false).subscribe();
    expect(list).toHaveBeenCalledExactlyOnceWith({
      body: { BackupId: backup.id, Time: backup.time, Paths: null, PageSize: 0, Page: 0, ReturnExtended: true },
    });
    expect(pages.nextPage()).toBeNull();
  });

  it('only requests additional roots on demand and keeps a failed page available to retry', () => {
    const { list, pages } = setup();
    list
      .mockReturnValueOnce(of(response(0)))
      .mockReturnValueOnce(throwError(() => new Error('request failed')))
      .mockReturnValueOnce(of(response(1)));
    const append = vi.fn();
    pages.first(backup, true).subscribe();
    expect(list).toHaveBeenCalledTimes(1);
    expect(list.mock.calls[0][0].body).toMatchObject({ Paths: null, PageRoots: true, PageSize: 100, Page: 0 });
    expect(pages.nextPage()).toBe(1);
    pages.loadMore(append);
    expect(pages.loading()).toBe(false);
    expect(pages.nextPage()).toBe(1);
    pages.loadMore(append);
    expect(list.mock.calls[2][0].body).toMatchObject({ PageRoots: true, Page: 1, Time: backup.time });
    expect(append).toHaveBeenCalledExactlyOnceWith([item]);
    expect(pages.nextPage()).toBeNull();
  });

  it('cancels an in-flight next page and restarts from page zero on a version change', () => {
    const { list, pages } = setup();
    const pending = new Subject<ReturnType<typeof response>>();
    list
      .mockReturnValueOnce(of(response(0)))
      .mockReturnValueOnce(pending)
      .mockReturnValueOnce(of(response(0, 1)));
    const append = vi.fn();
    pages.first(backup, true).subscribe();
    pages.loadMore(append);
    pages.loadMore(append);
    expect(list).toHaveBeenCalledTimes(2);
    pages.first(newer, true).subscribe();
    pending.next(response(1));
    expect(append).not.toHaveBeenCalled();
    expect(list.mock.calls[2][0].body).toMatchObject({ Time: newer.time, Page: 0 });
    expect(pages.nextPage()).toBeNull();
    expect(pages.loading()).toBe(false);
  });
});
