import { HttpHeaders, provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { afterEach, expect, it, vi } from 'vitest';
import { ENVIRONMENT_TOKEN } from '../../../../environments/environment-token';
import { DISK_IMAGE_PAGE_SIZE, DiskImageBrowserDialog, DiskImageEntry } from './disk-image-browser-dialog';

const base = '/api/v2/backup/disk-image';
const snapshot = { BackupId: '3', SnapshotTime: '2026-12-19T10:00:00Z' };

function entry(record: number, name: string, isDirectory = false, parent = 5): DiskImageEntry {
  return {
    Record: record,
    ParentRecord: parent,
    Name: name,
    IsDirectory: isDirectory,
    Size: isDirectory ? 0 : 1234,
    LastModified: '2026-12-01T08:00:00Z',
  };
}

function setup() {
  TestBed.configureTestingModule({
    imports: [DiskImageBrowserDialog],
    providers: [
      provideHttpClient(),
      provideHttpClientTesting(),
      { provide: ENVIRONMENT_TOKEN, useValue: { baseUrl: '/api' } },
    ],
  });
  const http = TestBed.inject(HttpTestingController);
  const fixture = TestBed.createComponent(DiskImageBrowserDialog);
  fixture.componentRef.setInput('data', { backupId: '3', time: '2026-12-19T10:00:00Z' });
  fixture.detectChanges();
  const text = () => (fixture.nativeElement as HTMLElement).textContent ?? '';
  return { fixture, http, text, component: fixture.componentInstance };
}

afterEach(() => TestBed.inject(HttpTestingController).verify());

it('opens the only partition and walks into a folder and back', () => {
  const { fixture, http, text, component } = setup();

  const partitions = http.expectOne(`${base}/partitions`);
  expect(partitions.request.body).toEqual(snapshot);
  partitions.flush({ Success: true, Data: [{ Id: 'p1', Label: 'Partition 2 (NTFS)' }] });

  const root = http.expectOne(`${base}/folders`);
  expect(root.request.body).toEqual({
    ...snapshot,
    PartitionId: 'p1',
    FolderRecord: null,
    Page: 0,
    PageSize: DISK_IMAGE_PAGE_SIZE,
  });
  root.flush({
    Success: true,
    Data: [entry(40, 'Users', true), entry(41, 'boot.ini')],
    PageInfo: { Page: 0, PageSize: 200, Total: 2, Pages: 1 },
  });
  fixture.detectChanges();
  expect(text()).toContain('Users');
  expect(text()).toContain('boot.ini');
  // A single partition needs no way back to the partition list
  expect(text()).not.toContain('Partitions');

  component.openFolder(component.entries()[0]);
  const folder = http.expectOne(`${base}/folders`);
  expect(folder.request.body.FolderRecord).toBe(40);
  folder.flush({ Success: true, Data: [], PageInfo: { Page: 0, PageSize: 200, Total: 0, Pages: 0 } });
  fixture.detectChanges();
  expect(text()).toContain('This folder is empty.');
  expect(component.path().map((step) => step.name)).toEqual(['Partition 2 (NTFS)', 'Users']);

  component.goTo(0);
  http
    .expectOne((request) => request.url === `${base}/folders` && request.body.FolderRecord === null)
    .flush({ Success: true, Data: [], PageInfo: null });
  expect(component.path().length).toBe(1);
});

it('lets the user choose among several partitions and go back to the list', () => {
  const { fixture, http, text, component } = setup();
  http.expectOne(`${base}/partitions`).flush({
    Success: true,
    Data: [
      { Id: 'a', Label: 'Partition 1 (NTFS)' },
      { Id: 'b', Label: 'Partition 3 (NTFS)' },
    ],
  });
  fixture.detectChanges();
  expect(text()).toContain('Partition 3 (NTFS)');

  const buttons = (fixture.nativeElement as HTMLElement).querySelectorAll<HTMLButtonElement>('.partitions button');
  buttons[1].click();
  const root = http.expectOne(`${base}/folders`);
  expect(root.request.body.PartitionId).toBe('b');
  root.flush({ Success: true, Data: [entry(41, 'a.txt')], PageInfo: { Page: 0, PageSize: 200, Total: 1, Pages: 1 } });
  fixture.detectChanges();
  expect(text()).toContain('Partitions');

  component.closePartition();
  fixture.detectChanges();
  expect(component.partition()).toBeNull();
  expect(text()).toContain('Partition 1 (NTFS)');
});

it('explains when no partition can be browsed', () => {
  const { fixture, http, text } = setup();
  http.expectOne(`${base}/partitions`).flush({ Success: true, Data: [] });
  fixture.detectChanges();
  expect(text()).toContain('no partition whose files can be browsed');
});

it('loads further pages and appends them', () => {
  const { fixture, http, text, component } = setup();
  http.expectOne(`${base}/partitions`).flush({ Success: true, Data: [{ Id: 'p1', Label: 'C' }] });
  http
    .expectOne(`${base}/folders`)
    .flush({ Success: true, Data: [entry(41, 'one.txt')], PageInfo: { Page: 0, PageSize: 1, Total: 2, Pages: 2 } });
  fixture.detectChanges();
  expect(text()).toContain('1 of 2');

  component.loadMore();
  const next = http.expectOne(`${base}/folders`);
  expect(next.request.body.Page).toBe(1);
  next.flush({ Success: true, Data: [entry(42, 'two.txt')], PageInfo: { Page: 1, PageSize: 1, Total: 2, Pages: 2 } });
  fixture.detectChanges();
  expect(component.entries().map((e) => e.Name)).toEqual(['one.txt', 'two.txt']);
  expect(component.hasMore()).toBe(false);
});

it('downloads a file with its name and shows a server error sent as JSON', async () => {
  const { fixture, http, component } = setup();
  http.expectOne(`${base}/partitions`).flush({ Success: true, Data: [{ Id: 'p1', Label: 'C' }] });
  http.expectOne(`${base}/folders`).flush({ Success: true, Data: [entry(41, 'report.docx')], PageInfo: null });
  fixture.detectChanges();

  const createUrl = vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:x');
  const revokeUrl = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});
  const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});

  component.download(component.entries()[0]);
  const download = http.expectOne(`${base}/files/download`);
  expect(download.request.body).toEqual({
    ...snapshot,
    PartitionId: 'p1',
    ParentRecord: 5,
    FileRecord: 41,
    Name: 'report.docx',
  });
  expect(download.request.responseType).toBe('blob');
  download.flush(new Blob(['content']), { headers: new HttpHeaders({ 'Content-Type': 'application/octet-stream' }) });
  await vi.waitFor(() => expect(component.downloading()).toBeNull());
  expect(createUrl).toHaveBeenCalledOnce();
  expect(click).toHaveBeenCalledOnce();
  expect(revokeUrl).toHaveBeenCalledWith('blob:x');

  component.download(component.entries()[0]);
  http
    .expectOne(`${base}/files/download`)
    .flush(
      new Blob([
        JSON.stringify({ Success: false, Error: 'The file is larger than 1024 MiB; restore the disk to get it.' }),
      ]),
      {
        headers: new HttpHeaders({ 'Content-Type': 'application/json; charset=utf-8' }),
      }
    );
  await vi.waitFor(() => expect(component.downloading()).toBeNull());
  expect(component.error()).toContain('larger than 1024 MiB');
  expect(click).toHaveBeenCalledOnce();

  createUrl.mockRestore();
  revokeUrl.mockRestore();
  click.mockRestore();
});

