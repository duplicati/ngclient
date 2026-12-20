import { HttpClient } from '@angular/common/http';
import {
  ChangeDetectionStrategy,
  Component,
  computed,
  DestroyRef,
  inject,
  input,
  linkedSignal,
  output,
  signal,
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { form, FormField } from '@angular/forms/signals';
import { ShipButton } from '@ship-ui/core/ship-button';
import { ShipCheckbox } from '@ship-ui/core/ship-checkbox';
import { ShipFormField } from '@ship-ui/core/ship-form-field';
import { ShipSelect } from '@ship-ui/core/ship-select';
import { finalize } from 'rxjs';
import { ENVIRONMENT_TOKEN } from '../../../../../environments/environment-token';
import { SysinfoState } from '../../../../core/states/sysinfo.state';
import { getApiBase, getApiConfigHeaders } from '../../../../core/utils/proxy-config.util';
import { NullableTextControl } from '../../../general/nullable-text-control';
import { EmailReportsDialogData } from '../email-reports-dialog/email-reports-dialog.component';
import { EMAIL_LEVELS, parseLevels, sameOptionValue, serializeLevels } from '../email-reports-dialog/email-reports';
import { isOptionTrue } from '../option-value-control';
import { joinBotToken, readTelegramOptions, splitBotToken, TELEGRAM_OPTIONS as option } from './telegram-reports';

type TestResponse = { Success: boolean; Error?: string | null; StatusCode?: string; Data?: { Log?: string[] } };

@Component({
  selector: 'app-telegram-reports-dialog',
  imports: [FormField, NullableTextControl, ShipButton, ShipCheckbox, ShipFormField, ShipSelect],
  templateUrl: './telegram-reports-dialog.component.html',
  styles: `
    :host,
    section,
    fieldset {
      display: grid;
      gap: 0.75rem;
    }
    header {
      padding: 1.5rem 1.5rem 0;
    }
    h3 {
      margin: 0;
    }
    fieldset {
      border: 0;
      padding: 0;
      margin: 0;
      min-width: 0;
    }
    legend {
      margin-bottom: 0.5rem;
    }
    .choices {
      display: flex;
      flex-wrap: wrap;
      gap: 0.75rem;
    }
    pre {
      max-height: 15rem;
      overflow: auto;
      white-space: pre-wrap;
      overflow-wrap: anywhere;
    }
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class TelegramReportsDialogComponent {
  #http = inject(HttpClient);
  #env = inject(ENVIRONMENT_TOKEN);
  #sysinfo = inject(SysinfoState);
  #destroyRef = inject(DestroyRef);
  data = input<EmailReportsDialogData>();
  closed = output<Record<string, string> | undefined>();
  own = computed(() => readTelegramOptions(this.data()?.options));
  inherited = computed(() => readTelegramOptions(this.data()?.inherited ?? []));
  #initialToken = computed(() => {
    const own = this.own();
    const inherited = this.inherited();
    return own[option.botId] || own[option.apiKey]
      ? joinBotToken(own[option.botId] ?? inherited[option.botId], own[option.apiKey] ?? inherited[option.apiKey])
      : '';
  });
  operationOptions = computed(
    () => this.#sysinfo.allOptions().find((x) => x.name === option.operations)?.options ?? ['Backup']
  );
  #defaultOperations = computed(
    () => this.#sysinfo.allOptions().find((x) => x.name === option.operations)?.defaultValue ?? 'Backup'
  );
  levelOptions = EMAIL_LEVELS;
  levelLabels = {
    Success: $localize`Success`,
    Warning: $localize`Warning`,
    Error: $localize`Error`,
    Fatal: $localize`Fatal error`,
  };
  levels = linkedSignal(() => parseLevels(this.own()[option.level] ?? this.inherited()[option.level]));
  anyOperation = linkedSignal(() =>
    isOptionTrue(this.own()[option.anyOperation] ?? this.inherited()[option.anyOperation] ?? 'false')
  );
  fields = form(
    linkedSignal(() => ({
      token: this.#initialToken(),
      chat: this.own()[option.chat] ?? '',
      topic: this.own()[option.topic] ?? '',
      operations: this.own()[option.operations] ?? this.inherited()[option.operations] ?? this.#defaultOperations(),
    }))
  );
  invalidToken = computed(() => {
    const token = this.fields.token().value().trim();
    return !!token && token !== this.#initialToken() && !splitBotToken(token);
  });
  maskedToken = computed(() => {
    const placeholder = this.#sysinfo.systemInfo()?.PasswordPlaceholder;
    return !!placeholder && splitBotToken(this.fields.token().value())?.apiKey === placeholder;
  });
  valid = computed(
    () =>
      !this.invalidToken() &&
      this.levels().length > 0 &&
      (this.anyOperation() || !!this.fields.operations().value().trim())
  );
  supportsTest = computed(
    () => this.#sysinfo.systemInfo()?.APIExtensions?.includes('v2:report:test-telegram') ?? false
  );
  sending = signal(false);
  testFailure = $localize`The test message could not be sent.`;
  testResult = signal<TestResponse | null>(null);
  resultLog = computed(() => this.testResult()?.Data?.Log?.join('\n') ?? '');

  toggleLevel(level: string, checked: boolean) {
    this.levels.update((levels) =>
      checked ? [...new Set([...levels, level])] : levels.filter((item) => item !== level)
    );
  }

  result() {
    const { token, chat, topic, operations } = this.fields().value();
    const inherited = this.inherited();
    const own = this.own();
    const unchanged = token.trim() === this.#initialToken();
    const split = splitBotToken(token);
    const initial = splitBotToken(this.#initialToken());
    const level = serializeLevels(this.levels());
    return {
      [option.botId]:
        unchanged || (split && split.botId === initial?.botId) ? (own[option.botId] ?? '') : (split?.botId ?? ''),
      [option.apiKey]:
        unchanged || (split && split.apiKey === initial?.apiKey) ? (own[option.apiKey] ?? '') : (split?.apiKey ?? ''),
      [option.chat]: chat.trim(),
      [option.topic]: topic.trim(),
      [option.level]: sameOptionValue(level, inherited[option.level] ?? 'All') ? '' : level,
      [option.anyOperation]:
        this.anyOperation() === isOptionTrue(inherited[option.anyOperation] ?? 'false')
          ? ''
          : String(this.anyOperation()),
      [option.operations]: sameOptionValue(operations, inherited[option.operations] ?? this.#defaultOperations())
        ? ''
        : operations.trim(),
    };
  }

  save() {
    if (this.valid() && !this.sending()) this.closed.emit(this.result());
  }

  cancel() {
    this.closed.emit(undefined);
  }

  sendTest() {
    if (!this.supportsTest() || !this.valid() || this.sending()) return;
    this.sending.set(true);
    this.testResult.set(null);
    const data = this.data();
    const Options = Object.fromEntries(
      Object.entries({ ...this.own(), ...this.result() }).filter(([, value]) => value !== '')
    );
    this.#http
      .post<TestResponse>(
        `${getApiBase()}${this.#env.baseUrl}/v2/report/test-telegram`,
        {
          Options,
          BackupId: data?.backupId ?? null,
          IncludeGlobalOptions: !!data?.inheritsGlobalOptions,
        },
        { headers: getApiConfigHeaders() }
      )
      .pipe(
        takeUntilDestroyed(this.#destroyRef),
        finalize(() => this.sending.set(false))
      )
      .subscribe({
        next: (response) => this.testResult.set(response),
        error: (error: { message?: string; error?: { requestBody?: TestResponse; Error?: string } }) =>
          this.testResult.set(
            error.error?.requestBody ?? { Success: false, Error: error.error?.Error ?? error.message }
          ),
      });
  }
}
