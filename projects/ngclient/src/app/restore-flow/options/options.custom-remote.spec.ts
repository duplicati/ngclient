import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { ActivatedRoute, Router } from '@angular/router';
import { ShipDialogService } from '@ship-ui/core/ship-dialog';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { SysinfoState } from '../../core/states/sysinfo.state';
import { RestoreFlowState } from '../restore-flow.state';
import OptionsComponent, { createRestoreOptionsForm } from './options.component';

describe('Restore options for a cloud restore target', () => {
  afterEach(() => TestBed.resetTestingModule());

  function setup(
    type: 'o365' | 'gsuite',
    sourceUrl: string,
    filesToRestore = '/source/groups/group-1/file',
    choices: Partial<ReturnType<ReturnType<typeof createRestoreOptionsForm>['getRawValue']>> = {}
  ) {
    const optionsForm = createRestoreOptionsForm();
    // The hidden "handle existing" choice may be left at its file restore default
    optionsForm.patchValue({
      restoreFrom: 'same-custom',
      restoreFromPath: 'groups/group-1/',
      handleExisting: 'saveTimestamp',
      ...choices,
    });
    const optionsFormSignal = signal(optionsForm.value);
    optionsForm.valueChanges.subscribe((value) => optionsFormSignal.set(value));
    const submit = vi.fn();
    const setAlternateRestorePath = vi.fn();
    TestBed.configureTestingModule({
      imports: [OptionsComponent],
      providers: [
        {
          provide: RestoreFlowState,
          useValue: {
            optionsForm,
            optionsFormSignal,
            isSubmitting: signal(false),
            extendedDataType: signal(type),
            advancedOptions: signal([]),
            canRegisterRestoredItems: signal(false),
            backup: signal({ Backup: { ID: '1', Sources: [`@/source|${sourceUrl}`] } }),
            selectFilesFormSignal: signal({ filesToRestore }),
            submit,
            setAlternateRestorePath,
          },
        },
        {
          provide: SysinfoState,
          useValue: { systemInfo: signal({ DirectorySeparator: '/' }), hasRestoreOptions: signal(true) },
        },
        { provide: ShipDialogService, useValue: { open: vi.fn() } },
        { provide: Router, useValue: { navigate: vi.fn() } },
        { provide: ActivatedRoute, useValue: { parent: {} } },
      ],
    }).overrideComponent(OptionsComponent, { set: { template: '', imports: [] } });
    const fixture = TestBed.createComponent(OptionsComponent);
    fixture.detectChanges();
    return { component: fixture.componentInstance, optionsForm, submit, setAlternateRestorePath };
  }

  it.each([
    ['o365', 'office365://?office365-tenant-id=t', '@office365://', 'office365-ignore-existing'],
    ['gsuite', 'googleworkspace://?google-domain=d', '@googleworkspace://', 'google-ignore-existing'],
  ] as const)('submits a %s restore with overwrite set', (type, sourceUrl, restorePrefix, flag) => {
    const { component, optionsForm, submit, setAlternateRestorePath } = setup(type, sourceUrl);

    component.submit();

    expect(setAlternateRestorePath).toHaveBeenCalledTimes(1);
    expect(setAlternateRestorePath.mock.calls[0][0]).toMatch(new RegExp(`^${restorePrefix}`));
    expect(optionsForm.controls.handleExisting.value).toBe('overwrite');
    expect(submit).toHaveBeenCalledTimes(1);
    expect(setAlternateRestorePath.mock.calls[0][0]).toContain(flag + '=false');

    component.targetFields.customRemoteIgnoreExisting().value.set(true);
    component.submit();

    expect(setAlternateRestorePath.mock.calls[1][0]).toContain(flag + '=true');
  });

  const directoryChoices = { directoryKeepConditionalAccessState: true, directoryRestoreRoleAssignments: true };
  const office365Url = 'office365://?office365-tenant-id=t';

  it('sends the directory choices when the Entra ID directory is restored', () => {
    const { component, setAlternateRestorePath } = setup(
      'o365',
      office365Url,
      '/source/directory/users/user-1/user.json',
      directoryChoices
    );

    expect(component.showDirectoryRestoreOptions()).toBe(true);
    component.submit();

    const path = setAlternateRestorePath.mock.calls[0][0] as string;
    expect(path).toContain('&office365-directory-keep-conditional-access-state=true');
    expect(path).toContain('&office365-directory-restore-role-assignments=true');
  });

  it('leaves out the directory choices that are off', () => {
    const { component, setAlternateRestorePath } = setup('o365', office365Url, '/source/directory/', {
      directoryRestoreRoleAssignments: true,
    });

    component.submit();

    const path = setAlternateRestorePath.mock.calls[0][0] as string;
    expect(path).not.toContain('office365-directory-keep-conditional-access-state');
    expect(path).toContain('&office365-directory-restore-role-assignments=true');
  });

  it('does not send directory choices when the directory is not restored', () => {
    const { component, setAlternateRestorePath } = setup(
      'o365',
      office365Url,
      '/source/groups/group-1/file',
      directoryChoices
    );

    expect(component.showDirectoryRestoreOptions()).toBe(false);
    component.submit();

    expect(setAlternateRestorePath.mock.calls[0][0]).not.toContain('office365-directory');
  });

  it('does not offer directory choices for Google Workspace', () => {
    const { component, setAlternateRestorePath } = setup(
      'gsuite',
      'googleworkspace://?google-domain=d',
      '',
      directoryChoices
    );

    expect(component.showDirectoryRestoreOptions()).toBe(false);
    component.submit();

    expect(setAlternateRestorePath.mock.calls[0][0]).not.toContain('office365-directory');
  });
});
