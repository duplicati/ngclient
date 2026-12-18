import { describe, expect, it } from 'vitest';
import { DestinationEditSession } from './destination-edit-session';
import {
  fromTargetPath,
  getConfigurationByUrl,
  toTargetPath,
  type ValueOfDestinationFormGroup,
} from './destination.config-utilities';
import { canRemoveListUrl, raid0DestinationsError, raid0TargetUrlError } from './destination.raid0';

const first = 'file:///mnt/one';
const second = 'ssh://example.com/backups?auth-username=jane&auth-password=A%2BB%26';
const third = 's3://bucket/folder?aws-access-key-id=key';

describe('RAID 0 destination', () => {
  it('numbers the destinations from one without gaps, leaving out empty ones', () => {
    const fields: ValueOfDestinationFormGroup = {
      destinationType: 'raid0',
      custom: { destinations: [first, '', ` ${second} `, third] },
      advanced: { 'number-of-retries': '3' },
      dynamic: {},
    };

    expect(toTargetPath(fields)).toBe(
      'raid0://?number-of-retries=3' +
        `&raid0-destination-1=${encodeURIComponent(first)}` +
        `&raid0-destination-2=${encodeURIComponent(second)}` +
        `&raid0-destination-3=${encodeURIComponent(third)}`
    );
  });

  it('reads three destinations back in number order, without them in the advanced options', () => {
    const url =
      `raid0://?raid0-destination-2=${encodeURIComponent(second)}` +
      `&raid0-destination-1=${encodeURIComponent(first)}` +
      `&number-of-retries=3&raid0-destination-3=${encodeURIComponent(third)}`;

    expect(getConfigurationByUrl(url).key).toBe('raid0');
    const fields = fromTargetPath(url)!;
    expect(fields.custom).toEqual({ destinations: [first, second, third] });
    expect(fields.advanced).toEqual({ 'number-of-retries': '3' });
    expect(fromTargetPath(toTargetPath(fields))!.custom).toEqual({ destinations: [first, second, third] });
  });

  it('gives two fields to fill in for a new RAID 0 destination', () => {
    const session = new DestinationEditSession();
    expect(session.load('raid0://')).toEqual({ custom: {}, dynamic: {}, advanced: {} });
    expect(fromTargetPath(`raid0://?raid0-destination-1=${encodeURIComponent(first)}`)!.custom).toEqual({
      destinations: [first, ''],
    });
  });

  it('renumbers the destinations in the saved URL when one is removed', () => {
    const url =
      `raid0://?raid0-destination-1=${encodeURIComponent(first)}` +
      `&raid0-destination-2=${encodeURIComponent(second)}` +
      `&raid0-destination-3=${encodeURIComponent(third)}`;
    const session = new DestinationEditSession();
    const form = session.load(url);
    form.custom['destinations'] = [first, third];

    const saved = session.commit(form)!;
    const params = new URLSearchParams(saved.split('?')[1]);
    expect([...params.keys()].sort()).toEqual(['raid0-destination-1', 'raid0-destination-2']);
    expect(params.get('raid0-destination-1')).toBe(first);
    expect(params.get('raid0-destination-2')).toBe(third);
  });

  it.each([
    [[], 'RAID 0 needs at least two destinations.'],
    [[first], 'RAID 0 needs at least two destinations.'],
    [[first, '  '], 'RAID 0 needs at least two destinations.'],
    [[first, 'not a url'], 'Destination 2 is not a URL.'],
    [
      [first, 'raid0://?raid0-destination-1=file%3A%2F%2F%2Fa'],
      'Destination 2 is itself a RAID destination, which is not supported.',
    ],
  ])('cannot save %j', (destinations, message) => {
    expect(raid0DestinationsError(destinations)).toBe(message);
  });

  it('can save two or more URLs', () => {
    expect(raid0DestinationsError([first, second])).toBeNull();
    expect(raid0DestinationsError([first, '', second, third])).toBeNull();
  });

  it('checks the saved target URL of a RAID 0 destination only', () => {
    expect(raid0TargetUrlError(`raid0://?raid0-destination-1=${encodeURIComponent(first)}`)).toBe(
      'RAID 0 needs at least two destinations.'
    );
    expect(raid0TargetUrlError('raid0://')).toBe('RAID 0 needs at least two destinations.');
    expect(
      raid0TargetUrlError(
        `raid0://?raid0-destination-1=${encodeURIComponent(first)}&raid0-destination-2=${encodeURIComponent(second)}`
      )
    ).toBeNull();
    expect(raid0TargetUrlError(first)).toBeNull();
    expect(raid0TargetUrlError('')).toBeNull();
  });

  describe('with the destinations the server masked', () => {
    const masked = '***************';

    it('can save the masked destinations as they are', () => {
      expect(raid0DestinationsError([masked, masked], masked)).toBeNull();
      expect(raid0DestinationsError([masked, masked, third], masked)).toBeNull();
      expect(
        raid0TargetUrlError(`raid0://?raid0-destination-1=${masked}&raid0-destination-2=${masked}`, masked)
      ).toBeNull();
    });

    it('still checks the destinations the user typed', () => {
      expect(raid0DestinationsError([masked, 'not a url'], masked)).toBe('Destination 2 is not a URL.');
      expect(raid0DestinationsError([masked], masked)).toBe('RAID 0 needs at least two destinations.');
    });

    it('treats the placeholder as a URL only when the server says it is one', () => {
      expect(raid0DestinationsError([masked, masked])).toBe('Destination 1 is not a URL.');
    });

    it('cannot save an empty destination before a masked one, as the masked one would get another number', () => {
      expect(raid0DestinationsError([masked, '', masked], masked)).toBe(
        'Destination 2 is empty. A saved destination after it would move to another number, so fill it in.'
      );
      expect(raid0DestinationsError([masked, masked, ''], masked)).toBeNull();
    });

    it('can remove a destination only when no masked destination comes after it', () => {
      expect(canRemoveListUrl([masked, masked, third], 2, 2, masked)).toBe(true);
      expect(canRemoveListUrl([first, masked, third], 0, 2, masked)).toBe(false);
      expect(canRemoveListUrl([first, masked, third], 0, 2, null)).toBe(true);
      expect(canRemoveListUrl([first, second], 1, 2, masked)).toBe(false);
    });
  });
});
