/**
 * RAID 0 spreads the remote files over two or more destinations. The URL is only raid0://,
 * and each destination is a full URL in its own numbered option, numbered from one without gaps.
 */
export const RAID0_DESTINATION_PREFIX = 'raid0-destination-';
export const RAID0_MIN_DESTINATIONS = 2;
export const RAID0_MAX_DESTINATIONS = 10;

/** The numbered options that hold the destinations, so they are not shown again as advanced options */
export const RAID0_DESTINATION_OPTIONS = Array.from(
  { length: RAID0_MAX_DESTINATIONS },
  (_, index) => `${RAID0_DESTINATION_PREFIX}${index + 1}`
);

export function isRaid0DestinationOption(name: string) {
  return name.startsWith(RAID0_DESTINATION_PREFIX);
}

/** The destinations to save: the filled in ones, in order */
export function raid0DestinationsToSave(destinations: readonly (string | null | undefined)[] | null | undefined) {
  return (destinations ?? []).map((url) => (url ?? '').trim()).filter((url) => url !== '');
}

/** The numbered options for the destinations, numbered from one without gaps */
export function toRaid0DestinationOptions(destinations: readonly (string | null | undefined)[] | null | undefined) {
  return raid0DestinationsToSave(destinations).map((url, index): [string, string] => [
    `${RAID0_DESTINATION_PREFIX}${index + 1}`,
    url,
  ]);
}

/** The destinations read from the numbered options, in number order, with at least two fields to fill in */
export function fromRaid0DestinationOptions(params: URLSearchParams) {
  const destinations: string[] = [];
  for (let number = 1; number <= RAID0_MAX_DESTINATIONS; number++) {
    const url = params.get(`${RAID0_DESTINATION_PREFIX}${number}`);
    if (url) destinations.push(url);
  }
  while (destinations.length < RAID0_MIN_DESTINATIONS) destinations.push('');
  return destinations;
}

/**
 * Why the destinations cannot be saved, or null when they can.
 *
 * The server masks the saved destinations with its password placeholder and, on save, puts back the
 * value saved under the same option name. A masked destination therefore stays valid only at its
 * number: an empty destination before it would move it to another number when the list is saved.
 */
export function raid0DestinationsError(
  destinations: readonly (string | null | undefined)[] | null | undefined,
  passwordPlaceholder: string | null = null
) {
  const isMasked = (url: string) => !!passwordPlaceholder && url === passwordPlaceholder;
  const entries = (destinations ?? []).map((url) => (url ?? '').trim());
  const lastMasked = entries.findLastIndex(isMasked);
  const firstEmpty = entries.indexOf('');
  if (firstEmpty !== -1 && firstEmpty < lastMasked) {
    const number = firstEmpty + 1;
    return $localize`Destination ${number}:number: is empty. A saved destination after it would move to another number, so fill it in.`;
  }

  const urls = raid0DestinationsToSave(entries);
  if (urls.length < RAID0_MIN_DESTINATIONS) return $localize`RAID 0 needs at least two destinations.`;
  if (urls.length > RAID0_MAX_DESTINATIONS)
    return $localize`RAID 0 can use at most ${RAID0_MAX_DESTINATIONS}:max: destinations.`;

  for (let index = 0; index < urls.length; index++) {
    const number = index + 1;
    if (isMasked(urls[index])) continue;
    if (!/^[a-z0-9+.-]+:\/\//i.test(urls[index])) return $localize`Destination ${number}:number: is not a URL.`;
    if (/^raid0:\/\//i.test(urls[index]))
      return $localize`Destination ${number}:number: is itself a RAID destination, which is not supported.`;
  }

  return null;
}

/** Why a raid0:// target URL cannot be saved, or null when it can or is not a RAID 0 URL */
export function raid0TargetUrlError(targetUrl: string | null | undefined, passwordPlaceholder: string | null = null) {
  if (!targetUrl || !/^raid0:\/\//i.test(targetUrl)) return null;
  const query = targetUrl.split('#')[0].split('?')[1] ?? '';
  return raid0DestinationsError(fromRaid0DestinationOptions(new URLSearchParams(query)), passwordPlaceholder);
}

/**
 * True if the destination at the index can be removed: the list keeps its fewest destinations, and no
 * masked destination comes after it, as removing it would move that one to another number.
 */
export function canRemoveListUrl(
  urls: readonly string[],
  index: number,
  minItems: number,
  passwordPlaceholder: string | null
) {
  if (urls.length <= minItems) return false;
  return !passwordPlaceholder || !urls.slice(index + 1).some((url) => url.trim() === passwordPlaceholder);
}
