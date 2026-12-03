/** A path names a folder when it ends with a separator, or is a bare %SHORTCUT% token. */
export const isFolderPath = (path: string): boolean =>
  (path.startsWith('%') && path.endsWith('%') && !path.includes('/') && !path.includes('\\')) ||
  path.endsWith('/') ||
  path.endsWith('\\');

/**
 * Appends a folder path to a destination URL, keeping the query and fragment.
 * Mirrors how the server places a browsed path on the URL: a URL without host
 * and path gets the path in the authority position ("s3://" + "sub" => "s3://sub").
 */
export function appendPathToUrl(url: string, path: string): string {
  const segments = path.split('/').filter((x) => x !== '');
  if (segments.length === 0) return url;

  const tailIndex = url.search(/[?#]/);
  const base = tailIndex === -1 ? url : url.slice(0, tailIndex);
  const tail = tailIndex === -1 ? '' : url.slice(tailIndex);
  const encoded = segments.map(encodeURIComponent).join('/');
  const [, scheme, location] = /^([^:/]+:\/\/)?(.*)$/.exec(base)!;

  // Without host and path the appended path takes the authority position
  return (scheme ?? '') + (location ? location.replace(/\/+$/, '') + '/' : '') + encoded + tail;
}
