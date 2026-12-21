import { describe, expect, it } from 'vitest';
import {
  CONSOLE_CONTROL_LEVELS,
  toConsoleControlLevel,
  toConsoleControlLevelSettings,
} from './console-control-settings';

describe('console control settings', () => {
  it('is full control when nothing is set', () => {
    expect(toConsoleControlLevel(undefined)).toBe('Full');
    expect(toConsoleControlLevel({})).toBe('Full');
    expect(toConsoleControlLevel({ 'disable-console-control': 'False' })).toBe('Full');
    expect(toConsoleControlLevel({ 'disable-console-control': null, 'console-control-level': null })).toBe('Full');
  });

  it('reads the legacy setting of a server without levels as no backups', () => {
    expect(toConsoleControlLevel({ 'disable-console-control': 'True' })).toBe('NoBackups');
    expect(toConsoleControlLevel({ 'disable-console-control': 'true', 'console-control-level': '' })).toBe('NoBackups');
  });

  it('reads each level with the legacy setting that goes with it', () => {
    for (const level of CONSOLE_CONTROL_LEVELS) {
      expect(toConsoleControlLevel(toConsoleControlLevelSettings(level))).toBe(level);
    }
    expect(toConsoleControlLevel({ 'disable-console-control': 'True', 'console-control-level': 'reportingonly' })).toBe(
      'ReportingOnly'
    );
  });

  it('lets the legacy setting decide when the two disagree', () => {
    expect(toConsoleControlLevel({ 'disable-console-control': 'True', 'console-control-level': 'Full' })).toBe(
      'NoBackups'
    );
    expect(
      toConsoleControlLevel({ 'disable-console-control': 'False', 'console-control-level': 'ReportingOnly' })
    ).toBe('Full');
  });

  it('falls back to the legacy setting for an unknown level', () => {
    expect(toConsoleControlLevel({ 'disable-console-control': 'True', 'console-control-level': 'Other' })).toBe(
      'NoBackups'
    );
    expect(toConsoleControlLevel({ 'disable-console-control': 'False', 'console-control-level': 2 })).toBe('Full');
  });

  it('sends the legacy setting with the level', () => {
    expect(toConsoleControlLevelSettings('Full')).toEqual({
      'console-control-level': 'Full',
      'disable-console-control': 'False',
    });
    expect(toConsoleControlLevelSettings('NoProxy')).toEqual({
      'console-control-level': 'NoProxy',
      'disable-console-control': 'True',
    });
  });
});
