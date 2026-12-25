import { DecimalPipe } from '@angular/common';
import { signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { ShipDialogService } from '@ship-ui/core/ship-dialog';
import { of } from 'rxjs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DuplicatiServer } from '../../openapi';
import { FileTreeState } from '../../states/file-tree.state';
import { SysinfoState } from '../../states/sysinfo.state';
import { FileTreeListingService } from './file-tree-listing.service';
import FileTreeComponent, { LOCAL_ROWS_PER_STEP } from './file-tree.component';

// The tree scrolls to the selection on a timer that can outlive a test; jsdom has no scrollIntoView
Element.prototype.scrollIntoView ??= () => {};

const EXTRA = 20;
const COUNT = LOCAL_ROWS_PER_STEP + EXTRA;
const name = (index: number) => `file${String(index).padStart(5, '0')}.txt`;
const LAST = name(COUNT - 1);

describe('file tree rows of a large local folder', () => {
  let fixture: ComponentFixture<FileTreeComponent>;
  afterEach(() => {
    fixture?.destroy();
    TestBed.resetTestingModule();
  });

  const files = (count: number, prefix = '/big/') =>
    Array.from({ length: count }, (_, i) => ({ id: prefix + name(i), text: name(i), cls: 'file', leaf: true }));

  function setup(options: { count?: number; startingPath?: string; inputs?: Record<string, unknown> } = {}) {
    const listing: Record<string, unknown[]> = {
      '/': [{ id: '/big/', text: 'big', cls: 'folder', leaf: false }],
      '/big/': files(options.count ?? COUNT),
    };
    const list = vi.fn(({ body }: { body: { path: string } }) => of(listing[body.path] ?? []));
    return create({ provide: DuplicatiServer, useValue: { postApiV1Filesystem: list } }, [], {
      startingPath: options.startingPath ?? '/big/' + name(0),
      ...options.inputs,
    });
  }

  function create(server: unknown, providers: unknown[], inputs: Record<string, unknown>) {
    TestBed.configureTestingModule({
      imports: [FileTreeComponent],
      providers: [
        server as any,
        ...providers,
        {
          provide: SysinfoState,
          useValue: {
            systemInfo: signal({ DirectorySeparator: '/' }),
            filterGroups: signal({}),
            hasV2FilterOperations: () => false,
            hasV2ListBackendOperations: () => false,
            resolveShorthandPath: (path: string) => path,
          },
        },
        { provide: FileTreeState, useValue: { foldersFirst: signal(true), caseSensitiveSort: signal(false) } },
        { provide: ShipDialogService, useValue: {} },
      ],
    });
    fixture = TestBed.createComponent(FileTreeComponent);
    fixture.componentRef.setInput('multiSelect', true);
    fixture.componentRef.setInput('showFiles', true);
    for (const [key, value] of Object.entries(inputs)) fixture.componentRef.setInput(key, value);
    fixture.detectChanges();
    return fixture.componentInstance;
  }

  const rows = () => [...fixture.nativeElement.querySelectorAll('[role=treeitem]')] as HTMLElement[];
  const labels = () => rows().map((x) => x.getAttribute('aria-label')!);
  const fileRows = () => labels().filter((x) => x.startsWith('file'));
  const showMore = () => fixture.nativeElement.querySelector('.load-more') as HTMLElement | null;
  const click = (element: HTMLElement, shiftKey = false) => {
    element.dispatchEvent(new MouseEvent('click', { bubbles: true, shiftKey }));
    fixture.detectChanges();
  };
  const row = (label: string) => rows().find((x) => x.getAttribute('aria-label') === label)!;

  it('shows the first rows and the number of the others', () => {
    setup();

    expect(fileRows()).toHaveLength(LOCAL_ROWS_PER_STEP);
    expect(fileRows().at(-1)).toBe(name(LOCAL_ROWS_PER_STEP - 1));
    expect(showMore()!.textContent).toContain(`Show more (${EXTRA} not shown)`);
    // The size of the folder is not the number of rows
    expect(row(name(1)).getAttribute('aria-setsize')).toBe('-1');
  });

  it('shows the others when asked, without selecting anything', () => {
    const component = setup();
    click(showMore()!);

    expect(fileRows()).toHaveLength(COUNT);
    expect(showMore()).toBeNull();
    expect(component.currentPath()).toBe('/big/' + name(0));
  });

  it('shows all rows of a folder that is not larger than the limit', () => {
    setup({ count: LOCAL_ROWS_PER_STEP });

    expect(fileRows()).toHaveLength(LOCAL_ROWS_PER_STEP);
    expect(showMore()).toBeNull();
  });

  it.each([
    ['selected', '/big/' + LAST],
    ['excluded', '/big/\0-/big/' + LAST],
  ])('always shows an entry that is %s', (_, startingPath) => {
    setup({ startingPath });

    expect(fileRows()).toHaveLength(LOCAL_ROWS_PER_STEP + 1);
    expect(fileRows().at(-1)).toBe(LAST);
    expect(showMore()!.textContent).toContain(`(${EXTRA - 1} not shown)`);
  });

  it('does not select rows that are not shown with Shift-click', () => {
    const component = setup({ startingPath: '/big/' + LAST });
    click(row(name(LOCAL_ROWS_PER_STEP - 2)));
    click(row(LAST), true);

    expect(component.currentPathArray()).toEqual([
      '/big/' + LAST,
      '/big/' + name(LOCAL_ROWS_PER_STEP - 2),
      '/big/' + name(LOCAL_ROWS_PER_STEP - 1),
    ]);
  });

  it('starts over when the folder is closed and opened again', () => {
    setup();
    click(showMore()!);
    click(row('big').querySelector('.icon')!);
    expect(fileRows()).toHaveLength(0);
    click(row('big').querySelector('.icon')!);

    expect(fileRows()).toHaveLength(LOCAL_ROWS_PER_STEP);
  });

  it('shows all rows that were loaded from a backup', () => {
    const items = files(COUNT, '/').map((x) => ({ Path: x.id, Size: 1, Metadata: null }));
    const list = vi.fn(() => of({ items, hasMore: false, nextOffset: COUNT }));
    create(
      { provide: DuplicatiServer, useValue: {} },
      [DecimalPipe, { provide: FileTreeListingService, useValue: { list } }],
      {
        backupSettings: { id: '1', time: '2026-01-01' },
      }
    );

    expect(fileRows()).toHaveLength(COUNT);
    expect(showMore()).toBeNull();
  });
});
