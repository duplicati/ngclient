import { ChangeDetectionStrategy, Component, computed, effect, inject, signal } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { FormBuilder } from '@angular/forms';
import { form, FormField, provideSignalFormsConfig } from '@angular/forms/signals';
import { compatForm, NG_STATUS_CLASSES } from '@angular/forms/signals/compat';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { defer } from 'rxjs';
import { ShipTooltip } from '@ship-ui/core/ship-tooltip';
import { ShipButton } from '@ship-ui/core/ship-button';
import { ShipDivider } from '@ship-ui/core/ship-divider';
import { ShipFormField } from '@ship-ui/core/ship-form-field';
import { ShipIcon } from '@ship-ui/core/ship-icon';
import { ShipProgressBar } from '@ship-ui/core/ship-progress-bar';
import { ShipSelect } from '@ship-ui/core/ship-select';
import StatusBarComponent from '../../core/components/status-bar/status-bar.component';
import { StatusBarState } from '../../core/components/status-bar/status-bar.state';
import { BackupDto, Commandline, DuplicatiServer, GetBackupResultDto } from '../../core/openapi';
import { SysinfoState } from '../../core/states/sysinfo.state';
import { BackupState } from '../backup.state';
import { FiltersComponent } from '../components/filters/filters.component';
import { OptionsListComponent } from '../options/options-list/options-list.component';
import { CommandlineService } from './commandline.service';
import { NullableTextControl } from '../general/nullable-text-control';

const fb = new FormBuilder();

@Component({
  selector: 'app-commandline',
  imports: [
    FormField,
    NullableTextControl,
    StatusBarComponent,
    OptionsListComponent,
    FiltersComponent,

    RouterLink,
    ShipFormField,
    ShipButton,
    ShipDivider,
    ShipSelect,
    ShipProgressBar,
    ShipIcon,
    ShipTooltip,
  ],
  templateUrl: './commandline.component.html',
  styleUrl: './commandline.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
  providers: [BackupState, provideSignalFormsConfig({ classes: NG_STATUS_CLASSES })],
})
export default class CommandlineComponent {
  #backupState = inject(BackupState);
  #dupServer = inject(DuplicatiServer);
  #router = inject(Router);
  #route = inject(ActivatedRoute);
  #commandline = inject(Commandline);
  #statusBarState = inject(StatusBarState);
  #commandlineService = inject(CommandlineService);
  #sysInfo = inject(SysinfoState);

