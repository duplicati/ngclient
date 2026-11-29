import { Component, inject } from '@angular/core';
import { Title } from '@angular/platform-browser';
import { RouterOutlet } from '@angular/router';
import { getBrandingName } from './core/functions/app-name';
import { LOCALSTORAGE } from './core/services/localstorage.token';
import { RelayconfigState } from './core/states/relayconfig.state';
import { configureProxySupport } from './core/utils/proxy-config.util';

@Component({
  selector: 'app-root',
  imports: [RouterOutlet],
  template: `
    <router-outlet />
  `,
})
export class App {
  #ls = inject(LOCALSTORAGE);
  #relayConfigState = inject(RelayconfigState);
  #title = inject(Title);

  ngOnInit() {
    configureProxySupport();

    // A build with its own name shows it as the page title; other builds keep the title of index.html
    const brandingName = getBrandingName();
    if (brandingName) this.#title.setTitle(brandingName);

    this.#relayConfigState.fetchConfig();
    this.#ls.clearAllNotCurrentVersion();
  }
}
