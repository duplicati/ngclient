import { applyEach, form, FormField, max, min } from '@angular/forms/signals';
import { NullableTextControl } from '../general/nullable-text-control';
import { KeyboardActionDirective } from '../../core/directives/keyboard-action.directive';
import {
  ChangeDetectionStrategy,
  Component,
  computed,
  effect,
  inject,
  Injector,
  linkedSignal,
  signal,
  viewChildren,
} from '@angular/core';
import { FormBuilder, FormGroup } from '@angular/forms';
import { ActivatedRoute, Router } from '@angular/router';
import { ShipAlert } from '@ship-ui/core/ship-alert';
import { ShipButton } from '@ship-ui/core/ship-button';
import { ShipCard } from '@ship-ui/core/ship-card';
import { ShipDialog, ShipDialogService } from '@ship-ui/core/ship-dialog';
import { ShipFormField } from '@ship-ui/core/ship-form-field';
import { ShipIcon } from '@ship-ui/core/ship-icon';
import { ShipMenu } from '@ship-ui/core/ship-menu';
import { ShipProgressBar } from '@ship-ui/core/ship-progress-bar';
import { ShipSelect } from '@ship-ui/core/ship-select';
import { ShipToggle } from '@ship-ui/core/ship-toggle';
import { ShipToggleCard } from '@ship-ui/core/ship-toggle-card';
import { defer, firstValueFrom } from 'rxjs';
import { ConfirmDialogComponent } from '../../core/components/confirm-dialog/confirm-dialog.component';
import { DuplicatiServer, IDynamicModule } from '../../core/openapi';
import { ConnectionStringsState } from '../../core/states/connection-strings.state';
import { DestinationTypeOption } from '../../core/states/destinationconfig.state';
import { BackupState } from '../backup.state';
import {
  BackupTargetUrl,
  secondaryDestinationMode,
  secondaryDestinationCount,
  secondaryDestinationError,
} from '../models/backup-form-mappers';
import { TestState, TestUrl } from '../source-data/target-url-dialog/test-url/test-url';
import { DestinationSourceToggleComponent } from './destination-source-toggle/destination-source-toggle.component';
import { DestinationListItemComponent } from './destination-list-item/destination-list-item.component';
import { DestinationListComponent } from './destination-list/destination-list.component';
import { getConfigurationByKey, getConfigurationByUrl, getSimplePath } from './destination.config-utilities';
import { SingleDestinationComponent } from './single-destination/single-destination.component';

const fb = new FormBuilder();

export const createDestinationForm = (
  defaults = {
    destinations: [],
  }
) => {
  return fb.group({
    destinations: fb.array<DestinationFormGroup>(defaults.destinations),
  });
};

export const createDestinationFormGroup = ({
  key,
  customGroup,
  dynamicGroup,
  advancedGroup,
}: {
  key: string;
  customGroup: FormGroup;
  dynamicGroup: FormGroup;
  advancedGroup: FormGroup;
}) => {
  return fb.group({
    destinationType: fb.control<string>(key),
    custom: customGroup,
    dynamic: dynamicGroup,
    advanced: advancedGroup,
  });
};

export type DestinationFormGroup = ReturnType<typeof createDestinationFormGroup>;
export type DestinationFormGroupValue = ReturnType<typeof createDestinationFormGroup>['value'];

