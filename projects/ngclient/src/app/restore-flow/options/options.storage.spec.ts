import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { ActivatedRoute, Router } from '@angular/router';
import { ShipDialogService } from '@ship-ui/core/ship-dialog';
import { of } from 'rxjs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { TargetUrlDialog } from '../../backup/source-data/target-url-dialog/target-url-dialog';
import { SysinfoState } from '../../core/states/sysinfo.state';
import { RestoreFlowState } from '../restore-flow.state';
import OptionsComponent, { createRestoreOptionsForm } from './options.component';

const URL = 'webdav://example.com/folder?auth-username=u&auth-password=p%26q';

describe('Restore options for a storage destination', () => {
  afterEach(() => TestBed.resetTestingModule());

  function setup({
    modules = [{ Key: 'webdav' }],
    operationType = 'Backup',
    chosen = URL as string | null,
    dataType = null as string | null,
  } = {}) {
    const optionsForm = createRestoreOptionsForm();
    const optionsFormSignal = signal(optionsForm.getRawValue());
    optionsForm.valueChanges.subscribe(() => optionsFormSignal.set(optionsForm.getRawValue()));

    const submit = vi.fn();
    const setAlternateRestorePath = vi.fn();
    const open = vi.fn(() => ({ closed: of(chosen) }));
    TestBed.configureTestingModule({
      imports: [OptionsComponent],
      providers: [
        {
          provide: RestoreFlowState,
          useValue: {
            optionsForm,
            optionsFormSignal,
            isSubmitting: signal(false),
            extendedDataType: signal(dataType),
            advancedOptions: signal([]),
            canRegisterRestoredItems: signal(false),
            backup: signal({ Backup: { ID: '1', OperationType: operationType, Sources: ['/data/'] } }),
            selectFilesFormSignal: signal({ filesToRestore: '/data/' }),
            submit,
            setAlternateRestorePath,
          },
        },
        {
          provide: SysinfoState,
          useValue: {
            systemInfo: signal({ DirectorySeparator: '/' }),
            hasRestoreOptions: signal(true),
            restoreDestinationProviderModules: signal(modules),
            storageRestoreModules: signal(modules),
          },
        },
        { provide: ShipDialogService, useValue: { open } },
        { provide: Router, useValue: { navigate: vi.fn() } },
        { provide: ActivatedRoute, useValue: { parent: {} } },
      ],
    }).overrideComponent(OptionsComponent, { set: { template: '', imports: [] } });
    const fixture = TestBed.createComponent(OptionsComponent);
    fixture.detectChanges();
    return { fixture, component: fixture.componentInstance, optionsForm, submit, open, setAlternateRestorePath };
  }

  it('is offered for backups on servers that can restore to storage', () => {
    expect(setup().component.canRestoreToStorage()).toBe(true);
    TestBed.resetTestingModule();
    expect(setup({ modules: [] }).component.canRestoreToStorage()).toBe(false);
    TestBed.resetTestingModule();
    expect(setup({ operationType: 'Sync' }).component.canRestoreToStorage()).toBe(false);
  });

  it('restores to the chosen destination and keeps the choice for existing files', () => {
    const { component, optionsForm, open, submit, setAlternateRestorePath } = setup();
    optionsForm.patchValue({ restoreFrom: 'storage', handleExisting: 'skipExisting', permissions: true });

    component.selectStorageDestination();
    component.selectStorageDestination();
    expect(open).toHaveBeenCalledTimes(1);
    expect(open).toHaveBeenCalledWith(
      TargetUrlDialog,
      expect.objectContaining({
        data: expect.objectContaining({ moduleType: 'RestoreDestinationProvider', storageOnly: true }),
      })
    );

    expect(component.storageTargetPath()).toBe('example.com/folder');

    component.submit();
    expect(setAlternateRestorePath).toHaveBeenCalledWith('@' + URL, null);
    expect(optionsForm.getRawValue()).toMatchObject({ handleExisting: 'skipExisting', permissions: false });
    expect(submit).toHaveBeenCalledTimes(1);
  });

  it('asks for a destination when none is chosen', () => {
    const { component, optionsForm, open, submit } = setup({ chosen: null });
    optionsForm.patchValue({ restoreFrom: 'storage' });
    component.selectStorageDestination();
    component.submit();
    expect(submit).not.toHaveBeenCalled();
    expect(open).toHaveBeenCalledTimes(2);
  });

  it('is not kept for a backup of another kind', () => {
    const { fixture, optionsForm } = setup({ dataType: 'o365' });
    optionsForm.patchValue({ restoreFrom: 'storage' });
    fixture.detectChanges();
    expect(optionsForm.controls.restoreFrom.value).toBe('pickLocation');
  });
});
