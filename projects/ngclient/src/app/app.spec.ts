import { TestBed } from '@angular/core/testing';
import { App } from './app';
import { LOCALSTORAGE } from './core/services/localstorage.token';
import { RelayconfigState } from './core/states/relayconfig.state';
import { describe, it, expect, beforeEach, vi, afterEach } from 'vitest';

describe('App', () => {
  let mockLocalStorage: any;
  let mockRelayConfigState: any;
  let querySelectorSpy: any;

  beforeEach(() => {
    mockLocalStorage = {
      clearAllNotCurrentVersion: vi.fn(),
    };

    mockRelayConfigState = {
      fetchConfig: vi.fn(),
    };

    querySelectorSpy = vi.spyOn(document, 'querySelector');

    TestBed.configureTestingModule({
      imports: [App],
      providers: [
        { provide: LOCALSTORAGE, useValue: mockLocalStorage },
        { provide: RelayconfigState, useValue: mockRelayConfigState },
      ],
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('should create the app component', () => {
    const fixture = TestBed.createComponent(App);
    const app = fixture.componentInstance;
    expect(app).toBeTruthy();
  });

  it('should call configureProxySupport, fetchConfig, and clearAllNotCurrentVersion on ngOnInit', () => {
    const fixture = TestBed.createComponent(App);
    const app = fixture.componentInstance;

    fixture.detectChanges(); // Trigger ngOnInit

    // configureProxySupport queries the meta tag to load config
    expect(querySelectorSpy).toHaveBeenCalledWith('meta[name="duplicati-proxy-config"]');
    expect(mockRelayConfigState.fetchConfig).toHaveBeenCalled();
    expect(mockLocalStorage.clearAllNotCurrentVersion).toHaveBeenCalled();
  });
});

describe('App page title', () => {
  const originalTitle = document.title;
  const mark = '\u2063';
  const postMessage = vi.fn<(message: { type: string; id: string }) => void>();
  const close = vi.fn();
  const openedChannel = vi.fn();
  let receive: (data: unknown) => void;

  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubGlobal(
      'BroadcastChannel',
      class {
        onmessage?: (event: { data: unknown }) => void;
        postMessage = postMessage;
        close = close;

        constructor(name: string) {
          openedChannel(name);
          receive = (data) => this.onmessage?.({ data });
        }
      }
    );
  });

  function create() {
    TestBed.configureTestingModule({
      imports: [App],
      providers: [
        { provide: LOCALSTORAGE, useValue: { clearAllNotCurrentVersion: vi.fn() } },
        { provide: RelayconfigState, useValue: { fetchConfig: vi.fn() } },
      ],
    });
    const fixture = TestBed.createComponent(App);
    fixture.detectChanges();
    return fixture;
  }

  afterEach(() => {
    delete (window as { BRANDING_NAME?: unknown }).BRANDING_NAME;
    document.title = originalTitle;
    TestBed.resetTestingModule();
    vi.unstubAllGlobals();
  });

  it('shows the branding name of the build', () => {
    (window as { BRANDING_NAME?: unknown }).BRANDING_NAME = 'Acme Backup';
    create();
    expect(document.title).toBe('Acme Backup' + mark);
  });

  it('keeps the title of the page without a branding name', () => {
    document.title = 'Duplicati ngclient';
    create();
    expect(document.title).toBe('Duplicati ngclient' + mark);
  });

  it('yields to another tab and can reclaim this tab without destroying the routed view', () => {
    document.title = 'Duplicati';
    const fixture = create();
    const host: HTMLElement = fixture.nativeElement;
    const outlet = host.querySelector('router-outlet');
    const announcement = postMessage.mock.calls[0][0];
    expect(openedChannel).toHaveBeenCalledWith('duplicati-ui');
    expect(announcement).toEqual({ type: 'opened', id: expect.any(String) });

    receive(announcement);
    receive({ type: 'opened' });
    fixture.detectChanges();
    expect(host.querySelector('.other-tab-overlay')).toBeNull();
    expect(document.title).toBe('Duplicati' + mark);

    receive({ type: 'opened', id: 'another-tab' });
    fixture.detectChanges();
    expect(document.title).toBe('Duplicati');
    expect(host.querySelector('h1')?.textContent).toBe('Open in another tab');
    expect(host.querySelector('router-outlet')).toBe(outlet);
    host.querySelector<HTMLButtonElement>('.other-tab-overlay button')!.click();
    fixture.detectChanges();
    expect(document.title).toBe('Duplicati' + mark);
    expect(host.querySelector('.other-tab-overlay')).toBeNull();
    expect(postMessage.mock.calls).toEqual([[announcement], [announcement]]);

    fixture.destroy();
    expect(close).toHaveBeenCalledOnce();
  });

  it('keeps the title marker when BroadcastChannel is unavailable', () => {
    vi.stubGlobal('BroadcastChannel', undefined);
    document.title = 'Duplicati';
    create();
    expect(document.title).toBe('Duplicati' + mark);
  });
});
