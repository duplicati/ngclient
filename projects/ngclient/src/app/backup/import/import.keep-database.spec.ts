import { TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import { ShipAlertService } from '@ship-ui/core/ship-alert';
import { ShipDialogService } from '@ship-ui/core/ship-dialog';
import { Subject } from 'rxjs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DuplicatiServer, SystemInfoDto } from '../../core/openapi';
import { BackupsState } from '../../core/states/backups.state';
import { SysinfoState } from '../../core/states/sysinfo.state';
import ImportComponent from './import.component';

describe('configuration import with the existing local database', () => {
  afterEach(() => TestBed.resetTestingModule());

  function setup(supported: boolean, direct = false) {
    const response = new Subject<{ data: unknown }>();
    const request = vi.fn((_options: { body: Record<string, unknown> }) => response);
    TestBed.configureTestingModule({
      imports: [ImportComponent],
      providers: [
        provideRouter([]),
        { provide: DuplicatiServer, useValue: { postApiV1BackupsImport: request } },
        { provide: BackupsState, useValue: { addDraftBackup: vi.fn(() => 'draft') } },
        { provide: ShipAlertService, useValue: { success: vi.fn() } },
        { provide: ShipDialogService, useValue: { open: vi.fn() } },
      ],
    });
    TestBed.inject(SysinfoState).systemInfo.set({
      APIExtensions: supported ? ['v1:backup:import-keep-database-path'] : [],
    } as SystemInfoDto);
    vi.spyOn(TestBed.inject(Router), 'navigate').mockResolvedValue(true);
    const fixture = TestBed.createComponent(ImportComponent);
    const component = fixture.componentInstance;
    component.importForm().value.update((value) => ({ ...value, config: 'Y29uZmln', direct }));
    fixture.detectChanges();
    const toggle = () => fixture.nativeElement.querySelector('#keepDatabasePath') as HTMLInputElement | null;
    return { fixture, component, request, response, toggle };
  }

  it('starts with a new database unless the user turns the choice on', () => {
    const { component, request, toggle } = setup(true);
    expect(toggle()!.checked).toBe(false);
    component.submit();
    expect(request.mock.calls[0][0].body).not.toHaveProperty('keep_database_path');
  });

  it('sends the choice for the read and for the import with Save now', () => {
    const { component, request, response, toggle } = setup(true, true);
    toggle()!.click();
    component.submit();
    expect(request.mock.calls[0][0].body).toMatchObject({ direct: false, keep_database_path: true });
    response.next({ data: { Backup: {} } });
    expect(request.mock.calls[1][0].body).toMatchObject({ direct: true, keep_database_path: true });
  });

  it('turns the choice off for another file', () => {
    const { component, toggle } = setup(true);
    toggle()!.click();
    expect(component.importForm.keep_database_path().value()).toBe(true);
    component.onFileDropped([]);
    expect(component.importForm.keep_database_path().value()).toBe(false);
  });

  it('is hidden and not sent for a server without it', () => {
    const { component, request, toggle } = setup(false);
    component.importForm.keep_database_path().value.set(true);
    component.submit();
    expect(toggle()).toBeNull();
    expect(request.mock.calls[0][0].body).not.toHaveProperty('keep_database_path');
  });
});
