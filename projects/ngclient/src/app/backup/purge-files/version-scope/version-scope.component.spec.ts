import { DecimalPipe } from '@angular/common';
import { TestBed } from '@angular/core/testing';
import { ActivatedRoute, Router } from '@angular/router';
import { ShipDialogService } from '@ship-ui/core/ship-dialog';
import { Subject } from 'rxjs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DuplicatiServer, SystemInfoDto } from '../../../core/openapi';
import { SysinfoState } from '../../../core/states/sysinfo.state';
import { PurgeFilesState, PurgeVersionScope } from '../purge-files.state';
import PurgeVersionScopeComponent from './version-scope.component';

describe('PurgeVersionScopeComponent removal confirmation', () => {
  afterEach(() => TestBed.resetTestingModule());
  function setup(extensions = ['v2:backup:purge-files:suppress-compact']) {
    const response = new Subject<unknown>();
    const purge = vi.fn(() => response);
    const open = vi.fn();
    const navigate = vi.fn();
    TestBed.configureTestingModule({
      imports: [PurgeVersionScopeComponent],
      providers: [
        DecimalPipe,
        PurgeFilesState,
        { provide: DuplicatiServer, useValue: { postApiV2BackupPurgeFiles: purge } },
        { provide: ShipDialogService, useValue: { open } },
        { provide: Router, useValue: { navigate } },
        { provide: ActivatedRoute, useValue: {} },
      ],
    });
    const fixture = TestBed.createComponent(PurgeVersionScopeComponent);
    const state = TestBed.inject(PurgeFilesState);
    TestBed.inject(SysinfoState).systemInfo.set({ APIExtensions: extensions } as SystemInfoDto);
    state.backupId.set('42');
    state.selectedVersion.set('7');
    state.selectedPaths.set('/data/file.txt\0/data/folder/\0C:\\data\\folder\\');
    fixture.detectChanges();
    return { component: fixture.componentInstance, state, response, purge, open, navigate, fixture };
  }
  it.each(['paths', 'versions'])('does not prompt or delete without selected %s', (missing) => {
    const { component, state, open, purge } = setup();
    if (missing === 'paths') state.selectedPaths.set('');
    else state.versionScope.set('specific');
    component.purgeFiles();
    expect(open).not.toHaveBeenCalled();
    expect(purge).not.toHaveBeenCalled();
  });
  it('does not delete or navigate when confirmation is cancelled', () => {
    const { component, open, purge, navigate } = setup();
    component.purgeFiles();
    expect(purge).not.toHaveBeenCalled();
    open.mock.calls[0][1].closed(false);
    expect(purge).not.toHaveBeenCalled();
    expect(navigate).not.toHaveBeenCalled();
    expect(component.isPurging()).toBe(false);
  });
  it.each([
    ['all', null],
    ['current', [7]],
    ['specific', [2, 9]],
  ] as [PurgeVersionScope, number[] | null][])(
    'sends only the confirmed %s scope and expands folder filters',
    (scope, versions) => {
      const { component, state, open, purge, response, navigate, fixture } = setup();
      const radio = fixture.nativeElement.querySelector(`input[type=radio][value="${scope}"]`) as HTMLInputElement;
      radio.click();
      state.specificVersions.set([2, 9]);
      component.purgeFiles();
      expect(purge).not.toHaveBeenCalled();
      open.mock.calls[0][1].closed(true);
      expect(purge).toHaveBeenCalledExactlyOnceWith({
        body: {
          BackupId: '42',
          Filters: ['/data/file.txt', '/data/folder/*', 'C:\\data\\folder\\*'],
          Versions: versions,
          SuppressCompact: false,
        },
      });
      expect(component.isPurging()).toBe(true);
      expect(navigate).not.toHaveBeenCalled();
      response.next({});
      response.complete();
      expect(navigate).toHaveBeenCalledExactlyOnceWith(['/']);
      expect(component.isPurging()).toBe(false);
    }
  );
  it.each([true, false])('submits the compact choice captured for confirmation (%s)', (compact) => {
    const { component, state, open, purge, fixture } = setup();
    const checkbox = fixture.nativeElement.querySelector('input[type=checkbox]') as HTMLInputElement;
    checkbox.checked = compact;
    checkbox.dispatchEvent(new Event('input'));
    component.purgeFiles();
    state.performCompact.set(!compact);
    open.mock.calls[0][1].closed(true);
    expect(purge).toHaveBeenCalledExactlyOnceWith({
      body: expect.objectContaining({ SuppressCompact: !compact }),
    });
  });
  it('leaves the compact choice out when the server does not support suppressing it', () => {
    const { component, state, open, purge } = setup(['v2:backup:purge-files']);
    state.performCompact.set(false);
    component.purgeFiles();
    open.mock.calls[0][1].closed(true);
    expect(purge).toHaveBeenCalledExactlyOnceWith({
      body: { BackupId: '42', Filters: expect.any(Array), Versions: null },
    });
  });
  it('sends what is left out under a selected folder as filters inside the paths', () => {
    const { component, state, open, purge } = setup(['v2:backup:purge-files', 'v1:backup:selection-filters']);
    state.selectedPaths.set('C:\\a\\\0-C:\\a\\b\\\0-C:\\a\\c.txt');
    component.purgeFiles();
    open.mock.calls[0][1].closed(true);
    expect(purge).toHaveBeenCalledExactlyOnceWith({
      body: {
        BackupId: '42',
        Paths: ['C:\\a\\*'],
        Filters: ['-C:\\a\\b\\*', '-C:\\a\\c.txt'],
        Versions: null,
      },
    });
  });
  it('counts the selected entries without what is left out', () => {
    const { component, state, open, fixture } = setup();
    state.selectedPaths.set('C:\\a\\\0-C:\\a\\b\\\0-C:\\a\\c.txt\0C:\\d.txt');
    fixture.detectChanges();
    const button = fixture.nativeElement.querySelector('button.error') as HTMLButtonElement;
    expect(button.textContent?.replace(/\s+/g, ' ').trim()).toBe('Remove 2 files');
    component.purgeFiles();
    expect(open.mock.calls[0][1].data.message).toContain('remove 2 file(s)');
  });
  it('sends the selected paths as Filters when nothing is left out, or the server has no selection filters', () => {
    const { component, state, open, purge } = setup(['v2:backup:purge-files']);
    state.selectedPaths.set('C:\\a\\\0-C:\\a\\b\\');
    component.purgeFiles();
    open.mock.calls[0][1].closed(true);
    expect(purge).toHaveBeenLastCalledWith({
      body: { BackupId: '42', Filters: ['C:\\a\\*', '-C:\\a\\b\\*'], Versions: null },
    });
  });
  it('shows a deletion error, stops pending state and permits a retry', () => {
    const { component, open, purge, response, navigate } = setup();
    component.purgeFiles();
    open.mock.calls[0][1].closed(true);
    response.error(new Error('permission denied'));
    expect(component.isPurging()).toBe(false);
    expect(navigate).not.toHaveBeenCalled();
    expect(open.mock.calls[1][1].data.message).toBe('permission denied');
    const retry = new Subject<unknown>();
    purge.mockReturnValue(retry);
    component.purgeFiles();
    open.mock.calls[2][1].closed(true);
    retry.next({});
    retry.complete();
    expect(purge).toHaveBeenCalledTimes(2);
    expect(navigate).toHaveBeenCalledExactlyOnceWith(['/']);
  });
  it('adds and removes individual versions without clearing the other selections', () => {
    const { component, state, fixture } = setup();
    state.versionScope.set('specific');
    state.versions.set(
      [2, 7, 9].map((Version) => ({
        Version,
        Time: '2026-10-01T12:00:00Z',
        IsFullBackup: true,
        FileCount: 1,
        FileSizes: 1,
      }))
    );
    state.specificVersions.set([2, 9]);
    fixture.detectChanges();

    const select = (version: number) =>
      fixture.nativeElement.querySelector(`input[aria-label="${version}"]`) as HTMLInputElement;
    select(7).click();
    fixture.detectChanges();
    select(2).click();
    expect(state.specificVersions()).toEqual([9, 7]);
    expect(component.isVersionSelected(7)).toBe(true);
    expect(component.isVersionSelected(2)).toBe(false);
  });
});