  osType = computed(() => this.#sysInfo.systemInfo()?.OSType);

  #routeParamsSignal = toSignal(this.#route.params);
  commandOptions = toSignal(defer(() => this.#commandline.getApiV1Commandline()));
  isSubmitting = signal(false);
  optionsForm = this.#backupState.optionsForm;

  standardFields = fb.group({
    'backup-name': fb.control(''),
    dbpath: fb.control(''),
  });

  commandModel = signal<{ command: string | null; targetUrl: string | null; arguments: string | null }>({
    command: 'backup',
    targetUrl: '',
    arguments: '',
  });
  commandFields = form(this.commandModel);
  metadataFields = compatForm(signal(this.standardFields.controls));
  backupIdField = form(signal<string | null>(''));

  // The backup sources, which are the arguments of the backup command only
  #sources = '';

  // Other commands take other arguments, test takes a number of samples (duplicati#4082),
  // so the sources are only kept while they are unchanged and the command is backup
  updateCommandArguments(command: string | null) {
    const args = this.commandFields.arguments().value;
    if (command !== 'backup' && args() === this.#sources) args.set('');
    else if (command === 'backup' && args() === '') args.set(this.#sources);
  }

  finishedLoading = this.#backupState.finishedLoading;
  filters = signal<string[]>([]);
  settings = this.#backupState.settings;

  #e = effect(() => {
    const backupId = this.#routeParamsSignal()?.['id'];

    if (backupId) {
      this.#backupState.backupId.set(backupId);
      this.getBackup(backupId);
    } else {
      this.applyStateFromUrl();
      this.#backupState.finishedLoading.set(true);
    }
  });

  getBackup(id: string) {
    defer(() =>
      this.#dupServer.getApiV1BackupById({
        path: { id },
      })
    ).subscribe({
      next: (res: GetBackupResultDto) => {
        this.#backupState.mapScheduleToForm(res.Schedule ?? null);

        if (res.Backup) {
          this.#backupState.mapGeneralToForm(res.Backup);
          this.mapStandardFieldsToForm(res.Backup);
          this.mapBaseCmdToForm(res.Backup);
          this.#backupState.mapOptionsToForms(res.Backup, true);
        }

        this.applyStateFromUrl();
        this.#backupState.finishedLoading.set(true);
      },
    });
  }

  mapStandardFieldsToForm(backup: BackupDto) {
    this.backupIdField().value.set(backup.ID);
    this.standardFields.patchValue({
      dbpath: backup.DBPath,
      'backup-name': backup.Name,
    });

    const filterValues = (backup.Filters ?? []).map((filter) => (filter.Include ? '' : '-') + filter.Expression);
    this.filters.set(filterValues);
  }

  submit() {
    this.#statusBarState.resumeDialogCheck(() => this.#submit());
  }

  #submit() {
    this.isSubmitting.set(true);
    const stateId = this.updateUrl();
    const baseCmd = this.commandModel();
    const targetUrl = baseCmd.targetUrl ?? '';
    const baseArgs = (baseCmd.arguments ?? '').split('\n') ?? [];
    const args = [targetUrl, ...baseArgs].filter((x) => x.length > 0);
    const stdForm = this.standardFields.value;
    const filters = this.filters();
    const backupId = this.backupIdField().value();
    const jobId = this.#routeParamsSignal()?.['id'] as string | undefined;
    // The backup form adds implicit options such as --no-encryption. Standalone runs use explicit options only.
    const settings = jobId
      ? this.#backupState.mapFormsToSettings(['backup-id', 'backup-name', 'dbpath'])
      : this.settings().filter((setting) => {
          const name = setting.Name?.replace(/^--/, '').toLowerCase();
          return name && name !== 'backup-id' && name !== 'backup-name';
        });

    const command = [
      baseCmd.command!,
      ...args,
      ...(jobId || stdForm['backup-name'] ? [`--backup-name=${stdForm['backup-name']}`] : []),
      ...(jobId ? [`--dbpath=${stdForm.dbpath}`] : []),
      ...(jobId || backupId ? [`--backup-id=${backupId}`] : []),
      ...filters.filter((x) => x).map((x) => (x!.startsWith('-') ? `--exclude=${x?.slice(1)}` : `--include=${x}`)),
      ...settings.map((x) => `${x.Name?.startsWith('--') ? '' : '--'}${x.Name}=${x.Value}`),
      '--disable-module=console-password-input',
    ];

    defer(() =>
      this.#dupServer.postApiV1Commandline({
        body: command,
      })
    ).subscribe({
      next: (response) => {
        if (response.Status === 'OK') {
          this.#router.navigate(jobId ? ['backup', jobId, 'commandline', response.ID] : ['commandline', response.ID], {
            queryParams: { state: stateId },
          });
        }
      },
      error: () => {
        this.isSubmitting.set(false);
      },
    });
  }

  mapBaseCmdToForm(backup: BackupDto) {
    const targetBaseUrl = backup.TargetURL ?? null;

    if (!targetBaseUrl) return;

    this.#sources = backup.Sources?.join('\n') ?? '';
    this.commandModel.update((model) => ({
      ...model,
      targetUrl: targetBaseUrl,
      arguments: model.command === 'backup' ? this.#sources : '',
    }));
  }

  updateUrl() {
    const baseCmd = this.commandModel();
    const stdForm = this.standardFields.value;
    const filters = this.filters();
    const options = this.settings();

    const stateId = this.#commandlineService.saveState({
      command: baseCmd.command!,
      targetUrl: baseCmd.targetUrl!,
      arguments: baseCmd.arguments!,
      backupId: this.backupIdField().value()!,
      backupName: stdForm['backup-name']!,
      dbpath: stdForm.dbpath!,
      filters,
      options: options,
    });

    this.#router.navigate([], {
      relativeTo: this.#route,
      queryParams: { state: stateId },
      replaceUrl: true,
    });

    return stateId;
  }

  applyStateFromUrl() {
    const params = this.#route.snapshot.queryParams;
    const stateId = params['state'];

    if (!stateId) return;

    const state = this.#commandlineService.getState(stateId);

    if (!state) return;

    this.commandModel.set({
      command: state.command,
      targetUrl: state.targetUrl,
      arguments: state.arguments,
    });

    this.backupIdField().value.set(state.backupId);
    this.standardFields.patchValue({
      'backup-name': state.backupName,
      dbpath: state.dbpath,
    });

    // Handle filters
    if (state.filters) {
      this.filters.set(state.filters);
    }

    // Handle options
    if (state.options && state.options.length > 0) {
      this.settings.set(state.options);
    }
  }
}
