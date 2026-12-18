import { TestBed } from '@angular/core/testing';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ENVIRONMENT_TOKEN } from '../../../environments/environment-token';
import { RelayconfigState } from './relayconfig.state';

const CONSOLE_ORIGIN = 'https://console.example.com';
const OTHER_CONSOLE_ORIGIN = 'https://other-console.example.com';
const ATTACKER_ORIGIN = 'https://attacker.example.net';
const MACHINE_SERVER_URL = 'wss://gateway.example.com/portal';

const validConfig = {
  clientId: 'client-1',
  accessToken: 'token-1',
  machineServerUrl: MACHINE_SERVER_URL,
  locale: 'en-US',
};

describe('RelayconfigState', () => {
  let parent: { postMessage: ReturnType<typeof vi.fn> };

  /** Shows the interface in a frame of a page that the browser does not name */
  const setup = () => {
    parent = { postMessage: vi.fn() };
    vi.spyOn(window, 'top', 'get').mockReturnValue(parent as unknown as Window);
    vi.spyOn(window, 'parent', 'get').mockReturnValue(parent as unknown as Window);

    TestBed.configureTestingModule({
      providers: [
        {
          provide: ENVIRONMENT_TOKEN,
          useValue: {
            machineServerUrl: '${WS_URL}',
            consoleOrigins: [CONSOLE_ORIGIN, OTHER_CONSOLE_ORIGIN],
            consoleOriginsOverride: '${CONSOLE_ORIGINS}',
            machineServerOrigins: ['wss://gateway.example.com'],
          },
        },
      ],
    });

    const state = TestBed.inject(RelayconfigState);
    state.fetchConfig();

    return state;
  };

  const send = (data: unknown, origin: string, source: unknown) => {
    const event = new MessageEvent('message', { data, origin });
    Object.defineProperty(event, 'source', { value: source });
    window.dispatchEvent(event);
  };

  const access = (config: unknown) => `access:${JSON.stringify(config)}`;

  beforeEach(() => {
    localStorage.clear();
    localStorage.setItem('v1:duplicati:locale', 'en-US');
  });

  afterEach(() => {
    TestBed.inject(RelayconfigState).parentIframeListner?.abort();
    TestBed.resetTestingModule();
    vi.restoreAllMocks();
    localStorage.clear();
  });

  it('announces itself to the console origins only', () => {
    setup();

    expect(parent.postMessage.mock.calls).toEqual([
      ['connected', CONSOLE_ORIGIN],
      ['connected', OTHER_CONSOLE_ORIGIN],
    ]);
  });

  it('takes the configuration of a console and then speaks to that console only', () => {
    const state = setup();
    parent.postMessage.mockClear();

    send(access(validConfig), OTHER_CONSOLE_ORIGIN, parent);

    expect(state.config()).toEqual(validConfig);
    expect(state.isLoading()).toBe(false);
    expect(parent.postMessage.mock.calls).toEqual([['handshake-complete', OTHER_CONSOLE_ORIGIN]]);
  });

  it('ignores a configuration of a page that is not a console', () => {
    const state = setup();
    parent.postMessage.mockClear();

    send(access(validConfig), ATTACKER_ORIGIN, parent);

    expect(state.config()).toBeNull();
    expect(state.isLoading()).toBe(true);
    expect(state.relayIsEnabled()).toBe(true);
    expect(parent.postMessage).not.toHaveBeenCalled();
  });

  it('ignores a configuration that does not come from the page showing the interface', () => {
    const state = setup();
    parent.postMessage.mockClear();

    send(access(validConfig), CONSOLE_ORIGIN, { postMessage: vi.fn() });

    expect(state.config()).toBeNull();
    expect(parent.postMessage).not.toHaveBeenCalled();
  });

  it.each([{ kind: 'an object' }, 42, null])('ignores a message that is not text: %s', (data) => {
    const state = setup();

    expect(() => send(data, CONSOLE_ORIGIN, parent)).not.toThrow();
    expect(state.config()).toBeNull();
  });

  it.each([
    'wss://attacker.example.net/portal',
    'https://gateway.example.com/portal',
    'ws://gateway.example.com/portal',
  ])('refuses a configuration that names the machine server %s', (machineServerUrl) => {
    const state = setup();
    parent.postMessage.mockClear();

    send(access({ ...validConfig, machineServerUrl }), CONSOLE_ORIGIN, parent);

    expect(state.config()).toBeNull();
    expect(parent.postMessage.mock.calls).toEqual([['error:invalid-config', CONSOLE_ORIGIN]]);
  });

  it('refuses a configuration that is not JSON', () => {
    const state = setup();
    parent.postMessage.mockClear();

    send('access:{not json', CONSOLE_ORIGIN, parent);

    expect(state.config()).toBeNull();
    expect(parent.postMessage.mock.calls).toEqual([['error:invalid-config', CONSOLE_ORIGIN]]);
  });

  it('says nothing to a page the browser names when it is not a console', () => {
    Object.defineProperty(window.location, 'ancestorOrigins', { value: [ATTACKER_ORIGIN], configurable: true });
    try {
      setup();

      expect(parent.postMessage).not.toHaveBeenCalled();
    } finally {
      delete (window.location as { ancestorOrigins?: unknown }).ancestorOrigins;
    }
  });

  it('speaks only to the console the browser names', () => {
    Object.defineProperty(window.location, 'ancestorOrigins', { value: [OTHER_CONSOLE_ORIGIN], configurable: true });
    try {
      setup();

      expect(parent.postMessage.mock.calls).toEqual([['connected', OTHER_CONSOLE_ORIGIN]]);
    } finally {
      delete (window.location as { ancestorOrigins?: unknown }).ancestorOrigins;
    }
  });
});
