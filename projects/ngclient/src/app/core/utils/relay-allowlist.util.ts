/** The parts of the environment that say who may hand this interface a relay configuration */
export type RelayAllowlistEnvironment = {
  machineServerUrl: string;
  consoleOrigins: string[];
  consoleOriginsOverride: string;
  machineServerOrigins: string[];
};

const LIST_SEPARATOR = ',';
/** A value the build did not fill in is still its placeholder, such as ${WS_URL} */
const PLACEHOLDER_START = '${';
const WEBSOCKET_PROTOCOLS = ['wss:', 'ws:'];

/**
 * The entries of a comma separated value the build may have filled in.
 * Empty when the build left the placeholder or gave nothing.
 */
function injectedList(value: string): string[] {
  return value
    .split(LIST_SEPARATOR)
    .map((entry) => entry.trim())
    .filter((entry) => entry.length > 0 && !entry.startsWith(PLACEHOLDER_START));
}

/** The origin of a URL, or null when it is not a URL */
function originOf(url: string): string | null {
  try {
    const parsed = new URL(url);
    // Not every runtime reports an origin for WebSocket URLs, so it is put together here
    return `${parsed.protocol}//${parsed.host}`;
  } catch {
    return null;
  }
}

function toOrigins(urls: string[]): string[] {
  return urls.map(originOf).filter((origin): origin is string => origin !== null);
}

/**
 * The origins of the consoles that may show this interface in a frame and hand it a relay configuration.
 * The origins the build was given replace the ones in the environment file.
 */
export function allowedConsoleOrigins(environment: RelayAllowlistEnvironment): string[] {
  const injected = injectedList(environment.consoleOriginsOverride);

  return toOrigins(injected.length > 0 ? injected : environment.consoleOrigins);
}

/** The origins of the machine servers a relay configuration may name */
export function allowedMachineServerOrigins(environment: RelayAllowlistEnvironment): string[] {
  return toOrigins([...environment.machineServerOrigins, ...injectedList(environment.machineServerUrl)]);
}

/**
 * Whether commands may be sent to the machine server. Every request of the interface goes there,
 * so it has to be a WebSocket address on one of the allowed machine servers.
 */
export function isAllowedMachineServerUrl(machineServerUrl: string, allowedOrigins: string[]): boolean {
  let parsed: URL;
  try {
    parsed = new URL(machineServerUrl);
  } catch {
    return false;
  }

  if (!WEBSOCKET_PROTOCOLS.includes(parsed.protocol)) return false;

  return allowedOrigins.includes(`${parsed.protocol}//${parsed.host}`);
}