it('tells the user when the server does not support browsing', () => {
  const { fixture, http, text, component } = setup();
  http.expectOne(`${base}/partitions`).flush(null, { status: 404, statusText: 'Not Found' });
  fixture.detectChanges();
  expect(component.pending()).toBe(false);
  expect(text()).toContain('This server cannot browse the files in disk image backups.');
});

it('warns when the partition was in use during the backup, until another one is opened', () => {
  const { fixture, http, text, component } = setup();
  const warning = 'was in use during the backup';
  http.expectOne(`${base}/partitions`).flush({
    Success: true,
    Data: [
      { Id: 'a', Label: 'Partition 1 (Ext4)' },
      { Id: 'b', Label: 'Partition 2 (NTFS)' },
    ],
  });

  component.openPartition(component.partitions()![0]);
  http
    .expectOne(`${base}/folders`)
    .flush({ Success: true, Data: [entry(41, 'etc', true)], PageInfo: null, WasInUse: true });
  fixture.detectChanges();
  expect(text()).toContain(warning);

  // The warning stays while a folder is loading
  component.openFolder(component.entries()[0]);
  fixture.detectChanges();
  expect(text()).toContain(warning);
  http.expectOne(`${base}/folders`).flush({ Success: true, Data: [], PageInfo: null, WasInUse: true });

  component.closePartition();
  fixture.detectChanges();
  expect(text()).not.toContain(warning);

  // A server that does not send the value gives no warning
  component.openPartition(component.partitions()![1]);
  http.expectOne(`${base}/folders`).flush({ Success: true, Data: [entry(42, 'a.txt')], PageInfo: null });
  fixture.detectChanges();
  expect(text()).toContain('a.txt');
  expect(text()).not.toContain(warning);
});
