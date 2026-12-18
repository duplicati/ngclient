import { inject, Injectable, signal } from '@angular/core';
import { ReplaySubject } from 'rxjs';
import { ENVIRONMENT_TOKEN } from '../../../environments/environment-token';
import { LOCALSTORAGE } from '../services/localstorage.token';
import { isRelaySupportEnabled } from '../utils/proxy-config.util';
import {
  allowedConsoleOrigins,
  allowedMachineServerOrigins,
  isAllowedMachineServerUrl,
} from '../utils/relay-allowlist.util';

export type Relayconfig = {
  accessToken: string;
  clientId: string;
  machineServerUrl: string;
  locale: string;
  /** The agent's public key (SubjectPublicKeyInfo PEM), used to encrypt commands end-to-end; absent for older consoles. */
  agentPublicKey?: string | null;
  /** The protocol version the agent authenticated with; 2 and later require encrypted commands. Absent for older consoles. */
  agentProtocolVersion?: number | null;
};

const ACCESS_MESSAGE_PREFIX = 'access:';
const CONNECTED_MESSAGE = 'connected';
const HANDSHAKE_COMPLETE_MESSAGE = 'handshake-complete';
const INVALID_CONFIG_MESSAGE = 'error:invalid-config';
const LOCALE_KEY = 'locale';
const DEFAULT_LOCALE = 'en-US';

@Injectable({
  providedIn: 'root',
})
export class RelayconfigState {
  #ls = inject(LOCALSTORAGE);
  #environment = inject(ENVIRONMENT_TOKEN);
  #config = signal<Relayconfig | null>(null);
  #useRelay = window.self !== window.top && isRelaySupportEnabled();
  #relayIsEnabled = signal(this.#useRelay);
  // Only read in a frame: outside one no configuration is taken from anyone
  #consoleOrigins = this.#useRelay ? allowedConsoleOrigins(this.#environment) : [];
  #machineServerOrigins = this.#useRelay ? allowedMachineServerOrigins(this.#environment) : [];

  relayIsEnabled = this.#relayIsEnabled.asReadonly();
  config = this.#config.asReadonly();
  configLoaded = this.#useRelay ? new ReplaySubject<boolean>() : null;
  isLoading = signal(this.#useRelay);

  parentIframeListner: AbortController | null = null;
  /**
   * The console origins that are told what happens here. Any page can put this interface in a frame, so
   * nothing is said to a page that is not a console, and nothing such a page says is acted on.
   */
  parentOrigins = this.#findParentOrigins();

  fetchConfig(): void {
    this.#killListener();

    if (!this.#useRelay) return;

    this.#relayIsEnabled.set(true);
    this.parentIframeListner = new AbortController();
    this.#sendMessageToParent(CONNECTED_MESSAGE);

    window.addEventListener<any>(
      'message',
      (event: MessageEvent) => {
        // Only the page that shows this interface hands it a configuration, and only when it is a console
        if (event.source !== window.parent) return;
        if (!this.#consoleOrigins.includes(event.origin)) return;
        if (typeof event.data !== 'string' || !event.data.startsWith(ACCESS_MESSAGE_PREFIX)) return;

        // The page that answered is the console, so only it hears the rest
        this.parentOrigins = [event.origin];

        const parsed = this.#parseConfig(event.data.slice(ACCESS_MESSAGE_PREFIX.length));
        if (parsed === null) {
          this.#sendMessageToParent(INVALID_CONFIG_MESSAGE);
          this.#relayIsEnabled.set(false);
          return;
        }

        const currentLocale = this.#ls.getItem(LOCALE_KEY) ?? DEFAULT_LOCALE;
        const newLocale = parsed.locale ?? DEFAULT_LOCALE;

        if (currentLocale !== newLocale) {
          this.#ls.setItem(LOCALE_KEY, newLocale);
          window.location.reload();
        }

        this.#config.set(parsed);
        this.configLoaded?.next(true);
        this.isLoading.set(false);
        this.#sendMessageToParent(HANDSHAKE_COMPLETE_MESSAGE);
      },
      {
        signal: this.parentIframeListner.signal,
      }
    );
  }

  /**
   * The configuration in a message of the console, or null when it is not one this interface can use.
   * Every request of the interface is sent to the machine server it names, so that has to be a known one.
   */
  #parseConfig(data: string): Relayconfig | null {
    let parsed: { [key: string]: unknown } | null;
    try {
      parsed = JSON.parse(data) as { [key: string]: unknown } | null;
    } catch {
      return null;
    }

    if (!parsed?.['accessToken'] || !parsed?.['clientId'] || !parsed?.['machineServerUrl']) return null;
    if (typeof parsed['clientId'] !== 'string') return null;
    if (typeof parsed['accessToken'] !== 'string') return null;
    if (typeof parsed['machineServerUrl'] !== 'string') return null;
    if (!isAllowedMachineServerUrl(parsed['machineServerUrl'], this.#machineServerOrigins)) return null;
    if (parsed['locale'] != null && typeof parsed['locale'] !== 'string') return null;

    // Optional, so a console that does not know about end-to-end encryption still works with older agents
    if (parsed['agentPublicKey'] != null && typeof parsed['agentPublicKey'] !== 'string') return null;
    if (parsed['agentProtocolVersion'] != null && typeof parsed['agentProtocolVersion'] !== 'number') return null;

    return parsed as Relayconfig;
  }

  /**
   * Where the browser says which page shows this interface, that page is the only one spoken to, and
   * only when it is a console. Other browsers do not say, so every console origin is addressed; the
   * browser delivers a message only to a page of the origin it is addressed to.
   */
  #findParentOrigins(): string[] {
    const ancestorOrigins = window.location.ancestorOrigins;
    if (!ancestorOrigins || ancestorOrigins.length === 0) return this.#consoleOrigins;

    return this.#consoleOrigins.filter((origin) => origin === ancestorOrigins[0]);
  }

  #sendMessageToParent(message: string) {
    for (const origin of this.parentOrigins) window.parent.postMessage(message, origin);
  }

  #killListener() {
    if (this.parentIframeListner) {
      this.parentIframeListner.abort();
      this.parentIframeListner = null;
    }
  }

  setConfig(config: Relayconfig) {
    this.#config.set(config);
  }

  clearConfig() {
    this.#config.set(null);
  }
}
