import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { ActivatedRoute, Router } from '@angular/router';
import { ShipDialogService } from '@ship-ui/core/ship-dialog';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { SysinfoState } from '../../core/states/sysinfo.state';
import { RestoreFlowState } from '../restore-flow.state';
import OptionsComponent, { createRestoreOptionsForm } from './options.component';

const SOURCE_URL = 'mysql://?mysql-host=db.example.com&mysql-port=3306&mysql-database=app&mysql-username=backup';
const OTHER_URL = 'mysql://?mysql-host=other.example.com&mysql-port=3306&mysql-database=copy&mysql-username=restore';

describe('Restore options for a MySQL backup', () => {
  afterEach(() => TestBed.resetTestingModule());

  function setup(
    values: Partial<ReturnType<ReturnType<typeof createRestoreOptionsForm>['getRawValue']>>,
    restoreModules: string[],
    filesToRestore = '/backup/'
  ) {
    const optionsForm = createRestoreOptionsForm();
    optionsForm.patchValue({ handleExisting: 'overwrite', ...values });
    const optionsFormSignal = signal(optionsForm.getRawValue());
    optionsForm.valueChanges.subscribe(() => optionsFormSignal.set(optionsForm.getRawValue()));
    const submit = vi.fn();
    const setAlternateRestorePath = vi.fn();
    const setAdditionalRestorePaths = vi.fn();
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
            extendedDataType: signal('mysql'),
            advancedOptions: signal([]),
            canRegisterRestoredItems: signal(false),
            backup: signal({ Backup: { ID: '1', Sources: [`@/backup|${SOURCE_URL}`] } }),
            selectFilesFormSignal: signal({ filesToRestore }),
            submit,
            setAlternateRestorePath,
            setAdditionalRestorePaths,
          },
        },
        {
          provide: SysinfoState,
          useValue: {
            systemInfo: signal({ DirectorySeparator: '/' }),
            hasRestoreOptions: signal(true),
            restoreDestinationProviderModules: signal(restoreModules.map((Key) => ({ Key }))),
          },
        },
        { provide: ShipDialogService, useValue: { open } },
        { provide: Router, useValue: { navigate: vi.fn() } },
        { provide: ActivatedRoute, useValue: { parent: {} } },
      ],
    }).overrideComponent(OptionsComponent, { set: { template: '', imports: [] } });
    const fixture = TestBed.createComponent(OptionsComponent);
    fixture.detectChanges();
    return {
      component: fixture.componentInstance,
      optionsForm,
      submit,
      setAlternateRestorePath,
      setAdditionalRestorePaths,
      open,
    };
  }

  it('offers a database as the target only when the server can restore to MySQL', () => {
    expect(setup({ restoreFrom: 'pickLocation' }, ['mysql']).component.canRestoreToDatabase()).toBe(true);
    TestBed.resetTestingModule();
    expect(setup({ restoreFrom: 'pickLocation' }, ['postgresql']).component.canRestoreToDatabase()).toBe(false);
  });

  it('names and checks the database as the target, without a path tree', () => {
    const { component, open } = setup({ restoreFrom: 'same-custom' }, ['mysql']);

    expect(component.showCustomRemoteRestoreTree()).toBe(false);
    expect(component.customRemoteTreeMode()).toBeNull();
    expect(component.databaseTarget()).toEqual({
      host: 'db.example.com',
      port: '3306',
      database: 'app',
      username: 'backup',
    });

    expect(component.canCheckPermissions()).toBe(true);
    component.checkPermissions();
    expect(open.mock.calls[0][1].data).toMatchObject({ module: 'mysql', mode: 'restore', url: SOURCE_URL });
  });

  it('restores the whole database with the choices for it', () => {
    const { component, optionsForm, submit, setAlternateRestorePath, setAdditionalRestorePaths } = setup(
      { restoreFrom: 'same-custom' },
      ['mysql']
    );

    component.targetFields.databaseCreateTables().value.set(true);
    component.targetFields.databaseSkipDefiners().value.set(true);
    component.submit();

    expect(setAlternateRestorePath).toHaveBeenCalledWith(`@${SOURCE_URL}&mysql-restore-skip-definers=true`, '@/backup');
    expect(setAdditionalRestorePaths).not.toHaveBeenCalled();
    expect(optionsForm.controls.handleExisting.value).toBe('saveTimestamp');
    expect(submit).toHaveBeenCalledTimes(1);
  });

  it('loads only the rows of selected tables into another database, and restores the definitions too', () => {
    const { component, optionsForm, setAlternateRestorePath, setAdditionalRestorePaths } = setup(
      { restoreFrom: 'other-custom', databaseCreateTables: true, databaseOverwrite: true, databaseSkipDefiners: true },
      ['mysql'],
      '/backup/tables/orders.sql'
    );
    component.remoteCustomTargetUrl.set(OTHER_URL);
    component.submit();

    expect(setAlternateRestorePath).toHaveBeenCalledWith(
      `@${OTHER_URL}&mysql-restore-mode=tables&mysql-restore-create-tables=true`,
      '@/backup'
    );
    expect(setAdditionalRestorePaths).toHaveBeenCalledWith(['/backup/definitions']);
    expect(optionsForm.controls.handleExisting.value).toBe('overwrite');
  });

  it('starts choosing another database with a MySQL URL', () => {
    const { component, open } = setup({ restoreFrom: 'other-custom' }, ['mysql']);
    open.mockReturnValue({ closed: { subscribe: vi.fn() } });

    component.chooseCustomRemoteDestination();

    expect(open.mock.calls[0][1].data).toMatchObject({
      targetUrlModel: SOURCE_URL,
      moduleType: 'RestoreDestinationProvider',
    });
  });
});
