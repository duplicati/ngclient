import { DestroyRef, inject, signal } from '@angular/core';
import { defer, finalize, Subscription, tap } from 'rxjs';
import { DuplicatiServer, ListFolderContentItemDto } from '../../openapi';

const ROOT_PAGE_SIZE = 100;

export class BackupRootPages {
  #server = inject(DuplicatiServer);
  #nextPage = signal<number | null>(null);
  #settings: { id: string; time: string } | null = null;
  #request?: Subscription;
  #loadedCount = 0;

  readonly nextPage = this.#nextPage.asReadonly();
  readonly loading = signal(false);

  constructor() {
    inject(DestroyRef).onDestroy(() => this.reset());
  }

  reset() {
    this.#request?.unsubscribe();
    this.#settings = null;
    this.#nextPage.set(null);
    this.#loadedCount = 0;
  }

  first(settings: { id: string; time: string }, paginate: boolean) {
    this.reset();
    if (paginate) this.#settings = settings;
    return this.#load(settings, 0, paginate);
  }

  loadMore(append: (items: ListFolderContentItemDto[]) => void) {
    const page = this.#nextPage();
    const settings = this.#settings;
    if (page === null || settings === null || this.loading()) return;

    this.loading.set(true);
    this.#request = this.#load(settings, page, true)
      .pipe(finalize(() => this.loading.set(false)))
      .subscribe({
        next: (result) => append(result.Data ?? []),
        // The HTTP interceptor reports the failure. Leave the page available for retry.
        error: () => {},
      });
  }

  #load(settings: { id: string; time: string }, page: number, paginate: boolean) {
    return defer(() =>
      this.#server.postApiV2BackupListFolder({
        body: {
          BackupId: settings.id,
          Time: settings.time,
          Paths: null,
          PageSize: paginate ? ROOT_PAGE_SIZE : 0,
          Page: page,
          ReturnExtended: true,
          ...(paginate ? { PageRoots: true } : {}),
        },
      })
    ).pipe(
      tap((result) => {
        if (!paginate) return;
        const count = result.Data?.length ?? 0;
        this.#loadedCount += count;
        const { Pages = 0, Total = 0 } = result.PageInfo ?? {};
        this.#nextPage.set(count > 0 && page + 1 < Pages && this.#loadedCount < Total ? page + 1 : null);
      })
    );
  }
}
