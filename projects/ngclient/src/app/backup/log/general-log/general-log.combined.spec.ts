import { DecimalPipe } from '@angular/common';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { of } from 'rxjs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { CombinedLogEntryDto, CombinedLogOutputDto, DuplicatiServer, SystemInfoDto } from '../../../core/openapi';
import { BackupsState } from '../../../core/states/backups.state';
import { SysinfoState } from '../../../core/states/sysinfo.state';
import { GeneralLogComponent } from './general-log.component';

const serverEntry: CombinedLogEntryDto = {
  Source: 'Server',
  ID: 7,
  OperationID: null,
  Timestamp: 1700000000,
  Type: 'Error',
  Message: 'Backup could not start',
  Exception: 'Database setup failed',
};
const backupEntry: CombinedLogEntryDto = {
  ...serverEntry,
  Source: 'Backup',
  OperationID: 12,
  Type: 'Result',
  Message: JSON.stringify({ MainOperation: 'Backup', ParsedResult: 'Success' }),
  Exception: null,
};

describe('GeneralLogComponent combined log', () => {
  afterEach(() => TestBed.resetTestingModule());

  async function render(options: Partial<CombinedLogOutputDto> = {}, supported = true) {
    const page: CombinedLogOutputDto = {
      Entries: [serverEntry, backupEntry],
      NextOffset: null,
      BackupLogAvailable: true,
      BackupLogUnavailableReason: null,
      ...options,
    };
    const combined = vi.fn(() => of(page));
    const legacy = vi.fn(() => of([]));
    TestBed.configureTestingModule({
      imports: [GeneralLogComponent],
      providers: [
        DecimalPipe,
        { provide: BackupsState, useValue: {} },
        {
          provide: DuplicatiServer,
          useValue: {
            getApiV1BackupById: () => Promise.resolve({}),
            getApiV1BackupByIdCombinedLog: combined,
            getApiV1BackupByIdLog: legacy,
          },
        },
      ],
    });
    TestBed.inject(SysinfoState).systemInfo.set({
      APIExtensions: supported ? ['v1:backup:combined-log'] : [],
    } as SystemInfoDto);
    const fixture = TestBed.createComponent(GeneralLogComponent);
    fixture.componentRef.setInput('backupId', '42');
    await settle(fixture);
    return { fixture, combined, legacy };
  }

  async function settle(fixture: ComponentFixture<GeneralLogComponent>) {
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
  }

  it('shows a server error separately from a backup result with the same ID', async () => {
    const { fixture, combined, legacy } = await render();
    expect(combined).toHaveBeenCalledExactlyOnceWith({
      path: { id: '42' },
      query: { offset: undefined, pagesize: 100 },
    });
    expect(legacy).not.toHaveBeenCalled();
    const rows = (fixture.nativeElement as HTMLElement).querySelectorAll('article.log-entry');
    expect(rows).toHaveLength(2);
    expect(rows[0].textContent).toContain('Server log');
    expect(rows[0].textContent).toContain(serverEntry.Message);
    expect(rows[0].querySelector('.status.error')).not.toBeNull();
    expect(rows[1].textContent).toContain('Backup');
    rows[0].querySelector<HTMLButtonElement>('.log-entry-toggle')!.click();
    fixture.detectChanges();
    expect(rows[0].querySelector('.exception')?.textContent).toContain(serverEntry.Exception);
    expect(rows[1].querySelector('.log-content')).toBeNull();
    expect(fixture.componentInstance.resource.value()?.entries.map((entry) => entry.raw)).toEqual([
      serverEntry,
      backupEntry,
    ]);
  });

  it('requests the time cursor and stops on null even when the next page is full', async () => {
    const { fixture, combined } = await render({ NextOffset: 1699999900 });
    const component = fixture.componentInstance;
    expect(component.hasOlderEntries()).toBe(true);
    combined.mockReturnValueOnce(
      of({
        Entries: Array.from({ length: 100 }, (_, ID) => ({ ...serverEntry, ID })),
        NextOffset: null,
        BackupLogAvailable: true,
        BackupLogUnavailableReason: null,
      })
    );
    component.loadOlder();
    await settle(fixture);
    expect(combined).toHaveBeenLastCalledWith({ path: { id: '42' }, query: { offset: 1699999900, pagesize: 100 } });
    expect(component.hasOlderEntries()).toBe(false);
    expect(component.hasNewerEntries()).toBe(true);
    component.loadOlder();
    expect(combined).toHaveBeenCalledTimes(2);
  });

  it.each([
    ['missing', 'has no local database yet'],
    ['locked', 'A running task is using the backup database'],
  ])('explains why backup logs are unavailable (%s)', async (reason, message) => {
    const { fixture } = await render({
      Entries: [serverEntry],
      BackupLogAvailable: false,
      BackupLogUnavailableReason: reason,
    });
    const note = fixture.nativeElement.querySelector('.log-availability');
    expect(note.textContent).toContain(message);
    expect(note.textContent).toContain('Only server log entries are shown');
  });

  it('uses the original log endpoint without the capability', async () => {
    const { combined, legacy } = await render({}, false);
    expect(combined).not.toHaveBeenCalled();
    expect(legacy).toHaveBeenCalledExactlyOnceWith({ path: { id: '42' }, query: { offset: undefined, pagesize: 100 } });
  });
});
