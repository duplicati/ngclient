import { disabled, form, FormField, max, min } from '@angular/forms/signals';
import {
  ChangeDetectionStrategy,
  Component,
  computed,
  DestroyRef,
  effect,
  inject,
  linkedSignal,
  signal,
  viewChild,
} from '@angular/core';
import { NullableTextControl } from '../backup/general/nullable-text-control';
import { FormsModule, ReactiveFormsModule } from '@angular/forms';
import { ShipAlert } from '@ship-ui/core/ship-alert';
import { ShipButton } from '@ship-ui/core/ship-button';
import { ShipChip } from '@ship-ui/core/ship-chip';
import { ShipDialogService } from '@ship-ui/core/ship-dialog';
import { ShipDivider } from '@ship-ui/core/ship-divider';
import { ShipFormField } from '@ship-ui/core/ship-form-field';
import { ShipIcon } from '@ship-ui/core/ship-icon';
import { ShipProgressBar } from '@ship-ui/core/ship-progress-bar';
import { ShipRadio } from '@ship-ui/core/ship-radio';
import { ShipRangeSlider } from '@ship-ui/core/ship-range-slider';
import { ShipSelect } from '@ship-ui/core/ship-select';
import { ShipSpinner } from '@ship-ui/core/ship-spinner';
import { ShipToggle } from '@ship-ui/core/ship-toggle';
import { ShipTooltip } from '@ship-ui/core/ship-tooltip';
import { finalize } from 'rxjs';
import StatusBarComponent from '../core/components/status-bar/status-bar.component';
import { getAppName } from '../core/functions/app-name';
import { LANGUAGES, mapLocale } from '../core/locales/locales.utility';
import { LOCALSTORAGE } from '../core/services/localstorage.token';
import { AppAuthState } from '../core/states/app-auth.state';
import { SysinfoState } from '../core/states/sysinfo.state';
import { LayoutState, ServerTheme, ThemeMode } from '../layout/layout.state';
import AdvancedOptionsSettingsComponent from './advanced-options-settings/advanced-options-settings.component';
import { getMcpServerDisableWarning } from './mcp-tokens/mcp-token-settings';
import { McpTokensComponent } from './mcp-tokens/mcp-tokens.component';
import { RemoteControlComponent } from './remote-control/remote-control.component';
import { RemoteControlState } from './remote-control/remote-control.state';
import { PAUSE_SCHEDULE_KEY, ServerSettingsService } from './server-settings.service';
import { SslCertificateComponent } from './ssl-certificate/ssl-certificate.component';
import {
  SERVER_TIMEZONE_KEY,
  toServerTimezoneControlValue,
  toServerTimezoneOptions,
  toServerTimezoneSetting,
} from './server-timezone-settings';

import { ConfirmDialogComponent } from '../core/components/confirm-dialog/confirm-dialog.component';
import { FileTreeState } from '../core/states/file-tree.state';
import { DateTimeFormat, DateTimePreference } from '../core/services/date-time-preference';
import { IdleLogoutState } from '../core/states/idle-logout.state';
import { ConsoleControlLevel } from './console-control-settings';
import { toIdleLogoutMinutes, toIdleLogoutOptions } from './idle-logout-settings';
import {
  isValidMaxConcurrentTasks,
  MAX_CONCURRENT_TASKS_KEY,
  toMaxConcurrentTasks,
} from './max-concurrent-tasks-settings';
import { RelayconfigState } from '../core/states/relayconfig.state';
import {
  toUsageReporterLevel,
  toUsageStatisticsControlValue,
  USAGE_STATISTICS_OPTIONS,
  UsageStatisticsControlValue,
} from './usage-statistics-settings';

type UpdateChannel = '' | 'stable' | 'beta' | 'experimental' | 'canary';

const THEME_IMAGES: Record<ServerTheme, string> = {
  light: 'assets/images/light-theme.png',
  dark: 'assets/images/dark-theme.png',
  system: 'assets/images/system-theme.png',
};

const TIME_OPTIONS = [
  {
    value: 'none',
    label: $localize`None`,
  },
  {
    value: 's',
    label: $localize`Seconds`,
  },
  {
    value: 'm',
    label: $localize`Minutes`,
  },
  {
    value: 'h',
    label: $localize`Hours`,
  },
];

type TimeTypes = (typeof TIME_OPTIONS)[number]['value'];

