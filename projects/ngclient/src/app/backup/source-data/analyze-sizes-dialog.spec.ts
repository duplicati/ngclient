import { DecimalPipe } from '@angular/common';
import { provideHttpClient, withInterceptors } from '@angular/common/http';
import { Router } from '@angular/router';
import { ShipAlertService } from '@ship-ui/core/ship-alert';
import { httpInterceptor } from '../../core/interceptors/http.interceptor';
import { LOCALSTORAGE } from '../../core/services/localstorage.token';
import { AppAuthState } from '../../core/states/app-auth.state';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { afterEach, expect, it, vi } from 'vitest';
import { ENVIRONMENT_TOKEN } from '../../../environments/environment-token';
import { AnalyzeSizesDialog } from './analyze-sizes-dialog';

const endpoint = '/api/v2/filesystem/analyze-sizes';
const body = { sources: ['/data/'], filters: ['-*.log'], options: { 'skip-files-larger-than': '5MB' } };

function setup() {
  TestBed.configureTestingModule({
    imports: [AnalyzeSizesDialog],
    providers: [
      DecimalPipe,
      provideHttpClient(),
      provideHttpClientTesting(),
      { provide: ENVIRONMENT_TOKEN, useValue: { baseUrl: '/api' } },
    ],
  });
  const http = TestBed.inject(HttpTestingController);
  const fixture = TestBed.createComponent(AnalyzeSizesDialog);
  const exclude = vi.fn();
  fixture.componentRef.setInput('data', { request: () => body, exclude });
  fixture.detectChanges();
  return { fixture, http, exclude };
}

afterEach(() => TestBed.inject(HttpTestingController).verify());

it('shows totals and sorts by size, excludes a named type once, and reruns', () => {
  const { fixture, http, exclude } = setup();
  expect(fixture.nativeElement.textContent).toContain('Analyzing source files');
  const request = http.expectOne(endpoint);
  expect(request.request.method).toBe('POST');
  expect(request.request.body).toEqual(body);
  request.flush({
    Success: true,
    Data: {
      FileCount: 3,
      FileSize: 160,
      Extensions: [
        { Extension: '', FileCount: 1, FileSize: 10 },
        { Extension: '.etl', FileCount: 2, FileSize: 150 },
      ],
    },
  });
  fixture.detectChanges();
  const rows = (fixture.nativeElement as HTMLElement).querySelectorAll('tbody tr');
  expect(rows[0].textContent).toContain('.etl');
  expect(rows[1].textContent).toContain('(no extension)');
  expect(rows[1].querySelector('button')).toBeNull();
  rows[0].querySelector('button')!.click();
  fixture.componentInstance.exclude('.etl');
  expect(exclude).toHaveBeenCalledExactlyOnceWith('.etl');
  fixture.componentInstance.analyze();
  http.expectOne(endpoint).flush({ success: true, data: { fileCount: 0, fileSize: 0, extensions: [] } });
  expect(fixture.componentInstance.result()?.fileCount).toBe(0);
});

it('cancels the in-flight HTTP request when Cancel is pressed', () => {
  const { fixture, http } = setup();
  const request = http.expectOne(endpoint);
  (fixture.nativeElement as HTMLElement).querySelector<HTMLButtonElement>('footer button')!.click();
  expect(request.cancelled).toBe(true);
});

it('shows the server error after the HTTP interceptor has wrapped it', () => {
  const alert = { error: vi.fn() };
  TestBed.configureTestingModule({
    imports: [AnalyzeSizesDialog],
    providers: [
      DecimalPipe,
      provideHttpClient(withInterceptors([httpInterceptor])),
      provideHttpClientTesting(),
      { provide: ENVIRONMENT_TOKEN, useValue: { baseUrl: '/api' } },
      { provide: AppAuthState, useValue: { token: () => null } },
      { provide: Router, useValue: {} },
      { provide: LOCALSTORAGE, useValue: { getItem: () => null } },
      { provide: ShipAlertService, useValue: alert },
    ],
  });
  const http = TestBed.inject(HttpTestingController);
  const fixture = TestBed.createComponent(AnalyzeSizesDialog);
  fixture.componentRef.setInput('data', { request: () => body, exclude: vi.fn() });
  fixture.detectChanges();

  // The server answers 200 with the failure in the body
  http
    .expectOne(endpoint)
    .flush({ Success: false, Error: 'No valid source folders found', StatusCode: 'NoSources', Data: null });
  fixture.detectChanges();
  expect(fixture.nativeElement.querySelector('[role="alert"]').textContent).toContain('No valid source folders found');

  fixture.componentInstance.analyze();
  http.expectOne(endpoint).flush(null, { status: 404, statusText: 'Not Found' });
  fixture.detectChanges();
  expect(fixture.nativeElement.querySelector('[role="alert"]').textContent).toContain('does not support');
});

it('shows server errors and allows another analysis', () => {
  const { fixture, http } = setup();
  http.expectOne(endpoint).flush({ success: false, error: 'No source paths given' });
  fixture.detectChanges();
  expect(fixture.nativeElement.querySelector('[role="alert"]').textContent).toContain('No source paths given');
  fixture.componentInstance.analyze();
  const retry = http.expectOne(endpoint);
  fixture.destroy();
  expect(retry.cancelled).toBe(true);
});
