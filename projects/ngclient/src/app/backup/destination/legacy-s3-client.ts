export const LEGACY_S3_CLIENT_OPTION = 's3-client';

const LIST_API_VERSION_OPTION = 's3-list-api-version';
const LEGACY_LIST_API_VERSION_OPTION = 'list-api-version';

export function removeLegacyS3Client(targetUrl: string): string {
  const match = /^(s3(?:s|-[^:/?#]+)?:\/\/[^?#]*)\?([^#]*)(#.*)?$/i.exec(targetUrl);
  if (!match) return targetUrl;

  const [, base, query, fragment = ''] = match;
  const kept: string[] = [];
  let client: string | undefined;
  let hasListApiVersion = false;

  // Work on individual tokens to preserve unrelated values, duplicates and encoding.
  for (const token of query.split('&')) {
    const [key, value] = new URLSearchParams(token).entries().next().value ?? ['', ''];
    const name = key.toLowerCase();
    if (name === LEGACY_S3_CLIENT_OPTION) {
      client = value;
      continue;
    }
    if (name === LIST_API_VERSION_OPTION || name === LEGACY_LIST_API_VERSION_OPTION) {
      hasListApiVersion = true;
    }
    kept.push(token);
  }
  if (client === undefined) return targetUrl;

  if (client.toLowerCase() === 'minio' && !hasListApiVersion) {
    kept.push(LIST_API_VERSION_OPTION + '=v2');
  }
  const updated = kept.join('&');
  return base + (updated ? '?' + updated : '') + fragment;
}
