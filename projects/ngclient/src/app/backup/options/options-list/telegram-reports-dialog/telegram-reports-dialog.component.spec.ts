import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { afterEach, describe, expect, it } from 'vitest';
import { ENVIRONMENT_TOKEN } from '../../../../../environments/environment-token';
import { SysinfoState } from '../../../../core/states/sysinfo.state';
import { EmailReportsDialogData } from '../email-reports-dialog/email-reports-dialog.component';
import { TelegramReportsDialogComponent } from './telegram-reports-dialog.component';
import { applyTelegramOptions, joinBotToken, splitBotToken, TELEGRAM_OPTIONS as option } from './telegram-reports';

const url = '/api/v2/report/test-telegram';
const masked = '***************';

describe('Telegram reports', () => {
  afterEach(() => TestBed.resetTestingModule());

  function setup(data: EmailReportsDialogData, extensions = ['v2:report:test-telegram']) {
    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        { provide: ENVIRONMENT_TOKEN, useValue: { baseUrl: '/api' } },
        {
          provide: SysinfoState,
          useValue: {
            allOptions: signal([{ name: option.operations, options: ['Backup', 'Restore'], defaultValue: 'Backup' }]),
            systemInfo: signal({ APIExtensions: extensions, PasswordPlaceholder: masked }),
          },
        },
      ],
    });
    const fixture = TestBed.createComponent(TelegramReportsDialogComponent);
    fixture.componentRef.setInput('data', data);
    fixture.detectChanges();
    return { fixture, component: fixture.componentInstance, http: TestBed.inject(HttpTestingController) };
  }

  it('round-trips a token split at the first colon and preserves unrelated settings', () => {
    const token = '123456:key:extra';
    expect(splitBotToken(token)).toEqual({ botId: '123456', apiKey: 'key:extra' });
    expect(joinBotToken('123456', 'key:extra')).toBe(token);
    const { component } = setup({ options: [] });
    component.fields.token().value.set(token);
    component.fields.chat().value.set('-100123');
    component.fields.topic().value.set('21');
    const untouched = { Name: '--send-telegram-message', Value: 'custom' };
    expect(applyTelegramOptions([untouched], component.result())).toEqual([
      untouched,
      { Name: option.botId, Value: '123456' },
      { Name: option.apiKey, Value: 'key:extra' },
      { Name: option.chat, Value: '-100123' },
      { Name: option.topic, Value: '21' },
    ]);
    component.fields.token().value.set('no-colon');
    expect(component.valid()).toBe(false);
  });

  it('joins and preserves a masked stored key, and sends the backup context and result log', () => {
    const { component, http } = setup({
      options: [
        { Name: '--' + option.botId, Value: '123456' },
        { Name: '--' + option.apiKey, Value: masked },
        { Name: option.chat, Value: '-100123' },
      ],
      backupId: '42',
      inheritsGlobalOptions: true,
    });
    expect(component.fields.token().value()).toBe('123456:' + masked);
    expect(component.maskedToken()).toBe(true);
    expect(component.result()[option.apiKey]).toBe(masked);
    component.sendTest();
    const request = http.expectOne(url);
    expect(request.request.method).toBe('POST');
    expect(request.request.body).toEqual({
      Options: { [option.botId]: '123456', [option.apiKey]: masked, [option.chat]: '-100123' },
      BackupId: '42',
      IncludeGlobalOptions: true,
    });
    request.flush({
      Success: false,
      StatusCode: 'password-not-found',
      Error: 'Stored key not found',
      Data: { Log: ['Server details'] },
    });
    expect(component.testResult()?.Error).toBe('Stored key not found');
    expect(component.resultLog()).toBe('Server details');
    http.verify();
  });

  it('shows the test button only when the server advertises support', () => {
    const { fixture, component, http } = setup({ options: [] }, ['v2:report:test-email']);
    expect(fixture.nativeElement.textContent).not.toContain('Send test message');
    component.sendTest();
    http.expectNone(url);
  });

  it('sends only local overrides and can override inherited any-operation', () => {
    const { fixture, component, http } = setup({
      options: [],
      inherited: [
        { Name: option.botId, Value: '123456' },
        { Name: option.apiKey, Value: masked },
        { Name: option.chat, Value: '123' },
        { Name: option.anyOperation, Value: 'true' },
      ],
      inheritsGlobalOptions: true,
    });
    expect(fixture.nativeElement.textContent).toContain('Send test message');
    component.anyOperation.set(false);
    component.fields.operations().value.set('Restore');
    component.sendTest();
    const request = http.expectOne(url);
    expect(request.request.body).toEqual({
      Options: { [option.anyOperation]: 'false', [option.operations]: 'Restore' },
      BackupId: null,
      IncludeGlobalOptions: true,
    });
    request.flush({ Success: true });
    http.verify();
  });
});
