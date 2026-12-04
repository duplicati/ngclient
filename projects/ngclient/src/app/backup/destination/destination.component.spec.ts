import { ShipToggle } from '@ship-ui/core/ship-toggle';
import { CUSTOM_ELEMENTS_SCHEMA, Component, input, output, signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { FormField } from '@angular/forms/signals';
import { ShipSelect } from '@ship-ui/core/ship-select';
import { By } from '@angular/platform-browser';
import { ActivatedRoute, Router } from '@angular/router';
import { ShipDialogService } from '@ship-ui/core/ship-dialog';
import { of } from 'rxjs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ConnectionStringsState } from '../../core/states/connection-strings.state';
import { BackupState, BackupTargetUrl } from '../backup.state';
import { TestState } from '../source-data/target-url-dialog/test-url/test-url';
import { NullableTextControl } from '../general/nullable-text-control';
import DestinationComponent from './destination.component';

@Component({
  selector: 'app-single-destination',
  template: '',
})
class SingleDestinationStub {
  targetUrl = input.required<string | null>();
  targetUrlChange = output<string | null>();
  useBackupState = input(false);
}

describe('DestinationComponent destination identity', () => {
  let fixture: ComponentFixture<DestinationComponent>;
  let component: DestinationComponent;
  let targetUrls: ReturnType<typeof signal<BackupTargetUrl[]>>;
  let isNew: ReturnType<typeof signal<boolean>>;
  let makePrimary: ReturnType<typeof vi.fn>;
  let makePrimaryOnServer: ReturnType<typeof vi.fn>;
  let openDialog: ReturnType<typeof vi.fn>;

  const localTarget: BackupTargetUrl = {
    uiKey: 'local-target',
    url: 'file://C:/backup',
    connectionStringId: null,
    urlKey: null,
    save: false,
  };
  const webdavTarget: BackupTargetUrl = {
    uiKey: 'webdav-target',
    url: 'webdav://example.com/backup',
    connectionStringId: null,
    urlKey: 'secondary',
    save: false,
  };

  beforeEach(() => {
    targetUrls = signal([localTarget, webdavTarget]);
    isNew = signal(false);
    makePrimary = vi.fn();
    makePrimaryOnServer = vi.fn(() => of(undefined));
    openDialog = vi.fn();

    const backupState = {
      targetUrls,
      isConnectionStringSaved: signal(false),
      isNew,
      makePrimary,
      makePrimaryOnServer,
      canMakePrimary: (index: number) => index > 0,
      backupId: signal('backup-id'),
      removeTargetUrl: vi.fn((index: number) => {
        targetUrls.update((targets) => targets.filter((_, targetIndex) => targetIndex !== index));
      }),
      updateTargetUrl: vi.fn((index: number, url: string, connectionStringId: number | null, urlKey: string | null) => {
        targetUrls.update((targets) =>
          targets.map((target, targetIndex) =>
            targetIndex === index ? { ...target, url, connectionStringId, urlKey } : target
          )
        );
      }),
      updateTargetSynchronization: vi.fn((index: number, changes: Partial<BackupTargetUrl>) => {
        targetUrls.update((targets) => targets.map((target, i) => (i === index ? { ...target, ...changes } : target)));
      }),
    };

    TestBed.configureTestingModule({
      imports: [DestinationComponent],
      providers: [
        { provide: Router, useValue: { navigate: vi.fn() } },
        { provide: ActivatedRoute, useValue: { parent: {} } },
        { provide: BackupState, useValue: backupState },
        { provide: ShipDialogService, useValue: { open: openDialog } },
        {
          provide: ConnectionStringsState,
          useValue: {
            destinations: signal([]),
            resourceDestinations: { isLoading: signal(false) },
          },
        },
      ],
    });

    TestBed.overrideComponent(DestinationComponent, {
      set: {
        imports: [SingleDestinationStub, FormField, NullableTextControl, ShipSelect, ShipToggle],
        schemas: [CUSTOM_ELEMENTS_SCHEMA],
      },
    });

    fixture = TestBed.createComponent(DestinationComponent);
    component = fixture.componentInstance;
    fixture.detectChanges();
  });

  afterEach(() => {
    fixture.destroy();
    TestBed.resetTestingModule();
  });

  it('keeps the WebDAV editor instance when the preceding local destination is removed', () => {
    const editorsBefore = fixture.debugElement.queryAll(By.directive(SingleDestinationStub));
    const webdavEditor = editorsBefore[1].componentInstance as SingleDestinationStub;
    const localTestState = { action: 'success' } as TestState;
    component.testStates.set([localTestState, null]);

    component.removeDestination(0);
    fixture.detectChanges();

    const editorsAfter = fixture.debugElement.queryAll(By.directive(SingleDestinationStub));
    expect(editorsAfter).toHaveLength(1);
    expect(editorsAfter[0].componentInstance).toBe(webdavEditor);
    expect(webdavEditor.targetUrl()).toBe('webdav://example.com/backup');
    expect(component.testStates()).toEqual([null]);
  });

  it('keeps the editor instance when its URL changes', () => {
    const webdavEditor = fixture.debugElement.queryAll(By.directive(SingleDestinationStub))[1]
      .componentInstance as SingleDestinationStub;

    component.updateTargetUrl(1, 'webdav://example.com/updated');
    fixture.detectChanges();

    const updatedEditor = fixture.debugElement.queryAll(By.directive(SingleDestinationStub))[1]
      .componentInstance as SingleDestinationStub;
    expect(updatedEditor).toBe(webdavEditor);
    expect(updatedEditor.targetUrl()).toBe('webdav://example.com/updated');
    expect(targetUrls()[1].uiKey).toBe('webdav-target');
  });

  it('updates the save choice for the destination selected after a preceding row is removed', () => {
    component.removeDestination(0);
    fixture.detectChanges();
    const input = fixture.nativeElement.querySelector('#save-connection-webdav-target') as HTMLInputElement;
    expect(input.checked).toBe(false);
    input.click();
    expect(targetUrls()[0]).toMatchObject({ uiKey: 'webdav-target', save: true });
  });

  it('asks before making a secondary destination of a saved backup the primary', () => {
    component.updateTestState(1, 'testing');

    component.makePrimary(0);
    expect(openDialog).not.toHaveBeenCalled();

    component.makePrimary(1);
    expect(makePrimaryOnServer).not.toHaveBeenCalled();

    openDialog.mock.calls[0][1].closed(false);
    expect(makePrimaryOnServer).not.toHaveBeenCalled();

    openDialog.mock.calls[0][1].closed(true);
    expect(makePrimaryOnServer).toHaveBeenCalledWith(1);
    expect(makePrimary).not.toHaveBeenCalled();
    expect(component.testStates()).toEqual(['testing', null]);
  });

  it('makes a secondary destination of a new backup the primary without asking', () => {
    isNew.set(true);

    component.makePrimary(1);

    expect(openDialog).not.toHaveBeenCalled();
    expect(makePrimaryOnServer).not.toHaveBeenCalled();
    expect(makePrimary).toHaveBeenCalledWith(1);
  });

  it('shows synchronization controls only for secondary destinations', () => {
    expect(fixture.nativeElement.querySelectorAll('.secondary-sync')).toHaveLength(1);
    expect(fixture.nativeElement.querySelector('.secondary-sync').textContent).toContain('Synchronization mode');
    component.removeDestination(0);
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelectorAll('.secondary-sync')).toHaveLength(0);
  });

  it('keeps the surviving secondary destination count after removing a preceding destination', async () => {
    targetUrls.set([
      localTarget,
      { ...webdavTarget, mode: 'interval', interval: '7D' },
      { ...webdavTarget, uiKey: 'counted-target', mode: 'counting', options: { count: 5 } },
    ]);
    fixture.detectChanges();
    await fixture.whenStable();
    const count = fixture.nativeElement.querySelector('#sync-count-counted-target') as HTMLInputElement;

    component.removeDestination(1);
    fixture.detectChanges();
    await fixture.whenStable();

    expect(fixture.nativeElement.querySelector('#sync-count-counted-target')).toBe(count);
    expect(count.value).toBe('5');
    count.value = '8';
    count.dispatchEvent(new Event('input'));
    expect(targetUrls()[1].options).toEqual({ count: 8 });
  });

  it('edits synchronization independently of URL and preserves unknown options and inactive parameters', () => {
    targetUrls.update((targets) =>
      targets.map((target, i) =>
        i === 1 ? { ...target, options: { Count: 3, future: true }, interval: '2D' } : target
      )
    );
    component.updateSynchronizationMode(1, 'counting');
    expect(component.synchronizationForm[1]!.count().value()).toBe(3);
    component.updateSynchronizationCount(1, 5);
    component.updateSynchronizationMode(1, 'interval');
    component.updateSynchronizationInterval(1, '12h');
    expect(targetUrls()[1]).toMatchObject({
      url: webdavTarget.url,
      uiKey: webdavTarget.uiKey,
      mode: 'interval',
      interval: '12h',
      options: { count: 5, future: true },
    });
    expect(targetUrls()[1].options).not.toHaveProperty('Count');
    expect(webdavTarget.options).toBeUndefined();
  });

  it('supplies usable defaults when changing a new secondary mode', () => {
    component.updateSynchronizationMode(1, 'interval');
    expect(targetUrls()[1].interval).toBe('1D');
    component.updateSynchronizationMode(1, 'counting');
    expect(component.synchronizationForm[1]!.count().value()).toBe(2);
    expect(component.hasInvalidSynchronization()).toBe(false);
  });

  it('keeps an unrecognized saved mode visible instead of replacing it', async () => {
    const target = { ...webdavTarget, mode: 'future-mode' };
    targetUrls.set([localTarget, target]);
    fixture.detectChanges();
    await fixture.whenStable();
    expect(component.synchronizationModes(target)).toContainEqual(expect.objectContaining({ value: 'future-mode' }));
    expect(targetUrls()[1].mode).toBe('future-mode');
    const select = fixture.debugElement.query(By.directive(ShipSelect)).componentInstance as ShipSelect;
    expect(select.selectedOptions()).toEqual([expect.objectContaining({ value: 'future-mode' })]);
  });

  it('does not continue while synchronization parameters are invalid', async () => {
    component.updateSynchronizationMode(1, 'counting');
    component.updateSynchronizationCount(1, 0);
    expect(component.hasInvalidSynchronization()).toBe(true);
    await component.next();
    expect(TestBed.inject(Router).navigate).not.toHaveBeenCalled();
  });
});
