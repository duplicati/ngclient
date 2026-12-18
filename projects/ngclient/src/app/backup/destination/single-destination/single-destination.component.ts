import { NgTemplateOutlet } from '@angular/common';
import {
  ChangeDetectionStrategy,
  Component,
  computed,
  DestroyRef,
  Directive,
  effect,
  ElementRef,
  inject,
  Injector,
  input,
  linkedSignal,
  model,
  output,
  signal,
  untracked,
} from '@angular/core';
import { toObservable, toSignal } from '@angular/core/rxjs-interop';
import { FormsModule, ReactiveFormsModule } from '@angular/forms';
import type { FormValueControl } from '@angular/forms/signals';
import { debounce, disabled, form, FormField } from '@angular/forms/signals';
import { RouterLink } from '@angular/router';
import { ShipAlert } from '@ship-ui/core/ship-alert';
import { ShipButton } from '@ship-ui/core/ship-button';
import { ShipDialogService } from '@ship-ui/core/ship-dialog';
import { ShipFormField } from '@ship-ui/core/ship-form-field';
import { ShipIcon } from '@ship-ui/core/ship-icon';
import { ShipMenu } from '@ship-ui/core/ship-menu';
import { ShipProgressBar } from '@ship-ui/core/ship-progress-bar';
import { ShipSelect } from '@ship-ui/core/ship-select';
import { ShipSpinner } from '@ship-ui/core/ship-spinner';
import { ShipToggle } from '@ship-ui/core/ship-toggle';
import { ShipTooltip } from '@ship-ui/core/ship-tooltip';
import { catchError, distinctUntilChanged, finalize, map, merge, of, switchMap, tap } from 'rxjs';
import { ConfirmDialogComponent } from '../../../core/components/confirm-dialog/confirm-dialog.component';
import { FileDropTextareaComponent } from '../../../core/components/file-drop-textarea/file-drop-textarea.component';
import FileTreeComponent from '../../../core/components/file-tree/file-tree.component';
import { SizeComponent } from '../../../core/components/size/size.component';
import { TimespanComponent } from '../../../core/components/timespan/timespan.component';
import { KeyboardActionDirective } from '../../../core/directives/keyboard-action.directive';
import { isAllowedServer, parseHttpUrl } from '../../../core/functions/safe-url';
import { ArgumentType, ICommandLineArgument, RemoteDestinationType } from '../../../core/openapi';
import { TestDestinationService } from '../../../core/services/test-destination.service';
import { WebModulesService } from '../../../core/services/webmodules.service';
import { DestinationConfigState } from '../../../core/states/destinationconfig.state';
import { SysinfoState } from '../../../core/states/sysinfo.state';
import { RemoteControlState } from '../../../settings/remote-control/remote-control.state';
import { ServerSettingsService } from '../../../settings/server-settings.service';
import { BackupState } from '../../backup.state';
import { NullableTextControl } from '../../general/nullable-text-control';
import { copyDestinationForm, DestinationEditSession } from '../destination-edit-session';
import {
  concatPaths,
  CustomFormView,
  DestinationFormValues,
  FormView,
  getConfigurationByUrl,
  isValidBucketname,
  isValidHostname,
  parseKeyValueTextToObject,
} from '../destination.config-utilities';
import { canRemoveListUrl } from '../destination.raid0';
import { BrowsePathDialog } from './browse-path-dialog/browse-path-dialog';

/** ShipSelect serializes multiple choices into a comma-separated input value. */
@Directive({
  selector: 'input[appDestinationFlags]',
  host: { '(input)': 'updateValue()', '(blur)': 'touch.emit()' },
})
export class DestinationFlagsControl implements FormValueControl<string> {
  #input = inject<ElementRef<HTMLInputElement>>(ElementRef).nativeElement;
  #writingValue = false;
  value = model('');
  touch = output<void>();

  updateValue() {
    if (!this.#writingValue) untracked(() => this.value.set(this.#input.value));
  }

  #writeValue = effect(() => {
    const value = this.value();
    untracked(() => {
      if (this.#input.value === value) return;
      // The select can emit input again while applying a programmatic value.
      this.#writingValue = true;
      try {
        this.#input.value = value;
      } finally {
        this.#writingValue = false;
      }
    });
  });
}

type DestinationConfig = {
  destinationType: string;
  oauthField: string | null;
  custom: FormView[];
  dynamic: FormView[];
  advanced: FormView[];
};

/**
 * True for an input event that sh-select raised itself to blank a free-text select:
 * it empties the input when the dropdown opens (to search) and when the value matches
 * no option. Applying those would erase the stored value without the user asking.
 */
export function isSelectBlankingEvent(event: Event): boolean {
  return !event.isTrusted && (event.target as HTMLInputElement | null)?.value === '';
}

/** ShipSelect's input setter updates its selection, so write outside template rendering. */
@Directive({
  selector: 'input[appDestinationFreeText]',
  host: { '(input)': 'updateValue($event)', '(blur)': 'touch.emit()' },
})
export class DestinationFreeTextControl implements FormValueControl<string> {
  #input = inject<ElementRef<HTMLInputElement>>(ElementRef).nativeElement;
  value = model('');
  touch = output<void>();

