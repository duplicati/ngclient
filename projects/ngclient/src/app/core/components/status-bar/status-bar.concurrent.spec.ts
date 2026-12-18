import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { ShipDialogService } from '@ship-ui/core/ship-dialog';
import { of, throwError } from 'rxjs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DuplicatiServer, GetApiV1ProgressstateResponse as Progress, ServerStatusDto } from '../../openapi';
import { BytesPipe } from '../../pipes/byte.pipe';
import { ServerStateService } from '../../services/server-state.service';
import { BackupsState } from '../../states/backups.state';
import { SysinfoState } from '../../states/sysinfo.state';
import { StatusBarState, toActiveTasks } from './status-bar.state';

const progress = (id: number, backupId: string, processed: number): Progress => ({
  TaskID: id,
  BackupID: backupId,
  Phase: 'Backup_ProcessingFiles',
  ProcessedFileCount: processed,
  TotalFileCount: 10,
  ProcessedFileSize: processed * 100,
  TotalFileSize: 1000,
  CurrentFilecomplete: true,
});

type ServerState = Partial<ServerStatusDto> & { ActiveTasks?: { Item1?: number; Item2?: string | null }[] };

describe('toActiveTasks', () => {
  it('lists every running task in the order they started', () => {
    expect(
      toActiveTasks({
        ActiveTask: { Item1: 7, Item2: '1' },
        ActiveTasks: [
          { Item1: 7, Item2: '1' },
          { Item1: 8, Item2: '2' },
        ],
      } as ServerState as ServerStatusDto)
    ).toEqual([
      { taskId: 7, backupId: '1' },
      { taskId: 8, backupId: '2' },
    ]);
  });

  it('uses ActiveTask on a server that does not send ActiveTasks', () => {
    expect(toActiveTasks({ ActiveTask: { Item1: 7, Item2: '1' } } as ServerStatusDto)).toEqual([
      { taskId: 7, backupId: '1' },
    ]);
    expect(toActiveTasks({ ActiveTask: { Item1: 9, Item2: null } } as ServerStatusDto)).toEqual([
      { taskId: 9, backupId: null },
    ]);
    expect(toActiveTasks({ ActiveTask: null } as unknown as ServerStatusDto)).toEqual([]);
    expect(toActiveTasks(null)).toEqual([]);
  });

  it('falls back to ActiveTask when the list is empty and skips tasks without an id or listed twice', () => {
    expect(
      toActiveTasks({ ActiveTask: { Item1: 7, Item2: '1' }, ActiveTasks: [] } as ServerState as ServerStatusDto)
    ).toEqual([{ taskId: 7, backupId: '1' }]);
    expect(
      toActiveTasks({
        ActiveTask: { Item1: 7, Item2: '1' },
        ActiveTasks: [{ Item1: 7, Item2: '1' }, { Item2: '3' }, { Item1: 7, Item2: '1' }, { Item1: 8, Item2: '' }],
      } as ServerState as ServerStatusDto)
    ).toEqual([
      { taskId: 7, backupId: '1' },
      { taskId: 8, backupId: null },
    ]);
  });
});

