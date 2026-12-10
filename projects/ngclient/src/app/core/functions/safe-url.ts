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
