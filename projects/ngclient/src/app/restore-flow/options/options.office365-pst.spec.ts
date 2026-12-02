import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { ActivatedRoute, Router } from '@angular/router';
import { ShipDialogService } from '@ship-ui/core/ship-dialog';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { SysinfoState } from '../../core/states/sysinfo.state';
import { RestoreFlowState } from '../restore-flow.state';
import OptionsComponent, { createRestoreOptionsForm } from './options.component';

describe('Restore options for an Outlook data file target', () => {
  afterEach(() => TestBed.resetTestingModule());

  function setup(modules: { Key: string }[]) {
    const optionsForm = createRestoreOptionsForm();
    const optionsFormSignal = signal(optionsForm.getRawValue());
    optionsForm.valueChanges.subscribe(() => optionsFormSignal.set(optionsForm.getRawValue()));

    const submit = vi.fn();
    const setAlternateRestorePath = vi.fn();
    const open = vi.fn();
    TestBed.configureTestingModule({
      imports: [OptionsComponent],
      providers: [
        {
          provide: RestoreFlowState,
          useValue: {
            optionsForm,
            optionsFormSignal,
            isSubmitting: signal(false),
            extendedDataType: signal('o365'),
            advancedOptions: signal([]),
            canRegisterRestoredItems: signal(false),
            backup: signal({
              Backup: { ID: '1', Sources: ['@/mnt/office365|office365://tenant?office365-tenant-id=t'] },
            }),
            selectFilesFormSignal: signal({ filesToRestore: '/mnt/office365/users/u1/' }),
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

  it('is offered only when the server has the Outlook data file restore module', () => {
    expect(setup([{ Key: 'office365' }]).component.canRestoreToPst()).toBe(false);
    TestBed.resetTestingModule();
    expect(setup([{ Key: 'office365' }, { Key: 'office365-pst' }]).component.canRestoreToPst()).toBe(true);
  });

  it('suggests a file name and keeps one that was entered', () => {
    const { component, optionsForm } = setup([{ Key: 'office365-pst' }]);
    optionsForm.controls.restoreFrom.setValue('office365-pst');
    component.choosePstDestination();
    expect(optionsForm.controls.pstFileName.value).toBe('mailbox.pst');

    optionsForm.controls.pstFileName.setValue('anna.pst');
    component.choosePstDestination();
    expect(optionsForm.controls.pstFileName.value).toBe('anna.pst');
  });

  it('restores to the Outlook data file in the chosen folder', () => {
    const { component, optionsForm, submit, open, setAlternateRestorePath } = setup([{ Key: 'office365-pst' }]);
    optionsForm.patchValue({
      restoreFrom: 'office365-pst',
      pstFolder: '/exports',
      pstFileName: 'anna',
      pstOverwrite: true,
      includeMetadata: false,
    });

    component.submit();

    expect(open).not.toHaveBeenCalled();
    // The file is not written to the tenant, so the credentials of the source are not sent along
    expect(setAlternateRestorePath).toHaveBeenCalledExactlyOnceWith('@office365-pst:///exports/anna.pst', null);
    expect(optionsForm.controls.handleExisting.value).toBe('overwrite');
    expect(optionsForm.controls.includeMetadata.value).toBe(true);
    expect(submit).toHaveBeenCalledTimes(1);
  });

  it('does not replace an existing file unless asked', () => {
    const { component, optionsForm, submit } = setup([{ Key: 'office365-pst' }]);
    optionsForm.patchValue({ restoreFrom: 'office365-pst', pstFolder: '/exports', pstFileName: 'anna.pst' });

    component.submit();

    expect(optionsForm.controls.handleExisting.value).toBe('saveTimestamp');
    expect(submit).toHaveBeenCalledTimes(1);
  });

  it('asks for a folder before restoring', () => {
    const { component, optionsForm, submit, open } = setup([{ Key: 'office365-pst' }]);
    optionsForm.patchValue({ restoreFrom: 'office365-pst', pstFileName: 'anna.pst' });

    component.submit();

    expect(open).toHaveBeenCalledTimes(1);
    expect(submit).not.toHaveBeenCalled();
  });
});