@Component({
  selector: 'app-settings',
  imports: [
    FormField,
    NullableTextControl,
    FormsModule,
    ReactiveFormsModule,
    StatusBarComponent,
    RemoteControlComponent,
    McpTokensComponent,
    SslCertificateComponent,
    AdvancedOptionsSettingsComponent,
    ShipButton,
    ShipRadio,
    ShipRangeSlider,
    ShipProgressBar,
    ShipToggle,
    ShipTooltip,
    ShipFormField,
    ShipIcon,
    ShipDivider,
    ShipAlert,
    ShipSelect,
    ShipSpinner,
    ShipChip,
  ],
  templateUrl: './settings.component.html',
  styleUrl: './settings.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export default class SettingsComponent {
  /** The name of the application, shown in the texts of the page */
  appName = getAppName();

  #dialog = inject(ShipDialogService);
  #layoutState = inject(LayoutState);
  #sysinfo = inject(SysinfoState);
  #serverSettingsService = inject(ServerSettingsService);
  #remoteControlState = inject(RemoteControlState);
  #relayConfigState = inject(RelayconfigState);
  #fileTreeState = inject(FileTreeState);
  #ls = inject(LOCALSTORAGE);
  #initLang = mapLocale(this.#ls.getItem('locale'));

  sysinfo = this.#sysinfo.systemInfo;
  themePreferences = this.#layoutState;
  serverThemeField = form(linkedSignal<string>(() => this.themePreferences.serverTheme()));
  // The server default tile previews whichever theme the server default currently resolves to.
  themeOptions = computed<{ value: ThemeMode; label: string; image: string }[]>(() => [
    { value: 'light', label: $localize`Light`, image: THEME_IMAGES.light },
    { value: 'dark', label: $localize`Dark`, image: THEME_IMAGES.dark },
    { value: 'system', label: $localize`Operating system`, image: THEME_IMAGES.system },
    { value: 'server', label: $localize`Default`, image: THEME_IMAGES[this.#layoutState.serverTheme()] },
  ]);
  serverThemeOptions: { value: ServerTheme; label: string }[] = [
    { value: 'system', label: $localize`Operating system` },
    { value: 'light', label: $localize`Light` },
    { value: 'dark', label: $localize`Dark` },
  ];

  selectServerTheme(selected: unknown[]) {
    const theme = this.serverThemeOptions.find((option) => option === selected[0])?.value;
    if (theme) this.themePreferences.saveServerTheme(theme);
  }

  editAs = signal<'list' | 'text'>('list');
  previousLang = this.#initLang;
  languageField = form(signal<string>(this.#initLang));
  powerModeCtrl = signal<string>('');
  powerModeField = form(linkedSignal(() => this.powerModeCtrl()));
  usageStatistics = signal<UsageStatisticsControlValue>('default');
  usageStatisticsField = form(linkedSignal<string>(() => this.usageStatistics()));
  updatingUsageStatistics = signal(false);
  remoteControlStatus = this.#remoteControlState.statusMessage;
  remoteControlState = this.#remoteControlState.state;
  updatingChannel = signal(false);
  updateChannel = signal<UpdateChannel>('');
  updateChannelField = form(this.updateChannel);
  isUsingRelay = this.#relayConfigState.relayIsEnabled;
  defaultClient = signal(this.#getDefaultClient());
  hasIpcController = this.#sysinfo.hasIpcController;
  hasFileWatcher = this.#sysinfo.hasFileWatcher;
  usageStatisticsDisabled = computed(() => {
    const value = this.#sysinfo.systemInfo()?.DefaultUsageReportLevel ?? '';
    return value.toLowerCase() === 'disabled';
  });

  additionalReportingUrl = computed(() => {
    const settings = this.#serverSettingsService.serverSettings();
    return settings ? settings['additional-report-url'] || '' : '';
  });

  #setReporterDefaultEffect = effect(() => {
    const value = this.#sysinfo.systemInfo()?.DefaultUsageReportLevel ?? '';
    const opts = USAGE_STATISTICS_OPTIONS;
    opts[0].label = $localize`System default (${value})`;
    this.usageStatisticsOptions.set(opts);
  });

  remoteControlTooltip =
    signal<string>($localize`Disabling console control will disable remote access to this machine from the console, but will keep the
            registration intact and allow pushing settings from the console.`);

  connectionStatusIndicatorTooltip = signal<string>(
    $localize`Hides the connection status indicator in the status bar. Useful if you are not using the remote console.`
  );

  setNewChannel(channel: UpdateChannel) {
    const prevChannel = this.updateChannel();

    this.updateChannel.set(channel);

    this.#serverSettingsService
      .setUpdateChannel(channel)
      .pipe(finalize(() => this.updatingChannel.set(false)))
      .subscribe();
  }

  allowRemoteAccess = signal(false); // if true then send 'any' if false then send 'loopback'
  allowRemoteAccessField = form(this.allowRemoteAccess);
  allowedHostnamesForm = form(signal({ hostnames: '' }));
  loadedAllowedHostnames = signal<string>('');
  updatingRemoteAccess = signal(false);
  updatingAllowedHosts = signal(false);
  updatingConsoleControl = signal(false);
  consoleControlDisabled = signal(false);
  consoleControlField = form(linkedSignal(() => !this.consoleControlDisabled()));

  // A server with the console control levels gets a list of them in place of the on/off toggle
  hasConsoleControlLevel = this.#sysinfo.hasConsoleControlLevel;
  consoleControlLevel = this.#serverSettingsService.consoleControlLevel;
  consoleControlLevelField = form(linkedSignal<string>(() => this.consoleControlLevel()));
  consoleControlLevelOptions: { value: ConsoleControlLevel; label: string; description: string }[] = [
    {
      value: 'Full',
      label: $localize`Full control`,
      description: $localize`The console can do everything: access this machine remotely, manage backups, install updates, start restore tests and push settings.`,
    },
    {
      value: 'NoProxy',
      label: $localize`No remote access`,
      description: $localize`The console cannot access this machine remotely. It can still manage backups, install updates, start restore tests and push settings.`,
    },
    {
      value: 'NoBackups',
      label: $localize`Settings only`,
      description: $localize`The console cannot access this machine remotely, manage backups, install updates or start restore tests. It can still push settings, including how often restore tests run.`,
    },
    {
      value: 'ReportingOnly',
      label: $localize`Reporting only`,
      description: $localize`The console can only push what is needed to report to it: the report addresses, storage credentials, license and reporting settings. Nothing it sends changes what runs on this machine.`,
    },
  ];
  consoleControlLevelDescription = computed(
    () => this.consoleControlLevelOptions.find((option) => option.value === this.consoleControlLevel())?.description
  );

  updatingReducedReporting = signal(false);
  reducedReporting = this.#serverSettingsService.reducedReporting;
  reducedReportingField = form(
    linkedSignal(() => this.reducedReporting().active),
    (field) => disabled(field, () => this.updatingReducedReporting() || !this.reducedReporting().canDisable)
  );
  reducedReportingTooltip = computed(() =>
    this.reducedReporting().console
      ? $localize`Reduced reporting is enforced by the console for this machine and cannot be switched off here.`
      : $localize`When switched on, every report leaving this machine carries log message ids, counters and dates only: no message text, file names or error messages. Bug reports cannot be created while it is on.`
  );
  hideConsoleConnectionStatus = this.#serverSettingsService.isConsoleConnectionStatusHidden;
  consoleStatusVisibilityField = form(linkedSignal(() => !this.hideConsoleConnectionStatus()));
  isControllerIpcEnabled = this.#serverSettingsService.isControllerIpcEnabled;
  controllerIpcField = form(linkedSignal(() => this.isControllerIpcEnabled()));
  fileTreeFoldersFirst = this.#fileTreeState.foldersFirst;
  fileTreeCaseSensitiveSort = this.#fileTreeState.caseSensitiveSort;
  fileTreeSortingForm = form(
    signal({ foldersFirst: this.fileTreeFoldersFirst(), caseSensitive: this.fileTreeCaseSensitiveSort() })
  );

  setFileTreeFoldersFirst($event: boolean) {
    this.#fileTreeState.setFoldersFirst($event);
  }

  setFileTreeCaseSensitiveSort($event: boolean) {
    this.#fileTreeState.setCaseSensitiveSort($event);
  }

  updateRemoteAccess($event: boolean) {
    this.allowRemoteAccess.set($event);

    this.#serverSettingsService
      .setRemoteAccessInterface($event ? 'any' : 'loopback')
      .pipe(finalize(() => this.updatingRemoteAccess.set(false)))
      .subscribe();
  }

  updateAllowedHostnames() {
    const allowedHostnames = this.allowedHostnamesForm.hostnames().value();

    this.updatingAllowedHosts.set(true);

    this.#serverSettingsService
      .setRemoteAccessAllowedHostnames(allowedHostnames)
      .pipe(finalize(() => this.updatingAllowedHosts.set(false)))
      .subscribe();
  }

  toggleConsoleControl($event: boolean) {
    this.consoleControlDisabled.set(!$event);

    this.#serverSettingsService
      .setDisableConsoleControl(!$event)
      .pipe(finalize(() => this.updatingConsoleControl.set(false)))
      .subscribe();
  }

  updateConsoleControlLevel(selected: unknown[]) {
    const option = this.consoleControlLevelOptions.find((entry) => entry === selected[0]);
    if (!option || option.value === this.consoleControlLevel()) return;
    if (this.updatingConsoleControl()) return;

    this.updatingConsoleControl.set(true);

    this.#serverSettingsService
      .setConsoleControlLevel(option.value)
      .pipe(finalize(() => this.updatingConsoleControl.set(false)))
      .subscribe({
        // The service restores the previous settings and the HTTP interceptor reports the error.
        error: () => {},
      });
  }

  toggleReducedReporting($event: boolean) {
    // A console-enforced value cannot be switched off; the toggle is disabled in that state
    if (!$event && !this.reducedReporting().canDisable) return;

    this.updatingReducedReporting.set(true);
    this.#serverSettingsService
      .setReducedReporting($event)
      .pipe(finalize(() => this.updatingReducedReporting.set(false)))
      .subscribe();
  }

  updatingDisableTrayIconLogin = signal(false);
  disableTrayIconLogin = signal(false);
  disableTrayIconLoginField = form(this.disableTrayIconLogin);

  saveDisableTrayIconLogin($event: boolean) {
    const newValue = $event;

    this.updatingDisableTrayIconLogin.set(true);
    this.#serverSettingsService
      .setDisableTrayIconLogin(newValue)
      .pipe(finalize(() => this.updatingDisableTrayIconLogin.set(false)))
      .subscribe();
  }

  updatingHideConsoleConnectionStatus = signal(false);

  saveHideConsoleConnectionStatus($event: boolean) {
    this.updatingHideConsoleConnectionStatus.set(true);

    this.#serverSettingsService
      .setHideConsoleConnectionStatus(!$event)
      .pipe(finalize(() => this.updatingHideConsoleConnectionStatus.set(false)))
      .subscribe();
  }

  updatingControllerIpcState = signal(false);

  saveControllerIpcState($event: boolean) {
    this.updatingControllerIpcState.set(true);

    this.#serverSettingsService
      .setControllerIpcState(!!$event)
      .pipe(finalize(() => this.updatingControllerIpcState.set(false)))
      .subscribe();
  }

  isFileWatcherDisabled = this.#serverSettingsService.isFileWatcherDisabled;
  updatingFileWatcherState = signal(false);
  fileWatcherField = form(
    linkedSignal(() => !this.isFileWatcherDisabled()),
    (field) => disabled(field, () => this.updatingFileWatcherState())
  );

  saveFileWatcherState($event: boolean) {
    this.updatingFileWatcherState.set(true);

    this.#serverSettingsService
      .setFileWatcherDisabled(!$event)
      .pipe(finalize(() => this.updatingFileWatcherState.set(false)))
      .subscribe({
        // The service restores the previous settings and the HTTP interceptor reports the error.
        error: () => {},
      });
  }

  // The script that "Start all" can run when the queue has completed, on a server with that feature
  hasQueueCompletionAction = this.#sysinfo.hasQueueCompletionAction;
  postQueueScriptForm = form(signal({ path: '' }));
  updatingPostQueueScript = signal(false);

  updatePostQueueScript() {
    this.updatingPostQueueScript.set(true);
    this.#serverSettingsService
      .setPostQueueProcessingScript(this.postQueueScriptForm.path().value())
      .pipe(finalize(() => this.updatingPostQueueScript.set(false)))
      .subscribe();
  }

  hasMcpServer = this.#sysinfo.hasMcpServer;
  isMcpServerEnabled = this.#serverSettingsService.isMcpServerEnabled;
  updatingMcpServerState = signal(false);
  /** The list of access tokens, which is shown while the MCP server is on */
  mcpTokens = viewChild(McpTokensComponent);
  /** What the toggle shows while the user is asked to confirm; null when it shows the setting */
  #mcpServerToggleOverride = signal<boolean | null>(null);
  mcpServerToggleChecked = computed(() => this.#mcpServerToggleOverride() ?? this.isMcpServerEnabled());
  mcpServerField = form(
    linkedSignal(() => this.mcpServerToggleChecked()),
    (field) => disabled(field, () => this.updatingMcpServerState())
  );

  saveMcpServerState($event: boolean) {
    const enabled = !!$event;
    const warning = enabled ? null : getMcpServerDisableWarning(this.#getMcpTokenCount());
    if (warning === null) {
      this.#setMcpServerState(enabled);
      return;
    }

    // The toggle has already moved to off. Holding that value here lets a cancel move it back,
    // as the setting itself does not change and so would not update the toggle.
    this.#mcpServerToggleOverride.set(false);
    this.#dialog.open(ConfirmDialogComponent, {
      data: {
        title: $localize`Turn off the MCP server`,
        message: warning,
        confirmText: $localize`Turn off and delete tokens`,
        cancelText: $localize`Cancel`,
      },
      closed: (res) => {
        if (res) this.#setMcpServerState(false);
        else this.#mcpServerToggleOverride.set(null);
      },
    });
  }

  /** The number of access tokens, or null while the list has not been loaded */
  #getMcpTokenCount(): number | null {
    const mcpTokens = this.mcpTokens();
    return mcpTokens && !mcpTokens.isLoading() ? mcpTokens.tokens().length : null;
  }

  #setMcpServerState(enabled: boolean) {
    this.updatingMcpServerState.set(true);

    this.#serverSettingsService
      .setMcpServerEnabled(enabled)
      .pipe(
        finalize(() => {
          this.updatingMcpServerState.set(false);
          this.#mcpServerToggleOverride.set(null);
        })
      )
      .subscribe({
        // The service restores the previous settings and the HTTP interceptor reports the error.
        error: () => {},
      });
  }

  #auth = inject(AppAuthState);
  showPassphraseForm = signal(false);
  isUpdating = signal(false);
  inputForm = form(signal({ passphrase: '', repeatPassphrase: '' }), (fields) =>
    disabled(fields.repeatPassphrase, ({ valueOf }) => valueOf(fields.passphrase).length === 0)
  );
  passphrase = this.inputForm.passphrase().value;
  repeatPassphrase = this.inputForm.repeatPassphrase().value;
  passwordUpdated = signal(false);

  updatePassphrase() {
    if (this.passphrase() !== this.repeatPassphrase()) return;

    this.isUpdating.set(true);

    this.#serverSettingsService
      .setRemoteAccessPassword(this.passphrase())
      .pipe(finalize(() => this.isUpdating.set(false)))
      .subscribe({
        next: () => {
          this.showPassphraseForm.set(false);
          this.passwordUpdated.set(true);

          setTimeout(() => {
            this.passwordUpdated.set(false);
          }, 3000);

          // The server has revoked all tokens, including the one this session uses
          this.#auth.signOutAfterPassphraseChange();
        },
      });
  }

  openPassphraseForm() {
    this.showPassphraseForm.set(true);
  }

  cancelPasswordChange() {
    this.showPassphraseForm.set(false);
  }

  #idleLogout = inject(IdleLogoutState);
  idleLogoutMinutes = this.#idleLogout.idleLogoutMinutes;
  idleLogoutField = form(linkedSignal(() => String(this.idleLogoutMinutes())));
  idleLogoutOptions = computed(() => toIdleLogoutOptions(this.idleLogoutMinutes()));

  updateIdleLogout(selected: unknown[]) {
    const minutes = toIdleLogoutMinutes(selected, this.idleLogoutOptions());
    if (minutes === null || minutes === this.idleLogoutMinutes()) return;

    this.#idleLogout.setIdleLogoutMinutes(minutes);
  }

  #dateTimePreference = inject(DateTimePreference);
  dateTimeFormat = this.#dateTimePreference.format;
  dateTimeFormatField = form(linkedSignal<string>(() => this.dateTimeFormat()));
  dateTimeFormatOptions: { value: DateTimeFormat; label: string }[] = [
    { value: 'language', label: $localize`Language default` },
    { value: 'iso', label: $localize`ISO 8601` },
  ];

  updateDateTimeFormat(selected: unknown[]) {
    const value = (selected[0] as { value?: string } | undefined)?.value;
    const option = this.dateTimeFormatOptions.find((x) => x.value === value);
    if (!option || option.value === this.dateTimeFormat()) return;

    this.#dateTimePreference.set(option.value);
  }

  languageOptions = signal([...LANGUAGES].sort((a, b) => a.label.localeCompare(b.label)));

  powerModeOptions = computed(() => {
    const sysinfo = this.#sysinfo.systemInfo();
    // If the only providers are default and none, don't show the options
    if (
      !sysinfo?.PowerModeProviders ||
      sysinfo.PowerModeProviders.filter((x) => x !== '' && x !== 'None').length == 0
    ) {
      return [];
    }
    return sysinfo!.PowerModeProviders!.map((x) => ({
      value: x == '' ? 'default' : x,
      label: x === '' ? $localize`Default` : x,
    }));
  });

  usageStatisticsOptions = signal(USAGE_STATISTICS_OPTIONS);

  serverTimezone = signal<string>(toServerTimezoneControlValue(''));
  serverTimezoneField = form(linkedSignal(() => this.serverTimezone()));
  updatingServerTimezone = signal(false);
  // Only servers reporting their time zones get the control: without the list there is nothing to pick from
  hasServerTimezones = computed(() => this.#sysinfo.timeZones().length > 0);
  serverTimezoneOptions = computed(() =>
    toServerTimezoneOptions(
      this.#sysinfo.timeZones(),
      this.#serverSettingsService.serverSettings()?.[SERVER_TIMEZONE_KEY]
    )
  );

  timeTypeOptions = signal(TIME_OPTIONS);
  timeType = signal<TimeTypes>('none');
  timeValue = signal(0);
  timeValueField = form(this.timeValue, (field) => {
    disabled(field, () => this.timeType() === 'none');
    min(field, 1);
    max(field, () => (this.timeType() === 'h' ? 24 : 60));
  });
  timeTypeField = form(linkedSignal(() => this.timeType()));

  // Only a selected option changes the locale. The same input also handles inline search.
  updateLocale(selected: unknown[]) {
    const newLocale = (selected[0] as { value?: string } | undefined)?.value;
    if (!newLocale || newLocale === this.previousLang) return;
    if (!LANGUAGES.some((lang) => lang.value === newLocale)) return;

    this.#ls.setItem('locale', newLocale);
    window.location.reload();
  }

  // Only an option selection may save the time zone. The field also receives inline search text.
  updateServerTimezone(selected: unknown[]) {
    const newValue = (selected[0] as { value?: string } | undefined)?.value;
    if (!newValue || newValue === this.serverTimezone()) return;
    if (this.updatingServerTimezone()) return;
    if (!this.serverTimezoneOptions().some((option) => option.value === newValue)) return;

    this.serverTimezone.set(newValue);
    this.updatingServerTimezone.set(true);

    this.#serverSettingsService
      .setServerTimezone(toServerTimezoneSetting(newValue))
      .pipe(finalize(() => this.updatingServerTimezone.set(false)))
      .subscribe({
        // The service restores the previous settings and the HTTP interceptor reports the error.
        error: () => {},
      });
  }

  updateTimeType(selected: unknown[]) {
    const option = this.timeTypeOptions().find((entry) => entry === selected[0]);
    const prevTimeType = this.timeType();
    if (!option || option.value === prevTimeType) return;

    if (prevTimeType === 'none') {
      this.timeValue.set(1);
    }

    this.timeType.set(option.value);
    this.scheduleStartupDelay();
  }

  hasPauseSchedule = this.#sysinfo.hasPauseSchedule;
  savedPauseSchedule = computed(() => this.#serverSettingsService.serverSettings()?.[PAUSE_SCHEDULE_KEY] ?? '');
  pauseScheduleSaving = signal(false);
  pauseScheduleError = signal<string | null>(null);
  pauseScheduleField = form(linkedSignal(this.savedPauseSchedule), (path) => {
    disabled(path, () => this.pauseScheduleSaving());
  });

  savedMaxConcurrentTasks = computed(() =>
    toMaxConcurrentTasks(this.#serverSettingsService.serverSettings()?.[MAX_CONCURRENT_TASKS_KEY])
  );
  maxConcurrentTasksSaving = signal(false);
  maxConcurrentTasksField = form(linkedSignal(this.savedMaxConcurrentTasks), (path) => {
    disabled(path, () => this.maxConcurrentTasksSaving());
    min(path, 1);
  });
  canSaveMaxConcurrentTasks = computed(() => {
    const count = this.maxConcurrentTasksField().value();
    return (
      !this.maxConcurrentTasksSaving() && isValidMaxConcurrentTasks(count) && count !== this.savedMaxConcurrentTasks()
    );
  });

  saveMaxConcurrentTasks() {
    const count = this.maxConcurrentTasksField().value();
    if (!this.canSaveMaxConcurrentTasks() || !isValidMaxConcurrentTasks(count)) return;

    this.maxConcurrentTasksSaving.set(true);
    this.#serverSettingsService
      .setMaxConcurrentTasks(count)
      .pipe(finalize(() => this.maxConcurrentTasksSaving.set(false)))
      .subscribe({
        // The service restores the previous value and the HTTP interceptor reports the failure.
        error: () => {},
      });
  }

  savePauseSchedule() {
    const schedule = this.pauseScheduleField().value();
    if (!this.hasPauseSchedule() || this.pauseScheduleSaving() || schedule === this.savedPauseSchedule()) return;

    this.pauseScheduleError.set(null);
    this.pauseScheduleSaving.set(true);
    this.#serverSettingsService
      .setPauseSchedule(schedule)
      .pipe(finalize(() => this.pauseScheduleSaving.set(false)))
      .subscribe({
        error: (error: { message?: string }) => {
          this.pauseScheduleField().value.set(schedule);
          this.pauseScheduleError.set(error.message || $localize`The pause schedule could not be saved.`);
        },
      });
  }

  // Pausing while the connection is metered, on a server with that feature
  hasPauseOnMeteredConnection = this.#sysinfo.hasPauseOnMeteredConnection;
  isPauseOnMeteredConnectionEnabled = this.#serverSettingsService.isPauseOnMeteredConnectionEnabled;
  updatingPauseOnMeteredConnection = signal(false);
  pauseOnMeteredConnectionField = form(
    linkedSignal(() => this.isPauseOnMeteredConnectionEnabled()),
    (field) => disabled(field, () => this.updatingPauseOnMeteredConnection())
  );

  savePauseOnMeteredConnection(enabled: boolean) {
    this.updatingPauseOnMeteredConnection.set(true);

    this.#serverSettingsService
      .setPauseOnMeteredConnection(enabled)
      .pipe(finalize(() => this.updatingPauseOnMeteredConnection.set(false)))
      .subscribe({
        // The service restores the previous settings and the HTTP interceptor reports the error.
        error: () => {},
      });
  }

  #setStartupDelayTimeoutId?: ReturnType<typeof setTimeout>;

  constructor() {
    inject(DestroyRef).onDestroy(() => clearTimeout(this.#setStartupDelayTimeoutId));
  }

  scheduleStartupDelay() {
    if (this.#setStartupDelayTimeoutId) {
      clearTimeout(this.#setStartupDelayTimeoutId);
    }

    // Debounce the setting to avoid rapid updates
    this.#setStartupDelayTimeoutId = setTimeout(() => {
      const timeValue = this.timeValue();
      const timeType = this.timeType();

      const startupDelay = timeType === 'none' || timeValue === 0 ? '' : `${timeValue}${timeType}`;
      if (startupDelay === this.#serverSettingsService.serverSettings()?.['startup-delay']) return;

      this.#serverSettingsService.setStartupDelay(startupDelay).subscribe({ error: () => {} });
    }, 1000);
  }

  updateUsageStatistics(newUsageStatistics: UsageStatisticsControlValue) {
    const previousUsageStatistics = this.usageStatistics();

    if (this.updatingUsageStatistics() || newUsageStatistics === previousUsageStatistics) return;

    this.usageStatistics.set(newUsageStatistics);
    this.updatingUsageStatistics.set(true);

    this.#serverSettingsService
      .setUsageReporterLevel(toUsageReporterLevel(newUsageStatistics))
      .pipe(finalize(() => this.updatingUsageStatistics.set(false)))
      .subscribe({
        // The service restores the previous settings and the HTTP interceptor reports the error.
        error: () => {},
      });
  }

  selectUsageStatistics(selected: unknown[]) {
    const option = this.usageStatisticsOptions().find((entry) => entry === selected[0]);
    if (option) this.updateUsageStatistics(option.value);
  }

  updatePowerMode(selected: unknown[]) {
    const option = this.powerModeOptions().find((entry) => entry === selected[0]);
    if (!option || option.value === this.powerModeCtrl()) return;

    this.#serverSettingsService.setPowerModeProvider(option.value === 'default' ? '' : option.value).subscribe({
      // The service restores the previous value and the HTTP interceptor reports the failure.
      error: () => {},
    });
  }

  serverSettingsEffect = effect(() => {
    const serverSettings = this.#serverSettingsService.serverSettings();

    if (serverSettings === undefined) return;

    const startupDelay = serverSettings['startup-delay'] as string;
    const unit = startupDelay.slice(-1);
    const timeStr = startupDelay.slice(0, -1);
    const timeUnitOptions = ['s', 'm', 'h'];

    this.disableTrayIconLogin.set(serverSettings['disable-tray-icon-login'] === 'False' ? false : true);
    this.updateChannel.set(serverSettings['update-channel'] as UpdateChannel);
    this.allowRemoteAccess.set(serverSettings['server-listen-interface'] === 'any');
    this.allowedHostnamesForm.hostnames().value.set(serverSettings['allowed-hostnames'] ?? '');
    this.loadedAllowedHostnames.set(serverSettings['allowed-hostnames']);
    this.postQueueScriptForm.path().value.set(serverSettings['post-queue-processing-script'] ?? '');
    this.consoleControlDisabled.set(serverSettings['disable-console-control'] === 'True' ? true : false);
    this.usageStatistics.set(toUsageStatisticsControlValue(serverSettings['usage-reporter-level']));

    this.timeType.set(startupDelay == '' ? 'none' : timeUnitOptions.includes(unit) ? unit : 'none');
    this.timeValue.set(startupDelay == '' ? 0 : parseInt(timeStr));
    const powerModeValue =
      serverSettings['power-mode-provider'] === '' || serverSettings['power-mode-provider'] == null
        ? 'default'
        : serverSettings['power-mode-provider'];
    this.powerModeCtrl.set(powerModeValue);
    this.serverTimezone.set(toServerTimezoneControlValue(serverSettings[SERVER_TIMEZONE_KEY]));
  });

  changeDefaultClientTo(client: 'ngclient' | 'ngax') {
    if (this.defaultClient() === client) return;

    if (client === 'ngax') {
      this.#dialog.open(ConfirmDialogComponent, {
        data: {
          title: $localize`Use legacy UI by default`,
          message: $localize`Are you sure you want to use the legacy user interface by default? This is not recommended unless you have a specific reason.`,
          confirmText: $localize`Use legacy UI by default`,
          cancelText: $localize`Cancel`,
        },
        closed: (res) => {
          if (!res) return;
          window.location.href = '/ngax';
          this.#setClientDefault(client);
        },
      });
    } else {
      this.#setClientDefault(client);
    }
  }

  openLegacyUI() {
    this.#dialog.open(ConfirmDialogComponent, {
      data: {
        title: $localize`Open legacy UI`,
        message: $localize`Are you sure you want to open the legacy user interface? This is not recommended unless you have a specific reason.`,
        confirmText: $localize`Open legacy UI`,
        cancelText: $localize`Cancel`,
      },
      closed: (res) => {
        if (!res) return;
        window.open('/ngax', '_blank');
      },
    });
  }

  #setClientDefault(client: 'ngclient' | 'ngax') {
    var d = new Date();
    d.setTime(d.getTime() + 90 * 24 * 60 * 60 * 1000);

    document.cookie = 'default-client=' + client + '; expires=' + d.toUTCString() + '; path=/';
    this.defaultClient.set(client);
  }

  #getDefaultClient(): 'ngclient' | 'ngax' {
    const cookies = document.cookie.split(';');
    for (let i = 0; i < cookies.length; i++) {
      const cookie = cookies[i].trim();
      if (cookie.startsWith('default-client=')) {
        return cookie.substring('default-client='.length) as 'ngclient' | 'ngax';
      }
    }
    return 'ngclient';
  }
}
