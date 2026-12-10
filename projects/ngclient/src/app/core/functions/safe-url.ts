/**
 * Parses a URL and returns it only if it uses http: or https:.
 *
 * Use this before handing a URL that originates from settings, imported
 * configurations or a server response to a navigation sink such as
 * `window.open()`. Those sinks are not covered by Angular's sanitizer and
 * will execute `javascript:` URLs in the origin of the application.
 */
export function parseHttpUrl(value: string | null | undefined, base?: string): URL | null {
  if (typeof value !== 'string' || value.trim().length === 0) return null;

  let url: URL;
  try {
    url = new URL(value.trim(), base);
  } catch {
    return null;
  }

  return url.protocol === 'http:' || url.protocol === 'https:' ? url : null;
}

/**
 * Reduces an http(s) URL to scheme, host and port, which is what identifies a server.
 * The port is always written, so the result can be compared as text.
 */
export function httpServerKey(url: URL): string {
  const port = url.port !== '' ? url.port : url.protocol === 'https:' ? '443' : '80';
  return `${url.protocol}//${url.hostname.toLowerCase()}:${port}`;
}

/**
 * Checks an http(s) URL against a list of servers, each given as scheme, host and port.
 * No list means that any server is allowed.
 */
export function isAllowedServer(url: URL, allowedServers: readonly string[] | null | undefined): boolean {
  if (allowedServers == null) return true;
  return allowedServers.includes(httpServerKey(url));
}