describe('StatusBarState with more than one running task', () => {
  let state: StatusBarState;
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => {
    state?.stopPollingProgress();
    TestBed.resetTestingModule();
    vi.clearAllTimers();
    vi.useRealTimers();
  });

  function setup(initial: ServerState, websocket = false) {
    const byTask: Record<number, Progress> = { 7: progress(7, '1', 2), 8: progress(8, '2', 6) };
    const getProgress = vi.fn((options?: { query?: { taskid?: number } }) => {
      // Without a task id the server reports the task that started last
      const taskId = options?.query?.taskid ?? 8;
      return byTask[taskId] ? of(byTask[taskId]) : throwError(() => ({ status: 404 }));
    });
    const getTask = vi.fn((options: { path: { taskid: number } }) =>
      of({ ID: options.path.taskid, Status: 'Running' })
    );
    const serverState = signal<ServerState>(initial);
    const pushed = signal<Progress | null>(null);
    const names: Record<string, string> = { '1': 'Documents', '2': 'Photos' };
    TestBed.configureTestingModule({
      providers: [
        StatusBarState,
        { provide: BytesPipe, useValue: { transform: String } },
        { provide: DuplicatiServer, useValue: { getApiV1Progressstate: getProgress, getApiV1TaskByTaskid: getTask } },
        {
          provide: BackupsState,
          useValue: {
            getBackups: vi.fn(),
            getBackupById: (id: string) => (names[id] ? { Backup: { ID: id, Name: names[id] } } : null),
          },
        },
        { provide: ShipDialogService, useValue: { open: vi.fn() } },
        { provide: SysinfoState, useValue: { hasProgressSubscribeOption: signal(websocket) } },
        {
          provide: ServerStateService,
          useValue: {
            serverState,
            progressState: pushed,
            taskQueueState: signal([
              { ID: 7, Status: 'Running' },
              { ID: 8, Status: 'Running' },
            ]),
            connectionStatus: signal('connected'),
            getConnectionMethod: () => (websocket ? 'websocket' : 'longpoll'),
            subscribe: vi.fn(),
          },
        },
      ],
    });
    state = TestBed.inject(StatusBarState);
    TestBed.tick();
    return { getProgress, getTask, serverState, pushed, byTask };
  }

  const twoTasks: ServerState = {
    ActiveTask: { Item1: 7, Item2: '1' },
    ActiveTasks: [
      { Item1: 7, Item2: '1' },
      { Item1: 8, Item2: '2' },
    ],
  };

  it('shows both tasks with their own progress, read by task id', async () => {
    const { getProgress } = setup(twoTasks);
    await vi.advanceTimersByTimeAsync(1100);

    expect(getProgress).toHaveBeenCalledWith({ query: { taskid: 7 } });
    expect(getProgress).toHaveBeenCalledWith({ query: { taskid: 8 } });
    expect(state.hasConcurrentTasks()).toBe(true);

    const tasks = state.taskStatuses();
    expect(tasks.map((x) => [x.taskId, x.name, x.status?.progress])).toEqual([
      [7, 'Documents', 0.2],
      [8, 'Photos', 0.6],
    ]);
    expect(state.statusData()?.TaskID).toBe(7);
    expect([...state.runningBackupIds()].sort()).toEqual(['1', '2']);
    expect(state.statusForBackup('2')?.TaskID).toBe(8);
    expect(state.statusForBackup(1)?.TaskID).toBe(7);
    expect(state.statusForBackup('3')).toBeNull();
    expect(state.taskIdForBackup('2')).toBe(8);
    expect(state.taskIdForBackup('1')).toBe(7);
  });

  it('reads each task once and then follows the pushed progress on the progress subscription', async () => {
    const { getProgress, pushed } = setup(twoTasks, true);
    await vi.advanceTimersByTimeAsync(5000);

    expect(getProgress.mock.calls).toEqual([[{ query: { taskid: 7 } }], [{ query: { taskid: 8 } }]]);
    expect(state.taskStatuses().map((x) => [x.taskId, x.status?.progress])).toEqual([
      [7, 0.2],
      [8, 0.6],
    ]);

    pushed.set(progress(7, '1', 4));
    TestBed.tick();
    pushed.set(progress(8, '2', 7));
    TestBed.tick();
    await vi.advanceTimersByTimeAsync(5000);

    expect(getProgress).toHaveBeenCalledTimes(2);
    expect(state.taskStatuses().map((x) => [x.taskId, x.status?.progress])).toEqual([
      [7, 0.4],
      [8, 0.7],
    ]);
  });

  it('shows the task that is left when the first task finishes on the progress subscription', async () => {
    const { getProgress, pushed, serverState } = setup(twoTasks, true);
    await vi.advanceTimersByTimeAsync(1100);

    serverState.set({ ActiveTask: { Item1: 8, Item2: '2' }, ActiveTasks: [{ Item1: 8, Item2: '2' }] });
    TestBed.tick();
    pushed.set({ ...progress(7, '1', 10), Phase: 'Backup_Complete' });
    TestBed.tick();

    expect(getProgress).toHaveBeenLastCalledWith({ query: { taskid: 8 } });
    expect(getProgress).toHaveBeenCalledTimes(3);
    expect(state.statusData()?.TaskID).toBe(8);
    expect(state.taskStatuses().map((x) => [x.taskId, x.status?.TaskID])).toEqual([[8, 8]]);
  });

  it('keeps the progress the server pushes for a later task apart from the first task', async () => {
    const { pushed } = setup(twoTasks, true);
    await vi.advanceTimersByTimeAsync(1100);

    pushed.set(progress(8, '2', 9));
    TestBed.tick();

    expect(state.statusData()?.TaskID).toBe(7);
    expect(state.statusForBackup('2')?.progress).toBe(0.9);
  });

  it('does not show a finished task in place of the task still running', async () => {
    const { pushed, serverState } = setup(twoTasks, true);
    await vi.advanceTimersByTimeAsync(1100);

    // Task 8 finishes; its final progress is still pushed
    serverState.set({ ActiveTask: { Item1: 7, Item2: '1' }, ActiveTasks: [{ Item1: 7, Item2: '1' }] });
    TestBed.tick();
    pushed.set({ ...progress(8, '2', 10), Phase: 'Backup_Complete' });
    TestBed.tick();

    expect(state.hasConcurrentTasks()).toBe(false);
    expect(state.statusData()?.TaskID).toBe(7);
    expect(state.taskStatuses().map((x) => x.taskId)).toEqual([7]);
  });

  it('reads the progress without a task id and shows one task on a server without ActiveTasks', async () => {
    const { getProgress } = setup({ ActiveTask: { Item1: 8, Item2: '2' } });
    await vi.advanceTimersByTimeAsync(1100);

    expect(getProgress).toHaveBeenCalled();
    for (const call of getProgress.mock.calls) expect(call).toEqual([]);
    expect(state.hasConcurrentTasks()).toBe(false);
    expect(state.taskStatuses().map((x) => [x.taskId, x.name, x.status?.TaskID])).toEqual([[8, 'Photos', 8]]);
    expect([...state.runningBackupIds()]).toEqual(['2']);
    expect(state.taskIdForBackup('anything')).toBe(8);
  });
});