  updateValue(event: Event) {
    if (isSelectBlankingEvent(event)) return;
    untracked(() => this.value.set(this.#input.value));
  }

  #writeValue = effect(() => {
    const value = this.value();
    untracked(() => {
      if (this.#input.value !== value) this.#input.value = value;
    });
  });
}

/**
 * Makes a closed free-text select show the value the form holds. When the dropdown closes
 * after the user typed, sh-select keeps the last picked option selected and displays it,
 * although the typed text is what gets stored.
 */
export function syncFreeTextSelection(select: ShipSelect, getValue: () => unknown) {
  // sh-select closes before it reports a picked option, so wait for that to land first
  queueMicrotask(() => select.setSelectedOptionsFromValue((getValue() ?? '').toString()));
}

/**
 * True for an SSH destination without an approved host key. The folder listing can only report
 * the unknown host key as an error, while the connection test asks the user to approve it.
 */
export function needsHostKeyApproval(url: string): boolean {
  return /^ssh:\/\//i.test(url) && !/[?&]ssh-(fingerprint|accept-any-fingerprints)(=|&|$)/i.test(url);
}

@Component({
  selector: 'app-single-destination',
  imports: [
    FormField,
    KeyboardActionDirective,
    ReactiveFormsModule,
    FormsModule,
    NgTemplateOutlet,
    RouterLink,

    FileTreeComponent,
    NullableTextControl,
    SizeComponent,
    TimespanComponent,
    DestinationFlagsControl,
    FileDropTextareaComponent,
    DestinationFreeTextControl,

    ShipAlert,
    ShipFormField,
    ShipButton,
    ShipIcon,
    ShipMenu,
    ShipSelect,
    ShipTooltip,
    ShipToggle,
    ShipProgressBar,
    ShipSpinner,
  ],
  templateUrl: './single-destination.component.html',
  styleUrl: './single-destination.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class SingleDestinationComponent {
  #backupState = inject(BackupState);
  #sysinfo = inject(SysinfoState);
  #serverSettings = inject(ServerSettingsService);
  #destinationState = inject(DestinationConfigState);
  #remoteControlState = inject(RemoteControlState);
  #webmoduleService = inject(WebModulesService);
  #dialogService = inject(ShipDialogService);
  #testDestination = inject(TestDestinationService);
  injector = inject(Injector);
  targetUrl = model.required<string | null>();
  useBackupState = input(false);
  // Identifiers used when browsing/authenticating against the remote.
  // When useBackupState is true these are read from the backup state instead.
  backupId = input<string | null>(null);
  connectionStringId = input<number | null>(null);
  sourcePrefix = input<string | null>(null);
  remoteType = input<RemoteDestinationType>('Backend');

  #editSession = new DestinationEditSession();
  /** False when the URL cannot be parsed into fields; edits would be lost, so the field editor is hidden. */
  canEditFields = signal(true);
  destinationType = computed(() => {
    const targetUrl = this.targetUrl();

    if (!targetUrl) return null;

    const config = getConfigurationByUrl(targetUrl);
    return config?.customKey ?? config?.key;
  });

  destinationForm = signal({
    custom: {} as Record<string, any>,
    dynamic: {} as Record<string, any>,
    advanced: {} as Record<string, any>,
  });

  advancedFormFieldNames = computed(() => Object.keys(this.destinationForm().advanced ?? {}));
  destinationFormConfig = signal<DestinationConfig | null>(null);

  // Keep unedited provider defaults and URL tokens out of the input model's writes.
  #destinationTextValues = linkedSignal(() => {
    const values = this.destinationForm();
    const config = this.destinationFormConfig();
    const fields = (group: 'custom' | 'dynamic' | 'advanced') => {
      // Unknown saved advanced options also get a text editor.
      const names = new Set([...Object.keys(values[group]), ...(config?.[group] ?? []).map(({ name }) => name)]);
      return Object.fromEntries([...names].map((name) => [name, String(values[group][name] ?? '')]));
    };

    return { custom: fields('custom'), dynamic: fields('dynamic'), advanced: fields('advanced') };
  });
  destinationTextForm = form(this.#destinationTextValues);

  destinationTextField(group: 'custom' | 'dynamic' | 'advanced', name: string) {
    // Field-tree lookup itself is untracked. Recheck when the provider adds or removes a field.
    this.#destinationTextValues();
    return this.destinationTextForm[group][name];
  }

  showTextArea = signal(false);
  hasV2ListBackendOperations = this.#sysinfo.hasV2ListBackendOperations;

  isLoadingRestoreBackupIdOptions = signal(false);
  isRestoreFlow = computed(() => !this.useBackupState());
  reloadTrigger = signal(false);
  hasAttemptedToLoadBackupIdOptions = signal('');
  loadedBackupIdOptions = signal<string[]>([]);

  #restoreBackupSelection = linkedSignal(() => ({
    backupId: String(this.destinationForm().dynamic['duplicati-backup-id'] ?? ''),
  }));
  restoreBackupForm = form(this.#restoreBackupSelection);

  isConnectedToConsole = computed(() => {
    return this.#remoteControlState.state() === 'connected';
  });

  hasStorageApiKey = computed(() => {
    const form = this.destinationForm();
    return (
      (this.#serverSettings.serverSettings()?.['remote-control-storage-api-id'] ?? '').length > 0 ||
      form.advanced['duplicati-auth-apiid']
    );
  });

  hasManualStorageOptions = computed(() => {
    const form = this.destinationForm();
    return form.advanced['duplicati-auth-apiid'] && form.advanced['duplicati-auth-apikey'];
  });

  #hasStorageCredentials = computed(() => this.hasStorageApiKey() || this.hasManualStorageOptions());

  restoreBackupIdOptions = toSignal(
    merge(
      toObservable(this.targetUrl).pipe(
        distinctUntilChanged(),
        map((url) => ({ url, isReload: false }))
      ),
      toObservable(this.reloadTrigger).pipe(map(() => ({ url: this.targetUrl(), isReload: true }))),
      toObservable(this.#hasStorageCredentials).pipe(map(() => ({ url: this.targetUrl(), isReload: false })))
    ).pipe(
      switchMap(({ url, isReload }) => {
        const hasCredentials = this.hasStorageApiKey() || this.hasManualStorageOptions();
        const isValidRequest = url && url.startsWith('duplicati://') && hasCredentials && this.isRestoreFlow();
        const loadKey = this.#createLoadKey(url);
        const shouldLoad = isValidRequest && (isReload || loadKey != this.hasAttemptedToLoadBackupIdOptions());
        if (shouldLoad) {
          this.hasAttemptedToLoadBackupIdOptions.set(loadKey);
          this.isLoadingRestoreBackupIdOptions.set(true);
          return this.#webmoduleService.getDuplicatiStorageBackups(url).pipe(
            catchError((err) => {
              console.error('Error loading Duplicati storage backups', err);
              return of([] as string[]);
            }),
            tap((res) => {
              this.loadedBackupIdOptions.set(res);
            }),
            finalize(() => this.isLoadingRestoreBackupIdOptions.set(false))
          );
        } else {
          return of<string[]>(this.loadedBackupIdOptions());
        }
      })
    ),
    {
      initialValue: [] as string[],
    }
  );

  #createLoadKey(url: string | null): string {
    if (!url) return '';

    const queryIndex = url.indexOf('?');
    if (queryIndex === -1) return url;

    const base = url.substring(0, queryIndex);
    const params = new URLSearchParams(url.substring(queryIndex + 1));
    const relevant = ['duplicati-auth-apiid', 'duplicati-auth-apikey', 'duplicati-endpoint'];
    const kept = relevant
      .filter((key) => params.has(key))
      .map((key) => `${key}=${params.get(key)}`)
      .join('&');

    return kept ? `${base}?${kept}` : base;
  }

  isAuthenticatingFilen = signal(false);
  hasFilenApiKey = computed(() => {
    const form = this.destinationForm();
    const apiKey = form.advanced['api-key'];
    return apiKey && apiKey.length > 0;
  });

  nonSelectedAdvancedFormViews = computed(() => {
    const config = this.destinationFormConfig();

    if (!config) return [];

    const advancedFormFieldNames = this.advancedFormFieldNames();

    return config.advanced.filter(
      (x) => advancedFormFieldNames.findIndex((optionName) => optionName === x.name) === -1
    );
  });

  destinationTypeEffect = effect(() => {
    const targetUrl = this.targetUrl();
    if (targetUrl !== this.#editSession.url) {
      this.destinationForm.set(this.#editSession.load(targetUrl));
      this.canEditFields.set(this.#editSession.canEdit);
    }

    const destinationConfig = getConfigurationByUrl(targetUrl ?? '');
    const protocolKey = destinationConfig.key;
    const visualKey = destinationConfig.customKey ?? protocolKey;

    const backendModuleItem = this.#destinationState.allModules().find((x) => x.Key === protocolKey) ?? {
      Key: protocolKey,
      DisplayName: destinationConfig.displayName,
      Description: destinationConfig.description,
      Options: [],
    };

    if (!backendModuleItem || !backendModuleItem.Options || !protocolKey) return;

    const oauthField = destinationConfig && destinationConfig.oauthField ? destinationConfig.oauthField : null;
    const customFields = destinationConfig && destinationConfig.customFields ? destinationConfig.customFields : {};
    const dynamicFields = destinationConfig && destinationConfig.dynamicFields ? destinationConfig.dynamicFields : [];
    const advancedFields =
      destinationConfig && destinationConfig.advancedFields ? destinationConfig.advancedFields : [];
    const ignoredAdvancedFields =
      destinationConfig && destinationConfig.ignoredAdvancedFields ? destinationConfig.ignoredAdvancedFields : [];

    const destinationFormConfig = {
      destinationType: visualKey,
      oauthField,
      custom: [] as FormView[],
      dynamic: [] as FormView[],
      advanced: [] as FormView[],
    } as DestinationConfig;

    if (customFields) {
      Object.entries(customFields).forEach(([key, value], index) => {
        const order = value.order ?? index;
        let validation = value.validate;
        if (!validation && value.type === 'Bucketname') {
          validation = (val: string) =>
            isValidBucketname(val) ? null : { type: 'error', message: $localize`Invalid bucket name.` };
        }
        if (validation && value.type === 'Hostname') {
          validation = (val: string) =>
            isValidHostname(val) ? null : { type: 'error', message: $localize`Invalid hostname.` };
        }
        destinationFormConfig.custom.push({ order: 900 + order, validate: validation, ...value });
      });
    }

    for (let index = 0; index < backendModuleItem.Options.length; index++) {
      const element = backendModuleItem.Options[index] as ICommandLineArgument;

      if (element.Deprecated) continue;

      const asDynamic = dynamicFields.find(
        (x) =>
          x === element.Name || element.Aliases?.includes((x as FormView).name) || (x as FormView).name === element.Name
      );

      if (asDynamic) {
        const aliasIndex = element.Aliases?.indexOf((asDynamic as FormView).name) ?? -1;
        const name = element.Aliases && aliasIndex > -1 ? element.Aliases[aliasIndex] : (element.Name as string);
        const overwriting = asDynamic && typeof asDynamic !== 'string';
        const asDynamicDefaultValue = overwriting
          ? (asDynamic?.defaultValue ?? element.DefaultValue)
          : element.DefaultValue;

        const order = overwriting && asDynamic?.order !== undefined ? asDynamic.order : index;

        const newField = {
          name: name,
          type: element.Type as ArgumentType,
          shortDescription: element.ShortDescription ?? undefined,
          longDescription: element.LongDescription ?? undefined,
          options: element.ValidValues,
          order: 900 + order,
        };

        const patchedNewField = overwriting
          ? {
              ...newField,
              ...asDynamic,
            }
          : newField;

        destinationFormConfig.dynamic.push(patchedNewField);
      } else {
        const name = element.Name as string;
        const ignored = ignoredAdvancedFields.find((x) => x === name);

        if (ignored) continue;

        const asAdvanced = advancedFields.find((x) => x === name || (x as CustomFormView).name === name);
        const overwriting = asAdvanced && typeof asAdvanced !== 'string';
        const order = overwriting && asAdvanced?.order !== undefined ? asAdvanced.order : index;

        const newField = {
          name: name as string,
          type: element.Type as ArgumentType,
          shortDescription: element.ShortDescription ?? undefined,
          longDescription: element.LongDescription ?? undefined,
          options: element.ValidValues,
          defaultValue: element.DefaultValue,
          order: 900 + order,
        };

        const patchedNewField = overwriting
          ? {
              ...newField,
              ...asAdvanced,
            }
          : newField;

        destinationFormConfig.advanced.push(patchedNewField);
      }
    }

    destinationFormConfig.custom.sort((a, b) => a.order! - b.order!);
    destinationFormConfig.dynamic.sort((a, b) => a.order! - b.order!);
    destinationFormConfig.advanced.sort((a, b) => a.order! - b.order!);

    this.destinationFormConfig.set(destinationFormConfig);
  });

  #updateDestinationForm(update: (form: DestinationFormValues) => void) {
    const form = copyDestinationForm(this.destinationForm());
    update(form);
    this.destinationForm.set(form);
    const url = this.#editSession.commit(form);
    if (url !== null && url !== this.targetUrl()) this.targetUrl.set(url);
  }

  getFieldValue(fieldGroup: 'custom' | 'dynamic' | 'advanced', fieldName: string) {
    const form = this.destinationForm();
    const field = form[fieldGroup][fieldName];

    if (!field) return null;

    return field;
  }

  getFormView(fieldGroup: 'custom' | 'dynamic' | 'advanced', fieldName: string) {
    const form = this.destinationFormConfig();
    const formView = form?.[fieldGroup].find((y) => y.name === fieldName);

    if (!formView) return null;

    return formView;
  }

  getDefaultFormView(optionName: string) {
    return {
      name: optionName,
      type: 'String',
      shortDescription: optionName,
      longDescription: $localize`This is an undocumented option.`,
    };
  }

  getFieldGroup(form: any, fieldGroup: string) {
    return form[fieldGroup];
  }

  hasLeadingSlash(str?: string | null) {
    return str?.startsWith('/') ?? false;
  }

  addAdvancedOption(formView: FormView) {
    this.#updateDestinationForm((form) => {
      form.advanced[formView.name] = formView.defaultValue;
    });
  }

  #timeValues = linkedSignal(() => {
    const values = this.destinationForm();
    const config = this.destinationFormConfig();
    const times = (group: keyof DestinationFormValues): Record<string, string> =>
      Object.fromEntries(
        (config?.[group] ?? [])
          .filter(({ type }) => type === 'Timespan' || type === 'DateTime')
          .map(({ name }) => [name, String(values[group][name] ?? '')])
      );
    return { custom: times('custom'), dynamic: times('dynamic'), advanced: times('advanced') };
  });
  #timeForm = form(this.#timeValues);

  destinationTimeField(group: keyof DestinationFormValues, name: string) {
    return this.#timeForm[group][name];
  }

  isTrue(value: any): boolean {
    if (typeof value === 'boolean') {
      return value;
    }
    if (typeof value === 'string') {
      const lowerValue = value.toLowerCase();
      return lowerValue === 'true' || lowerValue === '1' || lowerValue === 'yes' || lowerValue === 'on';
    }
    return false;
  }

  #integerValues = linkedSignal(() => {
    const values = this.destinationForm();
    const config = this.destinationFormConfig();
    const integers = (group: keyof DestinationFormValues): Record<string, number | null> =>
      Object.fromEntries(
        (config?.[group] ?? [])
          .filter(({ type }) => type === 'Integer')
          .map(({ name }) => {
            const value = values[group][name];
            const number = value == null || value === '' ? NaN : Number(value);
            return [name, Number.isFinite(number) ? number : null];
          })
      );
    return { custom: integers('custom'), dynamic: integers('dynamic'), advanced: integers('advanced') };
  });
  #integerForm = form(this.#integerValues);

  destinationIntegerField(group: keyof DestinationFormValues, name: string) {
    return this.#integerForm[group][name];
  }

  onKeyDown(
    fieldGroup: 'custom' | 'dynamic' | 'advanced',
    fieldName: string,
    type: FormView['type'],
    event: KeyboardEvent
  ) {
    if (type === 'Hostname' || type === 'Bucketname') {
      const controlKeys = ['Backspace', 'Delete', 'ArrowLeft', 'ArrowRight', 'Tab', 'Home', 'End'];
      if (controlKeys.includes(event.key)) return;
      if (event.key == '/' || event.key == '\\' || event.key == ':') {
        event.preventDefault();
        return;
      }
    }
  }

  updateFieldValue(fieldGroup: 'custom' | 'dynamic' | 'advanced', fieldName: string, newValue: any) {
    this.#updateDestinationForm((form) => {
      form[fieldGroup][fieldName] = newValue;
      // Provider defaults are applied only as part of the user's field edit.
      this.getFormView(fieldGroup, fieldName)?.onValueChange?.(newValue, form);
    });
  }

  /** The URLs of a UrlList field, with at least its fewest number of fields to fill in */
  urlListValues(fieldGroup: 'custom' | 'dynamic' | 'advanced', formView: FormView): string[] {
    const value = this.destinationForm()[fieldGroup][formView.name];
    const urls = Array.isArray(value) ? value.map((url) => String(url ?? '')) : [];
    while (urls.length < (formView.minItems ?? 1)) urls.push('');
    return urls;
  }

  setUrlListItem(fieldGroup: 'custom' | 'dynamic' | 'advanced', formView: FormView, index: number, url: string) {
    const urls = this.urlListValues(fieldGroup, formView);
    urls[index] = url;
    this.updateFieldValue(fieldGroup, formView.name, urls);
  }

  addUrlListItem(fieldGroup: 'custom' | 'dynamic' | 'advanced', formView: FormView) {
    const urls = this.urlListValues(fieldGroup, formView);
    if (formView.maxItems !== undefined && urls.length >= formView.maxItems) return;
    this.updateFieldValue(fieldGroup, formView.name, [...urls, '']);
  }

  /** The server shows a saved password, such as a masked destination URL, as this placeholder */
  #passwordPlaceholder = computed(() => this.#sysinfo.systemInfo()?.PasswordPlaceholder ?? null);

  canRemoveUrlListItem(urls: string[], formView: FormView, index: number) {
    return canRemoveListUrl(urls, index, formView.minItems ?? 1, this.#passwordPlaceholder());
  }

  removeUrlListItem(fieldGroup: 'custom' | 'dynamic' | 'advanced', formView: FormView, index: number) {
    const urls = this.urlListValues(fieldGroup, formView);
    if (!this.canRemoveUrlListItem(urls, formView, index)) return;
    urls.splice(index, 1);
    this.updateFieldValue(fieldGroup, formView.name, urls);
  }

  removeUrlListItemLabel(number: number) {
    return $localize`Remove destination ${number}:number:`;
  }

  isUrlListEmpty(urls: string[]) {
    return urls.every((url) => url.trim() === '');
  }

  /** The error of a UrlList field, once any of its URLs is filled in */
  urlListError(fieldGroup: 'custom' | 'dynamic' | 'advanced', formView: FormView): string | null {
    const urls = this.urlListValues(fieldGroup, formView);
    if (!formView.validateUrls || this.isUrlListEmpty(urls)) return null;
    return formView.validateUrls(urls, this.#passwordPlaceholder());
  }

  #multilineValues = linkedSignal(() => {
    const values = this.destinationForm();
    const config = this.destinationFormConfig();
    const multiline = (group: keyof DestinationFormValues): Record<string, string> =>
      Object.fromEntries(
        (config?.[group] ?? [])
          .filter(({ type }) => type === 'FreeText')
          .map(({ name }) => [name, String(values[group][name] ?? '')])
      );
    return { custom: multiline('custom'), dynamic: multiline('dynamic'), advanced: multiline('advanced') };
  });
  #multilineForm = form(this.#multilineValues);

  destinationMultilineField(group: keyof DestinationFormValues, name: string) {
    return this.#multilineForm[group][name];
  }

  pasteUrlPlaceholder = $localize`Pick a server, or paste a URL from your provider`;

  #freeTextValues = linkedSignal(() => {
    const values = this.destinationForm();
    const config = this.destinationFormConfig();
    const fields = (group: keyof DestinationFormValues): Record<string, string> =>
      Object.fromEntries(
        (config?.[group] ?? [])
          .filter((field) => field.type === 'NonValidatedSelectableString')
          .map(({ name }) => [name, String(values[group][name] ?? '')])
      );
    return { custom: fields('custom'), dynamic: fields('dynamic'), advanced: fields('advanced') };
  });
  #freeTextForm = form(this.#freeTextValues);

  destinationFreeTextField(group: keyof DestinationFormValues, name: string) {
    return this.#freeTextForm[group][name];
  }

  onFreeTextSelectClosed(select: ShipSelect, fieldGroup: 'custom' | 'dynamic' | 'advanced', fieldName: string) {
    syncFreeTextSelection(select, () => this.destinationForm()[fieldGroup][fieldName]);
  }

  onFieldPaste(fieldGroup: 'custom' | 'dynamic' | 'advanced', fieldName: string, event: ClipboardEvent) {
    const onPaste = this.getFormView(fieldGroup, fieldName)?.onPaste;
    const text = event.clipboardData?.getData('text/plain');
    if (!onPaste || !text) return;

    // Try the paste on a copy first, so an unhandled paste leaves the form untouched.
    const pasted = copyDestinationForm(this.destinationForm());
    if (!onPaste(text, pasted)) return;

    event.preventDefault();
    this.#updateDestinationForm((form) => {
      form.custom = pasted.custom;
      form.dynamic = pasted.dynamic;
      form.advanced = pasted.advanced;
    });
  }

  #sizeValues = linkedSignal(() => {
    const values = this.destinationForm();
    const config = this.destinationFormConfig();
    const sizes = (group: keyof DestinationFormValues): Record<string, string> =>
      Object.fromEntries(
        (config?.[group] ?? [])
          .filter((field) => field.type === 'Size')
          .map(({ name }) => [name, String(values[group][name] ?? '')])
      );
    return { custom: sizes('custom'), dynamic: sizes('dynamic'), advanced: sizes('advanced') };
  });
  #sizeForm = form(this.#sizeValues);

  destinationSizeField(group: keyof DestinationFormValues, name: string) {
    return this.#sizeForm[group][name];
  }

  removeAdvancedOption(fieldName: string) {
    this.#updateDestinationForm((form) => {
      delete form.advanced[fieldName];
    });
  }

  #choiceValues = linkedSignal(() => {
    const values = this.destinationForm();
    const config = this.destinationFormConfig();
    const choices = (group: keyof DestinationFormValues): Record<string, string> =>
      Object.fromEntries(
        (config?.[group] ?? [])
          .filter((field) => field.type === 'Enumeration')
          .map(({ name }) => [name, String(values[group][name] ?? '')])
      );
    return { custom: choices('custom'), dynamic: choices('dynamic'), advanced: choices('advanced') };
  });
  #choiceForm = form(this.#choiceValues);

  destinationChoiceField(group: keyof DestinationFormValues, name: string) {
    if (!Object.hasOwn(this.#choiceValues()[group], name)) return undefined;
    return this.#choiceForm[group][name];
  }

  mapOptions(item: FormView): { key: string; value: string | null | undefined }[] | null | undefined {
    const loadOptions = item.loadOptions;
    if (loadOptions) return loadOptions(this.injector)();

    const options = item.options;
    if (options) return options.map((x) => ({ key: x, value: x }));

    return null;
  }

  #booleanValues = linkedSignal(() => {
    const values = this.destinationForm();
    const config = this.destinationFormConfig();
    const booleans = (group: keyof DestinationFormValues): Record<string, boolean> =>
      Object.fromEntries(
        (config?.[group] ?? [])
          .filter(({ type }) => type === 'Boolean')
          .map(({ name }) => [name, this.isTrue(values[group][name])])
      );
    return { custom: booleans('custom'), dynamic: booleans('dynamic'), advanced: booleans('advanced') };
  });
  #booleanForm = form(this.#booleanValues);

  destinationBooleanField(group: keyof DestinationFormValues, name: string) {
    return this.#booleanForm[group][name];
  }

  mapOptionsWithFreeText(
    item: FormView,
    freeText: string | null | undefined
  ): { key: string; value: string | null | undefined }[] | null | undefined {
    const options = this.mapOptions(item);
    if (!options) return null;

    if (freeText && freeText.length > 0) {
      const existing = options.find((x) => x.value === freeText);
      if (!existing) {
        options.push({ key: freeText, value: freeText });
      }
    }

    return options;
  }

  #flagValues = linkedSignal(() => {
    const values = this.destinationForm();
    const config = this.destinationFormConfig();
    const flags = (group: keyof DestinationFormValues): Record<string, string> =>
      Object.fromEntries(
        (config?.[group] ?? [])
          .filter((field) => field.type === 'Flags')
          .map(({ name }) => [name, String(values[group][name] ?? '')])
      );
    return { custom: flags('custom'), dynamic: flags('dynamic'), advanced: flags('advanced') };
  });
  #flagsForm = form(this.#flagValues);

  destinationFlagsField(group: keyof DestinationFormValues, name: string) {
    return this.#flagsForm[group][name];
  }

  readonly oauthInProgress = signal(false);
  readonly oauthError = signal<string | null>(null);
  #oauthCleanup: (() => void) | null = null;

  constructor() {
    inject(DestroyRef).onDestroy(() => this.cancelOAuth());
  }

  #pathValues = linkedSignal(() => {
    const values = this.destinationForm();
    const config = this.destinationFormConfig();
    const paths = (group: keyof DestinationFormValues): Record<string, string | null> =>
      Object.fromEntries(
        (config?.[group] ?? [])
          .filter(({ type }) => type === 'FileTree')
          .map(({ name }) => [name, String(values[group][name] ?? '')])
      );
    return { custom: paths('custom'), dynamic: paths('dynamic'), advanced: paths('advanced') };
  });
  #pathForm = form(this.#pathValues);

  destinationPathField(group: keyof DestinationFormValues, name: string) {
    return this.#pathForm[group][name];
  }

  #resolveBackupId() {
    return this.useBackupState() ? this.#backupState.backupId() : this.backupId();
  }

  #resolveConnectionStringId() {
    return this.useBackupState() ? this.#backupState.connectionStringId() : this.connectionStringId();
  }

  browse(fieldGroup: 'custom' | 'dynamic' | 'advanced', fieldName: string, newValue: any) {
    const url = this.targetUrl();
    if (!url || !needsHostKeyApproval(url)) {
      this.#openBrowseDialog(fieldGroup, fieldName);
      return;
    }

    this.#approveHostKey(url).subscribe((approvedUrl) => {
      if (approvedUrl === null || this.targetUrl() !== url) return;

      if (approvedUrl !== url) {
        // Load the approved URL now, so the picked folder is added to it rather than to the old one
        this.destinationForm.set(this.#editSession.load(approvedUrl));
        this.canEditFields.set(this.#editSession.canEdit);
        this.targetUrl.set(approvedUrl);
      }

      this.#openBrowseDialog(fieldGroup, fieldName);
    });
  }

  /**
   * Tests the destination without dialogs, and asks to approve the host key only when the test reports one.
   * Emits the URL to browse, with the approved host key, or null when the key was not approved.
   */
  #approveHostKey(url: string) {
    const test = (suppressErrorDialogs: boolean) =>
      this.#testDestination.testDestination(
        url,
        this.#resolveBackupId(),
        this.#resolveConnectionStringId(),
        this.sourcePrefix(),
        0,
        this.remoteType(),
        suppressErrorDialogs,
        'error',
        true
      );

    return test(true).pipe(
      switchMap((res) =>
        res.action !== 'approve-host-key'
          ? of(url)
          : test(false).pipe(
              map((approval) =>
                approval.action === 'approve-host-key' && approval.suggestedUrl ? approval.suggestedUrl : null
              )
            )
      )
    );
  }

  #folderValues = linkedSignal(() => {
    const values = this.destinationForm();
    const config = this.destinationFormConfig();
    const folders = (group: keyof DestinationFormValues): Record<string, string | null> =>
      Object.fromEntries(
        (config?.[group] ?? [])
          .filter(({ type }) => type === 'FolderTree')
          .map(({ name }) => [name, String(values[group][name] ?? '')])
      );
    return { custom: folders('custom'), dynamic: folders('dynamic'), advanced: folders('advanced') };
  });
  #folderForm = form(this.#folderValues);

  destinationFolderField(group: keyof DestinationFormValues, name: string) {
    return this.#folderForm[group][name];
  }

  #openBrowseDialog(fieldGroup: 'custom' | 'dynamic' | 'advanced', fieldName: string) {
    // The tree lists folders relative to the current target URL, so the picked
    // path must be appended to the path that was already configured.
    const basePath = (this.destinationForm()[fieldGroup][fieldName] ?? '') as string;

    const dialogRef = this.#dialogService.open(BrowsePathDialog, {
      maxWidth: '700px',
      maxHeight: '80vh',
      width: '100%',
      closeOnOutsideClick: false,
      data: {
        backupId: this.#resolveBackupId(),
        destinationUrl: this.targetUrl(),
        connectionStringId: this.#resolveConnectionStringId(),
        sourcePrefix: this.sourcePrefix(),
        destinationType: this.remoteType(),
        basePath,
      },
    });

    dialogRef.closed.subscribe((destination) => {
      if (!destination) return;

      destination = destination.replace(/^\/+/, '');

      const fullPath = concatPaths(basePath, destination);

      this.#updateDestinationForm((form) => {
        form[fieldGroup][fieldName] = fullPath;
      });
    });
  }

  #passwordValues = linkedSignal(() => {
    const values = this.destinationForm();
    const config = this.destinationFormConfig();
    const passwords = (group: keyof DestinationFormValues): Record<string, string> =>
      Object.fromEntries(
        (config?.[group] ?? [])
          .filter(({ type }) => type === 'Password')
          .map(({ name }) => [name, String(values[group][name] ?? '')])
      );
    return { custom: passwords('custom'), dynamic: passwords('dynamic'), advanced: passwords('advanced') };
  });
  #passwordForm = form(this.#passwordValues);

  destinationPasswordField(group: keyof DestinationFormValues, name: string) {
    return this.#passwordForm[group][name];
  }

  oauthStartTokenCreation(
    backendKey: string,
    fieldGroup: 'custom' | 'dynamic' | 'advanced',
    fieldName: string,
    usev2?: number | null
  ) {
    if (this.oauthInProgress()) return false;
    this.oauthError.set(null);

    let oauthUrl = (usev2 ?? 1) == 2 ? this.#sysinfo.defaultOAuthUrlV2() : this.#sysinfo.defaultOAuthUrl();

    const serverOverride = this.#serverSettings.serverSettings()?.['--oauth-url'];
    if (serverOverride && serverOverride.length > 0) oauthUrl = serverOverride;

    if (this.useBackupState()) {
      const backupServerOverride = this.#backupState.mapFormsToSettings().find((x) => x.Name === '--oauth-url')?.Value;
      if (backupServerOverride && backupServerOverride.length > 0) oauthUrl = backupServerOverride;
    }

    const formOverride = this.destinationForm().advanced['oauth-url'];
    if (formOverride && formOverride.length > 0) oauthUrl = formOverride;

    // The URL can come from stored or imported settings, so only allow http(s)
    const startUrl = parseHttpUrl(oauthUrl, window.location.href);
    if (!startUrl) {
      this.oauthError.set($localize`The authorization URL is invalid.`);
      return false;
    }
    // The server refuses to send an AuthID to an OAuth server it was not started with,
    // so a login on such a server is not started either
    if (!isAllowedServer(startUrl, this.#sysinfo.allowedOAuthServers())) {
      this.oauthError.set(
        $localize`The OAuth server ${startUrl.origin} is not allowed. Only the built-in OAuth servers are used, unless the server is started with --oauth-allowed-servers listing the additional server.`
      );
      return false;
    }
    // The option holds the token refresh endpoint, the login page is its parent
    startUrl.pathname = startUrl.pathname.replace(/\/refresh\/?$/, '/');
    startUrl.searchParams.set('type', backendKey);
    // The login page sends the AuthID back to this origin, which is not always in the Referer header
    startUrl.searchParams.set('origin', window.location.origin);

    const w = 450;
    const h = 600;
    const left = screen.width / 2 - w / 2;
    const top = screen.height / 2 - h / 2;
    const wnd = window.open(
      startUrl.href,
      '_blank',
      'height=' + h + ',width=' + w + ',menubar=0,status=0,titlebar=0,toolbar=0,left=' + left + ',top=' + top
    );

    if (!wnd) {
      this.oauthError.set($localize`The authorization window was blocked. Allow pop-ups and try again.`);
      return false;
    }

    const onMessage = (event: MessageEvent) => {
      if (event.source !== wnd || event.origin !== startUrl.origin || typeof event.data !== 'string') return;
      const authId = event.data.startsWith('authid:') ? event.data.slice('authid:'.length) : '';
      if (authId.trim()) {
        this.#updateDestinationForm((form) => {
          form[fieldGroup][fieldName] = authId;
        });
      } else {
        this.oauthError.set($localize`Authorization failed. Try again.`);
      }
      this.cancelOAuth();
    };

    const closeCheck = window.setInterval(() => {
      if (!wnd.closed) return;
      this.oauthError.set($localize`The authorization window was closed before it finished. Try again.`);
      this.cancelOAuth();
    }, 500);

    this.#oauthCleanup = () => {
      window.clearInterval(closeCheck);
      window.removeEventListener('message', onMessage);
      if (!wnd.closed) wnd.close();
    };
    window.addEventListener('message', onMessage);
    this.oauthInProgress.set(true);
    return false;
  }

  cancelOAuth() {
    this.#oauthCleanup?.();
    this.#oauthCleanup = null;
    this.oauthInProgress.set(false);
  }

  settingsAsText = computed(() => {
    const advanced = this.destinationForm().advanced;

    return Object.entries(advanced)
      .map(([key, value]) => {
        const name = key ?? '';
        let valueString = '';
        if (typeof value === 'boolean') {
          valueString = this.isTrue(value) ? 'True' : 'False';
        } else if (typeof value === 'number') {
          valueString = value.toString();
        } else if (value !== null && value !== undefined) {
          valueString = value.toString();
        }
        return `${name}=${valueString}`;
      })
      .join('\n');
  });

  #settingsTextDraft = linkedSignal(() => ({ text: this.settingsAsText() }));
  settingsTextForm = form(this.#settingsTextDraft, (fields) => {
    debounce(fields.text, 'blur');
  });

  updateSettingsFromText(newValue: string) {
    if (newValue === this.settingsAsText()) return;

    const newSettings = parseKeyValueTextToObject(newValue);
    this.#updateDestinationForm((form) => {
      form.advanced = newSettings;
    });
  }

  #showStorageIdEditor = computed(
    () =>
      this.destinationFormConfig()?.destinationType === 'duplicati' &&
      !this.isRestoreFlow() &&
      !!(this.hasManualStorageOptions() || (this.isConnectedToConsole() && this.hasStorageApiKey()))
  );
  storageIdEditable = linkedSignal({ source: this.#showStorageIdEditor, computation: () => false });
  #storageIdValues = linkedSignal(() => ({
    backupId: String(this.destinationForm().dynamic['duplicati-backup-id'] ?? ''),
  }));
  storageIdForm = form(this.#storageIdValues, (fields) => {
    disabled(fields.backupId, () => !this.storageIdEditable());
  });

  openConsole() {
    this.#remoteControlState.openConsole();
  }

  #filenAuthValues = linkedSignal(() => ({
    code: String(this.destinationForm().dynamic['two-factor-code'] ?? ''),
  }));
  filenAuthForm = form(this.#filenAuthValues);

  #performFilenAuth(url: string) {
    const backupId = this.#resolveBackupId();
    this.isAuthenticatingFilen.set(true);
    this.#webmoduleService
      .getFilenApiKey(url, backupId)
      .pipe(finalize(() => this.isAuthenticatingFilen.set(false)))
      .subscribe({
        next: (apiKey) => {
          if (apiKey.length === 0) {
            this.#dialogService.open(ConfirmDialogComponent, {
              data: {
                title: $localize`Authentication failed`,
                message: $localize`No API key was returned from the Filen server.`,
                confirmText: $localize`OK`,
              },
            });
            return;
          }

          this.#updateDestinationForm((form) => {
            form.advanced['api-key'] = apiKey;
            form.dynamic['two-factor-code'] = null;
          });
        },
        error: (error) => {
          console.error('Error authenticating Filen', error);
          this.#dialogService.open(ConfirmDialogComponent, {
            data: {
              title: $localize`Authentication failed`,
              message: $localize`An error occurred while requesting the Filen API key: ${error.message}`,
              confirmText: $localize`OK`,
            },
          });
        },
      });
  }

  authenticateFilen() {
    const url = this.targetUrl();
    if (!url) return;

    const form = this.destinationForm();
    const apiKey = form.advanced['api-key'];

    if (apiKey && apiKey.length > 0) {
      this.#dialogService.open(ConfirmDialogComponent, {
        data: {
          title: $localize`Confirm re-authenticate?`,
          message: $localize`You already have an API key. Are you sure you want to re-authenticate?`,
          confirmText: $localize`Yes`,
          cancelText: $localize`Cancel`,
        },
        closed: (res) => {
          if (!res) return;

          // Remove 'api-key' temporarily to force re-authentication
          var u = new URL(url);
          u.searchParams.delete('api-key');
          this.#performFilenAuth(u.toString());
        },
      });
      return;
    }

    this.#performFilenAuth(url);
  }
}
