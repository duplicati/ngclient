import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { config, ObservableInput, of, Subject, throwError } from 'rxjs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { StatusBarState } from '../core/components/status-bar/status-bar.state';
import { DuplicatiServer, SystemInfoDto } from '../core/openapi';
import { BytesPipe } from '../core/pipes/byte.pipe';
import { BackupsState } from '../core/states/backups.state';
import { SysinfoState } from '../core/states/sysinfo.state';
import { SystemStatusQueueItem } from '../core/types/system-status';
import { ServerSettingsService } from '../settings/server-settings.service';
import StatusComponent from './status.component';
import { StatusPageState } from './status.state';

// Match the stored-log tests: the action tests do not render the live-log table.
vi.mock('@ship-ui/core/ship-table', () => ({ ShipTable: [] }));

describe('StatusComponent task action lifecycle', () => {
  afterEach(() => TestBed.resetTestingModule());

  function setup(removeWaiting = false, moveWaiting = false) {
    const progress = signal<{ TaskID: number } | null>({ TaskID: 73 });
    const queue = signal<SystemStatusQueueItem[]>([
      { TaskID: 73, Status: 'Running', BackupID: null, BackupName: null, Operation: '', TaskStarted: null },
      { TaskID: 74, Status: 'Waiting', BackupID: null, BackupName: null, Operation: '', TaskStarted: null },
      { TaskID: 75, Status: 'Waiting', BackupID: null, BackupName: null, Operation: '', TaskStarted: null },
    ]);
    const responses = { stop: [] as Subject<unknown>[], abort: [] as Subject<unknown>[] };
    const operation = (action: 'stop' | 'abort') =>
      vi.fn((): ObservableInput<unknown> => {
        const response = new Subject<unknown>();
        responses[action].push(response);
        return response;
      });
    const stop = operation('stop');
    const abort = operation('abort');
    const move = vi.fn(() => new Subject<unknown>());
    TestBed.configureTestingModule({
      imports: [StatusComponent],
      providers: [
        {
          provide: StatusBarState,
          useValue: { statusData: signal(null), serverState: signal(null), clientIsRunning: signal(true) },
        },
        { provide: StatusPageState, useValue: { progress, queue, activateView: vi.fn(), deactivateView: vi.fn() } },
        SysinfoState,
        { provide: BackupsState, useValue: {} },
        {
          provide: DuplicatiServer,
          useValue: {
            postApiV1TaskByTaskidStop: stop,
            postApiV1TaskByTaskidAbort: abort,
            postApiV1TaskByTaskidMove: move,
          },
        },
        { provide: BytesPipe, useValue: { transform: String } },
        { provide: ServerSettingsService, useValue: { refreshServerSettings: vi.fn() } },
      ],
    }).overrideComponent(StatusComponent, { set: { template: '', imports: [] } });
    TestBed.inject(SysinfoState).systemInfo.set({
      APIExtensions: [
        ...(removeWaiting ? ['v1:task:remove-waiting'] : []),
        ...(moveWaiting ? ['v1:task:move-waiting'] : []),
      ],
    } as SystemInfoDto);
    const fixture = TestBed.createComponent(StatusComponent);
    fixture.detectChanges();
    return { fixture, component: fixture.componentInstance, progress, stop, abort, move, responses };
  }

  it('does not send actions without a task', () => {
    const { component, progress, stop, abort } = setup();
    progress.set(null);
    component.stop();
    component.abort();
    expect(stop).not.toHaveBeenCalled();
    expect(abort).not.toHaveBeenCalled();
  });

  it('ignores attempts to remove waiting tasks on servers without the capability', () => {
    const { component, stop } = setup();
    expect(component.canRemoveWaitingTasks()).toBe(false);
    component.removeWaitingTask(74);
    expect(stop).not.toHaveBeenCalled();
  });

  it('stops only the selected waiting task and blocks duplicate requests while pending', () => {
    const { component, stop, responses } = setup(true);
    expect(component.canRemoveWaitingTasks()).toBe(true);
    component.removeWaitingTask(73);
    component.removeWaitingTask(99);
    component.removeWaitingTask(74);
    component.removeWaitingTask(74);
    expect(stop).toHaveBeenCalledExactlyOnceWith({ path: { taskid: 74 } });
    expect(component.waitingTaskRemovalPending(74)).toBe(true);
    expect(component.waitingTaskRemovalPending(75)).toBe(false);
    responses.stop[0].complete();
    expect(component.waitingTaskRemovalPending(74)).toBe(false);
  });

  it('does not send a queue move without the server capability', () => {
    const { component, move } = setup(true);
    component.moveWaitingTask(75, -1);
    expect(move).not.toHaveBeenCalled();
  });

  it('moves only waiting tasks, uses waiting positions, and releases the pending guard on failure', () => {
    const { component, move } = setup(true, true);
    const response = new Subject<unknown>();
    move.mockReturnValueOnce(response);

    component.moveWaitingTask(73, 1);
    component.moveWaitingTask(74, -1);
    component.moveWaitingTask(75, 1);
    expect(move).not.toHaveBeenCalled();

    component.moveWaitingTask(75, -1);
    component.moveWaitingTask(75, -1);
    expect(move).toHaveBeenCalledExactlyOnceWith({ path: { taskid: 75 }, query: { position: 0 } });
    expect(component.waitingTaskMovePending(75)).toBe(true);
    expect(component.canMoveWaitingTask(74, 1)).toBe(true);

    response.error(new Error('task left the queue'));
    expect(component.waitingTaskMovePending(75)).toBe(false);
    component.moveWaitingTask(74, 1);
    expect(move).toHaveBeenLastCalledWith({ path: { taskid: 74 }, query: { position: 1 } });
  });

  it.each(['stop', 'abort'] as const)('sends one pending %s request per task', (action) => {
    const context = setup();
    context.component[action]();
    context.component[action]();
    expect(context[action]).toHaveBeenCalledExactlyOnceWith({ path: { taskid: 73 } });
  });

  it('allows abort while graceful stop is pending, but not another stop during abort', () => {
    const { component, stop, abort } = setup();
    component.stop();
    component.abort();
    component.stop();
    expect(stop).toHaveBeenCalledTimes(1);
    expect(abort).toHaveBeenCalledTimes(1);
  });

  it('keeps pending requests separate when the current task changes', () => {
    const { component, progress, stop, responses } = setup();
    component.stop();
    progress.set({ TaskID: 74 });
    component.stop();
    expect(stop).toHaveBeenLastCalledWith({ path: { taskid: 74 } });
    responses.stop[0].complete();
    component.stop();
    expect(stop).toHaveBeenCalledTimes(2);
    progress.set({ TaskID: 73 });
    component.stop();
    expect(stop).toHaveBeenCalledTimes(3);
  });

  it.each(['stop', 'abort'] as const)(
    'releases the %s subscription on destruction and rejects later calls',
    (action) => {
      const context = setup();
      context.component[action]();
      expect(context.responses[action][0].observed).toBe(true);
      context.fixture.destroy();
      expect(context.responses[action][0].observed).toBe(false);
      context.responses[action][0].error(new Error('late failure'));
      context.component[action]();
      expect(context[action]).toHaveBeenCalledTimes(1);
    }
  );

  it.each(['stop', 'abort'] as const)('allows retry after %s fails without an unhandled error', async (action) => {
    const context = setup();
    const previous = config.onUnhandledError;
    const unhandled = vi.fn();
    config.onUnhandledError = unhandled;
    try {
      context[action].mockReturnValueOnce(throwError(() => new Error('operation failed')));
      context.component[action]();
      await new Promise((resolve) => setTimeout(resolve, 0));
      expect(unhandled).not.toHaveBeenCalled();
      context.component[action]();
      expect(context[action]).toHaveBeenCalledTimes(2);
    } finally {
      config.onUnhandledError = previous;
    }
  });

  it.each(['stop', 'abort'] as const)('releases the pending %s guard after synchronous success', (action) => {
    const context = setup();
    context[action].mockReturnValue(of({}));
    context.component[action]();
    context.component[action]();
    expect(context[action]).toHaveBeenCalledTimes(2);
  });
});
