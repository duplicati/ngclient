import { HttpClient } from '@angular/common/http';
import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { ActivatedRoute, Router } from '@angular/router';
import { ShipDialogService } from '@ship-ui/core/ship-dialog';
import { Subject } from 'rxjs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DuplicatiServer } from '../../core/openapi';
import { PasswordGeneratorService } from '../../core/services/password-generator.service';
import { BackupsState } from '../../core/states/backups.state';
import { SysinfoState } from '../../core/states/sysinfo.state';
import ExportComponent from './export.component';

describe('ExportComponent configuration export', () => {
  afterEach(() => {
    TestBed.resetTestingModule();
    vi.restoreAllMocks();
  });
  function setup(emitInitialValue = true, hasExportPost = true) {
    const token = new Subject<{ Token: string }>();
    const blob = new Subject<Blob>();
    const command = new Subject<{ Command: string }>();
    const issueToken = vi.fn(() => token);
    const get = vi.fn((_url: string, _options?: unknown) => blob);
    const post = vi.fn((_url: string, _body: unknown, _options?: unknown) => blob);
    const exportCommand = vi.fn(() => command);
    const open = vi.fn();
    const navigate = vi.fn();
    TestBed.configureTestingModule({
      imports: [ExportComponent],
      providers: [
        {
          provide: DuplicatiServer,
          useValue: { postApiV1AuthIssuetokenByOperation: issueToken, getApiV1BackupByIdExportCmdline: exportCommand },
        },
        { provide: HttpClient, useValue: { get, post } },
        {
          provide: SysinfoState,
          useValue: { hasExportGlobalSettings: signal(false), hasExportPost: signal(hasExportPost) },
        },
        { provide: PasswordGeneratorService, useValue: { calculatePasswordStrength: vi.fn(() => 4) } },
        { provide: ShipDialogService, useValue: { open } },
        { provide: ActivatedRoute, useValue: { snapshot: { params: { id: '42' } } } },
        { provide: Router, useValue: { navigate } },
        { provide: BackupsState, useValue: { backups: signal([{ Backup: { ID: '42', Name: 'Documents' } }]) } },
      ],
    }).overrideComponent(ExportComponent, { set: { template: '', imports: [] } });
    const fixture = TestBed.createComponent(ExportComponent);
    fixture.detectChanges();
    const component = fixture.componentInstance;
    if (emitInitialValue)
      component.exportForm().value.update((value) => ({ ...value, exportPasswords: true, encryption: false }));
    const download = vi.spyOn(component, 'downloadFile').mockImplementation(() => {});
    return { component, fixture, token, blob, command, issueToken, get, post, exportCommand, open, navigate, download };
  }
  it.each(['', 'ab', 'abc'])('preserves conditional password validation for %j', (password) => {
    const { component } = setup();
    component
      .exportForm()
      .value.update((value) => ({ ...value, encryption: true, password, repeatPassword: password }));
    expect(component.exportForm.password().invalid()).toBe(password.length < 3);
    expect(component.exportForm.repeatPassword().invalid()).toBe(password.length < 3);
    component.exportForm.encryption().value.set(false);
    expect(component.exportForm().invalid()).toBe(false);
  });

  it('requires nullable passwords only while encryption is enabled', () => {
    const { component } = setup();
    component
      .exportForm()
      .value.update((value) => ({ ...value, encryption: true, password: null, repeatPassword: null }));
    expect(
      component.exportForm
        .password()
        .errors()
        .some((error) => error.kind === 'required')
    ).toBe(true);
    component.exportForm.encryption().value.set(false);
    expect(component.exportForm().invalid()).toBe(false);
  });
  it('waits for approval before exporting plaintext credentials and does nothing on cancellation', () => {
    const { component, open, post } = setup();
    component.submit();
    expect(open).toHaveBeenCalledTimes(1);
    expect(post).not.toHaveBeenCalled();
    open.mock.calls[0][1].closed(false);
    expect(post).not.toHaveBeenCalled();
    expect(component.isExporting()).toBe(false);
  });
  it('sends the request only after plaintext export is explicitly approved', () => {
    const { component, open, post } = setup();
    component.submit();
    open.mock.calls[0][1].closed(true);
    expect(post).toHaveBeenCalledTimes(1);
    expect(component.isExporting()).toBe(true);
  });
  it.each([false, true])(
    'downloads the %s encrypted configuration with the options in the request body',
    (encryption) => {
      const { component, blob, post, open, download, navigate } = setup();
      component.exportForm().value.update((value) => ({
        ...value,
        encryption,
        exportPasswords: encryption,
        password: encryption ? 'test pass&+' : '',
        repeatPassword: encryption ? 'test pass&+' : '',
      }));
      component.submit();
      expect(open).not.toHaveBeenCalled();
      expect(post).toHaveBeenCalledTimes(1);
      const url = new URL(post.mock.calls[0][0] as string, 'http://localhost');
      expect(url.pathname).toBe('/api/v1/backup/42/export');
      expect(url.search).toBe('');
      expect(post.mock.calls[0][1]).toEqual({
        ExportPasswords: encryption,
        Passphrase: encryption ? 'test pass&+' : null,
      });
      expect(download).not.toHaveBeenCalled();
      const data = new Blob(['test configuration']);
      blob.next(data);
      blob.complete();
      expect(download).toHaveBeenCalledExactlyOnceWith(
        data,
        'Documents-duplicati-config.' + (encryption ? 'aes' : 'json')
      );
      expect(navigate).toHaveBeenCalledExactlyOnceWith(['/']);
      expect(component.isExporting()).toBe(false);
    }
  );
  it('sends the options in the request body, with no token, when the server takes the POST request', () => {
    const { component, issueToken, get, post } = setup();
    component.exportForm().value.update((value) => ({ ...value, exportPasswords: false }));
    component.submit();
    expect(post).toHaveBeenCalledTimes(1);
    expect(issueToken).not.toHaveBeenCalled();
    expect(get).not.toHaveBeenCalled();
  });
  it.each([false, true])(
    'falls back to the token and address for a server without the POST request (%s encrypted)',
    (encryption) => {
      const { component, token, blob, issueToken, get, post, download, navigate } = setup(true, false);
      component.exportForm().value.update((value) => ({
        ...value,
        encryption,
        exportPasswords: false,
        password: encryption ? 'test pass&+' : '',
        repeatPassword: encryption ? 'test pass&+' : '',
      }));
      component.submit();
      expect(issueToken).toHaveBeenCalledExactlyOnceWith({ path: { operation: 'export' } });
      expect(get).not.toHaveBeenCalled();
      token.next({ Token: 'test-token&+/=' });
      const url = new URL(get.mock.calls[0][0] as string, 'http://localhost');
      expect(url.pathname).toBe('/api/v1/backup/42/export');
      expect(url.searchParams.get('token')).toBe('test-token&+/=');
      expect(url.searchParams.get('export-passwords')).toBe('false');
      expect(url.searchParams.get('passphrase')).toBe(encryption ? 'test pass&+' : null);
      expect(post).not.toHaveBeenCalled();
      const data = new Blob(['test configuration']);
      blob.next(data);
      blob.complete();
      token.complete();
      expect(download).toHaveBeenCalledExactlyOnceWith(
        data,
        'Documents-duplicati-config.' + (encryption ? 'aes' : 'json')
      );
      expect(navigate).toHaveBeenCalledExactlyOnceWith(['/']);
      expect(component.isExporting()).toBe(false);
    }
  );
  it('clears pending state after a failed token request for a server without the POST request', () => {
    const { component, token, get, download, navigate } = setup(true, false);
    vi.spyOn(console, 'error').mockImplementation(() => {});
    component.exportForm().value.update((value) => ({ ...value, exportPasswords: false }));
    component.submit();
    token.error(new Error('token unavailable'));
    expect(component.isExporting()).toBe(false);
    expect(get).not.toHaveBeenCalled();
    expect(download).not.toHaveBeenCalled();
    expect(navigate).not.toHaveBeenCalled();
  });
  it('clears pending state after a failed configuration download', () => {
    const { component, blob, download, navigate } = setup();
    vi.spyOn(console, 'error').mockImplementation(() => {});
    component.exportForm().value.update((value) => ({ ...value, exportPasswords: false }));
    component.submit();
    blob.error(new Error('download failed'));
    expect(component.isExporting()).toBe(false);
    expect(download).not.toHaveBeenCalled();
    expect(navigate).not.toHaveBeenCalled();
  });
  it('exports a command without requesting a file or navigating away', () => {
    const { component, fixture, command, exportCommand, post, open, navigate } = setup();
    component.exportType.set('cmd');
    component.exportForm().value.update((value) => ({ ...value, exportPasswords: false }));
    fixture.detectChanges();
    component.submit();
    expect(open).not.toHaveBeenCalled();
    expect(exportCommand).toHaveBeenCalledExactlyOnceWith({
      path: { id: '42' },
      query: { 'export-passwords': false },
    });
    command.next({ Command: 'duplicati-cli backup test-destination' });
    command.complete();
    expect(component.exportedCmd()).toBe('duplicati-cli backup test-destination');
    expect(component.isExporting()).toBe(false);
    expect(post).not.toHaveBeenCalled();
    expect(navigate).not.toHaveBeenCalled();
  });

  it('omits the retained password when file encryption has been turned off', () => {
    const { component, blob, post, download } = setup();
    component.exportForm().value.update((value) => ({
      ...value,
      encryption: true,
      password: 'retained secret',
      repeatPassword: 'retained secret',
      exportPasswords: false,
    }));
    component.exportForm.encryption().value.set(false);
    component.submit();
    expect(post.mock.calls[0][1]).toEqual({ ExportPasswords: false, Passphrase: null });
    expect(component.exportForm.password().value()).toBe('retained secret');
    const data = new Blob(['configuration']);
    blob.next(data);
    expect(download).toHaveBeenCalledExactlyOnceWith(data, 'Documents-duplicati-config.json');
  });

  it('requires approval for the initially selected plaintext credential export', () => {
    const { component, open, post } = setup(false);
    component.submit();
    expect(open).toHaveBeenCalledTimes(1);
    expect(post).not.toHaveBeenCalled();
    open.mock.calls[0][1].closed(true);
    expect(post.mock.calls[0][1]).toEqual({ ExportPasswords: true, Passphrase: null });
  });

  it('keeps encrypted request options and filename consistent while waiting for the file', () => {
    const { component, blob, post, download } = setup();
    component.exportForm().value.update((value) => ({
      ...value,
      encryption: true,
      password: 'selected secret',
      repeatPassword: 'selected secret',
      exportPasswords: false,
    }));
    component.submit();
    component
      .exportForm()
      .value.update((value) => ({ ...value, encryption: false, password: 'later secret', exportPasswords: true }));
    expect(post.mock.calls[0][1]).toEqual({ ExportPasswords: false, Passphrase: 'selected secret' });
    const data = new Blob(['encrypted configuration']);
    blob.next(data);
    expect(download).toHaveBeenCalledExactlyOnceWith(data, 'Documents-duplicati-config.aes');
  });

  it('keeps plaintext request options and filename consistent while waiting for the file', () => {
    const { component, blob, post, download } = setup();
    component
      .exportForm()
      .value.update((value) => ({ ...value, encryption: false, password: '', exportPasswords: false }));
    component.submit();
    component.exportForm().value.update((value) => ({
      ...value,
      encryption: true,
      password: 'later secret',
      repeatPassword: 'later secret',
      exportPasswords: true,
    }));
    expect(post.mock.calls[0][1]).toEqual({ ExportPasswords: false, Passphrase: null });
    const data = new Blob(['configuration']);
    blob.next(data);
    expect(download).toHaveBeenCalledExactlyOnceWith(data, 'Documents-duplicati-config.json');
  });
});
