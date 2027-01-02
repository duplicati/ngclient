import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { Router } from '@angular/router';
import { of } from 'rxjs';
import { afterEach, expect, it, vi } from 'vitest';
import { RemoteControlState } from '../../settings/remote-control/remote-control.state';
import { ServerSettingsService } from '../../settings/server-settings.service';
import Select from './select';

afterEach(() => TestBed.resetTestingModule());

it('proceeds without the console connection in one click, without asking for confirmation', () => {
  const setShownWelcomePage = vi.fn(() => of(undefined));
  const navigate = vi.fn();
  TestBed.configureTestingModule({
    imports: [Select],
    providers: [
      { provide: Router, useValue: { navigate } },
      { provide: RemoteControlState, useValue: { state: signal('inactive') } },
      { provide: ServerSettingsService, useValue: { setShownWelcomePage } },
    ],
  });
  const fixture = TestBed.createComponent(Select);
  fixture.detectChanges();

  (fixture.nativeElement.querySelector('.without-connecting') as HTMLElement).click();

  expect(setShownWelcomePage).toHaveBeenCalledOnce();
  expect(navigate).toHaveBeenCalledExactlyOnceWith(['']);
  expect(fixture.nativeElement.querySelector('sh-dialog')).toBeNull();
});
