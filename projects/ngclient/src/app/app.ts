import { Component, DestroyRef, inject, signal } from '@angular/core';
import { Title } from '@angular/platform-browser';
import { RouterOutlet } from '@angular/router';
import { ShipButton } from '@ship-ui/core/ship-button';
import { getBrandingName } from './core/functions/app-name';
import { LOCALSTORAGE } from './core/services/localstorage.token';
import { RelayconfigState } from './core/states/relayconfig.state';
import { configureProxySupport } from './core/utils/proxy-config.util';

const ACTIVE_TAB_MARK = '\u2063';

@Component({
  selector: 'app-root',
  imports: [RouterOutlet, ShipButton],
  template: `
    <div class="app-content" [inert]="openElsewhere()">
      <router-outlet />
    </div>
    @if (openElsewhere()) {
      <div class="other-tab-overlay">
        <section aria-labelledby="other-tab-heading">
          <h1 id="other-tab-heading" i18n>Open in another tab</h1>
          <p i18n>This page was opened again in another tab or window, which is now the one in use.</p>
          <button shButton class="primary raised" type="button" (click)="useHere()" i18n>Use here</button>
        </section>
      </div>
    }
  `,
  styles: `
    .app-content {
      display: contents;
    }

    .other-tab-overlay {
      position: fixed;
      inset: 0;
      z-index: 10000;
      display: grid;
      place-items: center;
      overflow: auto;
      padding: 1rem;
      background: rgb(0 0 0 / 50%);
    }

    section {
      max-width: 32rem;
      padding: 1.5rem;
      border-radius: var(--shape-2);
      background: var(--base-1);
    }

    h1 {
      margin-block-start: 0;
    }
  `,
})
export class App {
  #ls = inject(LOCALSTORAGE);
  #relayConfigState = inject(RelayconfigState);
  #title = inject(Title);
  #destroyRef = inject(DestroyRef);
  #tabId = crypto.getRandomValues(new Uint32Array(4)).join('-');
  #channel?: BroadcastChannel;
  #baseTitle = '';
  protected readonly openElsewhere = signal(false);

  ngOnInit() {
    configureProxySupport();

    // A build with its own name shows it as the page title; other builds keep the title of index.html
    this.#baseTitle = (getBrandingName() || this.#title.getTitle()).replace(/\u2063+$/, '');
    if (typeof BroadcastChannel === 'function') {
      const channel = new BroadcastChannel('duplicati-ui');
      this.#channel = channel;
      channel.onmessage = ({ data }) => {
        if (data?.type !== 'opened' || typeof data.id !== 'string' || data.id === this.#tabId) return;
        this.openElsewhere.set(true);
        this.#title.setTitle(this.#baseTitle);
      };
      this.#destroyRef.onDestroy(() => channel.close());
    }
    this.useHere();

    this.#relayConfigState.fetchConfig();
    this.#ls.clearAllNotCurrentVersion();
  }

  protected useHere() {
    this.openElsewhere.set(false);
    this.#title.setTitle(this.#baseTitle + ACTIVE_TAB_MARK);
    this.#channel?.postMessage({ type: 'opened', id: this.#tabId });
  }
}