@Component({
  selector: 'app-destination',
  imports: [
    FormField,
    NullableTextControl,
    KeyboardActionDirective,
    SingleDestinationComponent,
    DestinationListComponent,
    DestinationListItemComponent,
    DestinationSourceToggleComponent,
    TestUrl,

    ShipButton,
    ShipFormField,
    ShipMenu,
    ShipIcon,
    ShipDialog,
    ShipAlert,
    ShipCard,
    ShipProgressBar,
    ShipSelect,
    ShipToggleCard,
    ShipToggle,
  ],
  templateUrl: './destination.component.html',
  styleUrl: './destination.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export default class DestinationComponent {
  #router = inject(Router);
  #route = inject(ActivatedRoute);
  #backupState = inject(BackupState);
  #connectionStringsState = inject(ConnectionStringsState);
  #dialog = inject(ShipDialogService);
  injector = inject(Injector);

  testUrlComponents = viewChildren<TestUrl>('testUrl');

  // We manage local test states for the list. BackupState's signal might be used for global valid status if we want,
  // but for the list we need individual states.
  testStates = signal<TestState[]>([]);

  targetUrls = this.#backupState.targetUrls;
  targetForms = form(this.targetUrls);
  synchronizationMode = secondaryDestinationMode;
  synchronizationValues = linkedSignal(() =>
    this.targetUrls().map((target) => {
      const count = secondaryDestinationCount(target);
      return {
        mode: secondaryDestinationMode(target) as string | null,
        interval: target.interval ?? '',
        count: typeof count === 'number' ? count : null,
      };
    })
  );
  synchronizationForm = form(this.synchronizationValues, (fields) => {
    applyEach(fields, (row) => {
      min(row.count, 1);
      max(row.count, 2147483647);
    });
  });
  synchronizationError = secondaryDestinationError;
  hasInvalidSynchronization = computed(() => this.targetUrls().slice(1).some(secondaryDestinationError));
  #synchronizationModes = [
    { value: 'inline', label: $localize`After every successful backup` },
    { value: 'interval', label: $localize`After a time interval` },
    { value: 'counting', label: $localize`After a number of successful backups` },
  ];

  synchronizationModes(target: BackupTargetUrl) {
    const mode = secondaryDestinationMode(target);
    return this.#synchronizationModes.some((option) => option.value === mode)
      ? this.#synchronizationModes
      : [...this.#synchronizationModes, { value: mode, label: $localize`Other mode: ${target.mode}` }];
  }

  updateSynchronizationMode(index: number, mode: string) {
    const target = this.targetUrls()[index];
    if (!target || index < 1) return;
    const changes: Pick<BackupTargetUrl, 'mode' | 'interval' | 'options'> = { mode };
    if (mode === 'interval' && !target.interval) changes.interval = '1D';
    if (mode === 'counting' && secondaryDestinationCount(target) == null)
      changes.options = { ...target.options, count: 2 };
    this.#backupState.updateTargetSynchronization(index, changes);
  }

  updateSynchronizationInterval(index: number, interval: string) {
    this.#backupState.updateTargetSynchronization(index, { interval });
  }

  updateSynchronizationCount(index: number, count: number | null) {
    const target = this.targetUrls()[index];
    if (!target || index < 1) return;
    const options = { ...target.options };
    for (const key of Object.keys(options)) if (key.toLowerCase() === 'count') delete options[key];
    this.#backupState.updateTargetSynchronization(index, { options: { ...options, count } });
  }
  targetUrlModel = computed(() => this.targetUrls()[0]?.url ?? null);
  inputForm = form(signal({ targetUrlCtrl: null as string | null }));
  targetUrlCtrl = this.inputForm.targetUrlCtrl().value;
  targetUrlInitial = signal<string | null>(null);
  currentEditingIndex = signal<number | null>(null);
  targetUrlDialogOpen = signal(false);
  showCustomList = signal(false);
  /** Which list is shown while a destination is being chosen; specifying one comes first */
  destinationSource = signal<string | null>('new');
  showSavedDestinations = computed(() => this.destinations().length > 0 && this.destinationSource() === 'saved');
  isConnectionStringSaved = this.#backupState.isConnectionStringSaved;

  destinations = this.#connectionStringsState.destinations;
  isLoadingDestinations = this.#connectionStringsState.resourceDestinations.isLoading;

  isNew = this.#backupState.isNew;
  backupId = this.#backupState.backupId;

  selectedDestinationType = computed(() => {
    const targetUrl = this.targetUrlModel();

    if (!targetUrl) return null;

    return getConfigurationByUrl(targetUrl) ?? null;
  });

  isLoadingDestinationEffect = effect(() => {
    // If there are no stored destinations, skip the button click
    const isLoading = this.isLoadingDestinations();
    const destinations = this.destinations();
    const currentTargets = this.targetUrls();
    if (!isLoading && destinations.length == 0 && currentTargets.length == 0) {
      this.toggleCustomList();
    }
  });

  selectedDestinationTypeOption = computed(() => {
    const x = this.selectedDestinationType();
    return x
      ? ({
          key: x.customKey ?? x.key,
          customKey: x.customKey ?? null,
          displayName: x.displayName,
          description: x.description,
          sourceDescription: x.sourceDescription ?? null,
          icon: x.icon,
        } as DestinationTypeOption)
      : null;
  });

  getConnectionString(id: number | null) {
    const connectionString = this.#connectionStringsState.destinations().find((d) => d.ID === id);
    console.log('connection', connectionString);
    return connectionString;
  }

  getSimplePath(url: string | null) {
    if (!url) return '';
    return getSimplePath(url);
  }

  copyTargetUrl(index: number = 0) {
    const url = this.targetUrls()[index]?.url;
    if (url) navigator.clipboard.writeText(url);
  }

  openTargetUrlDialog(index: number = 0) {
    const targetUrl = this.targetUrls()[index]?.url ?? null;
    this.targetUrlCtrl.set(targetUrl);
    this.targetUrlInitial.set(targetUrl);
    this.currentEditingIndex.set(index);
    this.targetUrlDialogOpen.set(true);
  }

  closeTargetUrlDialog(submit = false) {
    this.targetUrlDialogOpen.set(false);

    const targetUrl = this.targetUrlCtrl();
    const initialTargetUrl = this.targetUrlInitial();

    if (!submit || targetUrl === initialTargetUrl || !targetUrl) return;

    const index = this.currentEditingIndex();
    if (index !== null) {
      const currentId = this.targetUrls()[index]?.connectionStringId ?? null;
      const currentKey = this.targetUrls()[index]?.urlKey ?? null;
      this.#backupState.updateTargetUrl(index, targetUrl, currentId, currentKey);
    } else {
      // Should not happen if opened via button that sets index
      this.#backupState.setTargetUrl(targetUrl);
    }

    this.currentEditingIndex.set(null);
  }

  setDestination(key: IDynamicModule['Key']) {
    const config = getConfigurationByKey(key ?? '');
    if (!config) return;

    const url = config.mapper.default ? config.mapper.default(this.#backupState.backupName() ?? '') : `${key}://`;

    if (this.currentEditingIndex() !== null) {
      this.#backupState.updateTargetUrl(this.currentEditingIndex()!, url, null, null);
      this.updateTestState(this.currentEditingIndex()!, null);
      this.currentEditingIndex.set(null);
      this.showCustomList.set(false);
      return;
    }

    this.#backupState.addTargetUrl(url, null, null);
    this.#rememberChosen();
    this.showCustomList.set(false);
    this.isAddingNew.set(false);
  }

  /** The destinations chosen from the lists during this visit to the step, newest last; Go back returns from these to the list */
  #chosenHere: string[] = [];

  #rememberChosen() {
    const key = this.targetUrls().at(-1)?.uiKey;
    if (key) this.#chosenHere.push(key);
  }

  // Sync test states with target urls length
  // We try to preserve existing states if possible, but indices might shift.
  // For now simple resizing/resetting of new ones.
  targetUrlsEffect = effect(() => {
    const urls = this.targetUrls();
    this.testStates.update((states) => {
      if (states.length === urls.length) return states;

      const newStates = [...states];
      if (newStates.length < urls.length) {
        for (let i = newStates.length; i < urls.length; i++) {
          newStates.push(null);
        }
      } else {
        newStates.length = urls.length;
      }
      return newStates;
    });
  });

  selectSavedDestination(option: any) {
    if (!option.BaseUrl) return;
    if (!option.BaseUrl) return;

    if (this.targetUrls().length === 0) {
      this.#backupState.setTargetUrl(option.BaseUrl, true, option.ID, null);
    } else {
      this.#backupState.addTargetUrl(option.BaseUrl, option.ID, null);
      this.showCustomList.set(false);
      this.isAddingNew.set(false);
    }
    this.#rememberChosen();
  }

  toggleCustomList() {
    this.currentEditingIndex.set(null);
    this.showCustomList.set(true);
  }

  isAddingNew = signal(false);

  startAddingNew() {
    this.isAddingNew.set(true);
    if (this.destinations().length === 0) this.showCustomList.set(true);
  }

  changeDestination(index: number) {
    this.currentEditingIndex.set(index);
    this.showCustomList.set(true);
  }

  closeCustomList() {
    this.showCustomList.set(false);
    this.currentEditingIndex.set(null);
    this.isAddingNew.set(false);
  }

  removeDestination(index: number) {
    this.testStates.update((states) => states.filter((_, stateIndex) => stateIndex !== index));
    this.#backupState.removeTargetUrl(index);
  }

  canMakePrimary(index: number) {
    return this.#backupState.canMakePrimary(index);
  }

  /**
   * Makes a secondary destination the primary one. A saved backup has a local database that describes the
   * primary destination, and synchronization removes files the primary does not have, so the user confirms
   * first. The server then makes the swap, as only it has the credentials of both destinations.
   */
  makePrimary(index: number) {
    if (!this.canMakePrimary(index)) return;
    if (this.isNew()) {
      this.#backupState.makePrimary(index);
      this.#swapTestStates(index);
      return;
    }

    this.#dialog.open(ConfirmDialogComponent, {
      maxWidth: '550px',
      width: '100%',
      data: {
        title: $localize`Make this the primary destination?`,
        message: $localize`Backups will be written to this destination, and the current primary destination becomes a secondary destination that is synchronized from it. Only do this when this destination is fully synchronized: the local database must match the files in it, and files that exist only in the current primary destination are deleted at the next synchronization. The change is saved right away.`,
        confirmText: $localize`Make primary`,
        cancelText: $localize`Cancel`,
      },
      closed: (confirmed) => {
        if (confirmed) this.#backupState.makePrimaryOnServer(index).subscribe(() => this.#swapTestStates(index));
      },
    });
  }

  #swapTestStates(index: number) {
    this.testStates.update((states) => {
      const swapped = [...states];
      swapped[0] = states[index] ?? null;
      swapped[index] = states[0] ?? null;
      return swapped;
    });
  }

  updateTargetUrl(index: number, url: string | null) {
    if (!url) return;
    const currentId = this.targetUrls()[index]?.connectionStringId ?? null;
    const currentKey = this.targetUrls()[index]?.urlKey ?? null;
    this.#backupState.updateTargetUrl(index, url, currentId, currentKey);

    // If we want to separate them if the user want to
    // this.#backupState.updateTargetUrl(index, url, null);

    // Reset test state for this index
    this.updateTestState(index, null);
  }

  updateTestState(index: number, state: TestState) {
    this.testStates.update((states) => {
      const newStates = [...states];
      newStates[index] = state;
      return newStates;
    });
  }

  toggleSave(index: number) {
    this.#backupState.toggleSaveConnectionString(index);
  }

  /**
   * Steps back one level at a time: out of adding a destination or changing a destination's type, then from a
   * destination chosen during this visit to the list it was chosen from, and only then to the previous step.
   */
  goBack() {
    const targets = this.targetUrls();
    const choosing = this.isAddingNew() || this.showCustomList() || this.currentEditingIndex() !== null;
    if (choosing && targets.length > 0) {
      this.closeCustomList();
      return;
    }

    const lastIndex = targets.length - 1;
    if (lastIndex >= 0 && targets[lastIndex].uiKey === this.#chosenHere.at(-1)) {
      this.#chosenHere.pop();
      this.removeDestination(lastIndex);
      if (lastIndex > 0) this.startAddingNew();
      return;
    }

    this.#router.navigate(['source-data'], { relativeTo: this.#route.parent });
  }

  isAdvancing = signal(false);
  databaseChoice = signal<{ url: string; path: string } | null>(null);
  databaseLookupError = signal(false);

  cancelDatabaseChoice() {
    this.databaseChoice.set(null);
  }

  chooseDatabase(reuse: boolean) {
    const choice = this.databaseChoice();
    this.databaseChoice.set(null);
    if (!choice || !this.isNew() || this.targetUrls()[0]?.url !== choice.url) return;
    this.#backupState.reusedDatabase.set(reuse ? choice : null);
    this.#navigateToNext();
  }

  async next() {
    if (this.isAdvancing() || this.databaseChoice() || this.hasInvalidSynchronization()) return;
    this.isAdvancing.set(true);
    this.databaseLookupError.set(false);
    try {
      const isNew = this.#backupState.isNew();

      if (!isNew) {
        this.#navigateToNext();
        return;
      }

      const components = this.testUrlComponents();

      // Sequential validation
      for (let i = 0; i < components.length; i++) {
        const component = components[i];

        // TestUrl resets the state when the URL changes, so 'success' is valid for the current URL
        const currentState = this.testStates()[i];

        if (currentState && typeof currentState !== 'string' && currentState.action === 'success') {
          continue;
        }

        // With [askToCreate]="true" this prompts before creating a missing folder,
        // and waits for an already running test (e.g. Create folder) of the same URL
        const result = await component.testDestination(false);

        if (result?.action !== 'success' || result.targetUrl !== component.targetUrl()) {
          // Stop here. The component shows the error.
          return;
        }
      }

      if (this.#backupState.isSyncMode()) {
        this.#navigateToNext();
        return;
      }

      const url = this.targetUrls()[0]?.url;
      const id = this.backupId();
      if (!url) return;
      try {
        const database = await firstValueFrom(
          defer(() => this.injector.get(DuplicatiServer).postApiV1RemoteoperationDbpath({ body: { path: url } }))
        );
        if (!this.isNew() || this.backupId() !== id || this.targetUrls()[0]?.url !== url) return;
        if (database.Exists && database.Path) {
          this.databaseChoice.set({ url, path: database.Path });
          return;
        }
        this.#backupState.reusedDatabase.set(null);
      } catch {
        this.databaseLookupError.set(true);
        return;
      }
      this.#navigateToNext();
    } finally {
      this.isAdvancing.set(false);
    }
  }

  #navigateToNext() {
    if (this.#backupState.shouldAutoSave()) {
      // In the new world we might want to ensure all connection string IDs are saved/updated?
      // But backupState submit handles saving logic for connection strings now (if we implemented it correctly there)
      // or at least logic exists.
      this.#backupState.submit(true);
    }

    this.#router.navigate(['schedule'], { relativeTo: this.#route.parent });
  }
}
