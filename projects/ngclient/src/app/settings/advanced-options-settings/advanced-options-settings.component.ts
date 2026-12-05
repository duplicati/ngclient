import {
  ChangeDetectionStrategy,
  Component,
  computed,
  DestroyRef,
  effect,
  ElementRef,
  inject,
  signal,
  viewChild,
} from '@angular/core';
import { ReactiveFormsModule } from '@angular/forms';
import { ShipAlert } from '@ship-ui/core/ship-alert';
import { ShipButton } from '@ship-ui/core/ship-button';
import { ShipIcon } from '@ship-ui/core/ship-icon';
import { defer } from 'rxjs';
import { OptionsListComponent } from '../../backup/options/options-list/options-list.component';
import { findOutOfRangeOption } from '../../backup/options/options-list/option-value-range';
import { SysinfoState } from '../../core/states/sysinfo.state';
import { DuplicatiServer, SettingDto } from '../../core/openapi';
import { AsyncOperation } from '../../core/signals/async-operation';
import { ServerSettingsService } from '../server-settings.service';

@Component({
  selector: 'app-advanced-options-settings',
  imports: [ReactiveFormsModule, OptionsListComponent, ShipButton, ShipIcon, ShipAlert],
  templateUrl: './advanced-options-settings.component.html',
  styleUrl: './advanced-options-settings.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export default class AdvancedOptionsSettingsComponent {
  #serverSettingsService = inject(ServerSettingsService);
  #dupServer = inject(DuplicatiServer);
  formRef = viewChild.required<ElementRef<HTMLFormElement>>('formRef');

  settings = signal<SettingDto[]>([]);
  #sysinfo = inject(SysinfoState);
  outOfRangeOption = computed(() => findOutOfRangeOption(this.settings(), this.#sysinfo.allOptions()));
  #save = new AsyncOperation<unknown>();
  #savedTimeout?: ReturnType<typeof setTimeout>;
  saveState = this.#save.state;
  isSubmitting = this.#save.pending;
  isLoadingOptions = signal(true);
  saved = signal(false);

  lastRecievedServerSettings = signal<{ [key: string]: string }>({});
  serverSettingsEffect = effect(() => {
    const serverSettings = this.#serverSettingsService.serverSettings();

    if (serverSettings === undefined) return;

    this.lastRecievedServerSettings.set(serverSettings);
    this.isLoadingOptions.set(true);

    const serverSettingEntries = Object.entries(serverSettings);
    serverSettingEntries.forEach(([key, value]) => {
      if (key.startsWith('--')) {
        const name = key.substring(2);

        this.settings.update((x) => {
          if (x.some((option) => option.Name === name || option.Name === key)) return x;

          x.push({
            Name: key,
            Value: value,
          } as any);

          return x;
        });
      }
    });
    this.isLoadingOptions.set(false);
  });

  constructor() {
    inject(DestroyRef).onDestroy(() => {
      this.#save.destroy();
      clearTimeout(this.#savedTimeout);
    });
  }

  submit() {
    if (this.isSubmitting() || this.isLoadingOptions() || this.outOfRangeOption()) return;
    clearTimeout(this.#savedTimeout);
    this.saved.set(false);

    const settings = this.settings();
    const lastRecievedServerSettings = this.lastRecievedServerSettings();
    const currentSettingNames = settings.map((s) => (s.Name?.startsWith('--') ? s.Name : `--${s.Name}`));
    const lastSettingKeys = Object.keys(lastRecievedServerSettings).filter((key) => key.startsWith('--'));
    const removedSettings = lastSettingKeys.filter((key) => !currentSettingNames.includes(key));
    const reduced = settings.reduce(
      (acc, curr) => {
        const name = curr.Name?.startsWith('--') ? curr.Name : `--${curr.Name}`;
        acc[name] = curr.Value!;
        return acc;
      },
      {} as { [key: string]: string | null }
    );

    removedSettings.forEach((key) => {
      reduced[key] = null;
    });

    this.#save.run(
      () => defer(() => this.#dupServer.patchApiV1Serversettings({ body: reduced })),
      () => {
        this.#serverSettingsService.refreshServerSettings();
        this.saved.set(true);
        this.#savedTimeout = setTimeout(() => this.saved.set(false), 3000);
      }
    );
  }
}
