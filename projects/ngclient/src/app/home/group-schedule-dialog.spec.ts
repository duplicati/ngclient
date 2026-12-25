import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { afterEach, describe, expect, it } from 'vitest';
import { ENVIRONMENT_TOKEN } from '../../environments/environment-token';
import { GroupScheduleDialog } from './group-schedule-dialog';

describe('group schedule editor', () => {
  afterEach(() => TestBed.resetTestingModule());

  function setup() {
    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        { provide: ENVIRONMENT_TOKEN, useValue: { baseUrl: '/api' } },
      ],
    });
    const fixture = TestBed.createComponent(GroupScheduleDialog);
    const http = TestBed.inject(HttpTestingController);
    return { fixture, component: fixture.componentInstance, http };
  }

  it('creates a schedule for the group tag with the selected time and allowed days', () => {
    const { fixture, component, http } = setup();
    fixture.componentRef.setInput('data', { tag: 'Archive' });
    component.scheduleForm.runAgain.repeatValue().value.set(2);
    component.save();
    const request = http.expectOne('/api/v1/schedules');
    expect(request.request.method).toBe('POST');
    expect(request.request.body).toMatchObject({
      Tags: ['Archive'],
      Repeat: '2D',
      AllowedDays: expect.arrayContaining(['Monday']),
    });
    expect(Number.isNaN(Date.parse(request.request.body.Time))).toBe(false);
    request.flush({});
    http.verify();
  });

  it('partially updates and then deletes an existing schedule by ID', () => {
    const { fixture, component, http } = setup();
    fixture.componentRef.setInput('data', {
      tag: 'Archive',
      schedule: { ID: 7, Tags: ['Archive', 'Daily'], Time: '2026-12-20T20:00:30Z', Repeat: '1D', AllowedDays: ['mon'] },
    });
    component.scheduleForm.runAgain.repeatValue().value.set(3);
    component.save();
    const update = http.expectOne('/api/v1/schedule/7');
    expect(update.request.method).toBe('PUT');
    expect(update.request.body).toEqual({ Repeat: '3D' });
    update.flush({});
    component.remove();
    http.expectNone('/api/v1/schedule/7');
    component.confirmRemove.set(true);
    component.remove();
    const remove = http.expectOne('/api/v1/schedule/7');
    expect(remove.request.method).toBe('DELETE');
    remove.flush(null);
    http.verify();
  });
});
