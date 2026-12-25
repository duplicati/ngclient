import {
  ChangeDetectionStrategy,
  Component,
  computed,
  DestroyRef,
  inject,
  input,
  linkedSignal,
  output,
  signal,
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { form } from '@angular/forms/signals';
import { ShipButton } from '@ship-ui/core/ship-button';
import { finalize, Observable } from 'rxjs';
import {
  evaluateTimeString,
  getNextRunDate,
  scheduleOptionToSchedule,
  SCHEDULE_FIELD_DEFAULTS,
} from '../backup/models/schedule-form';
import { ScheduleFieldsComponent } from '../backup/schedule-v2/schedule-fields.component';
import { GroupSchedule, GroupSchedulesService } from './group-schedules.service';

@Component({
  imports: [ScheduleFieldsComponent, ShipButton],
  template: `
    <h2 i18n>Schedule for {{ data()?.tag }}</h2>
    <form (submit)="$event.preventDefault(); save()">
      <app-schedule-fields [fields]="scheduleForm" />
      @if (data()?.schedule) {
        <button
          shButton
          type="button"
          [disabled]="pending()"
          (click)="confirmRemove.set(true)"
          i18n>Delete schedule</button>
      }
      @if (confirmRemove()) {
        <p i18n>Delete this group schedule?</p>
        <button shButton type="button" [disabled]="pending()" (click)="remove()" i18n>Confirm deletion</button>
      }
      <button shButton type="button" [disabled]="pending()" (click)="closed.emit(false)" i18n>Cancel</button>
      <button shButton type="submit" [disabled]="pending() || !canSave()" i18n>Save schedule</button>
    </form>
  `,
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class GroupScheduleDialog {
  #service = inject(GroupSchedulesService);
  #destroyRef = inject(DestroyRef);
  data = input<{ tag: string; schedule?: GroupSchedule }>();
  closed = output<boolean>();
  pending = signal(false);
  confirmRemove = signal(false);
  initial = computed(() => {
    const schedule = this.data()?.schedule;
    const defaults = SCHEDULE_FIELD_DEFAULTS();
    if (!schedule) {
      defaults.nextTime.date = getNextRunDate(defaults.nextTime.time);
      return defaults;
    }
    const start = evaluateTimeString(schedule.Time ?? undefined);
    const repeat = /^(\d+(?:\.\d+)?)([smhDWMY])$/.exec(schedule.Repeat ?? '');
    const days = defaults.runAgain.allowedDays;
    for (const day of Object.keys(days) as (keyof typeof days)[]) {
      days[day] = schedule.AllowedDays?.includes(day) ?? true;
    }
    return {
      ...defaults,
      nextTime: { time: start.time, date: start.date ?? getNextRunDate(start.time) },
      runAgain: { repeatValue: Number(repeat?.[1] ?? 1), repeatUnit: repeat?.[2] ?? 'D', allowedDays: days },
    };
  });
  model = linkedSignal(() => this.initial());
  scheduleForm = form(this.model);
  canSave = computed(() => {
    const { nextTime, runAgain } = this.model();
    return !!nextTime.time && Number.isFinite(new Date(nextTime.date).getTime()) && runAgain.repeatValue > 0;
  });

  save() {
    const data = this.data();
    if (!data || this.pending() || !this.canSave()) return;
    const body = scheduleOptionToSchedule(this.model());
    if (!body) return;
    if (!data.schedule) {
      this.#submit(this.#service.save({ ...body, Tags: [data.tag] }));
      return;
    }
    const original = scheduleOptionToSchedule(this.initial());
    this.#submit(
      this.#service.save(
        {
          ...(body.Time !== original?.Time ? { Time: body.Time } : {}),
          ...(body.Repeat !== original?.Repeat ? { Repeat: body.Repeat } : {}),
          ...(body.AllowedDays?.join() !== original?.AllowedDays?.join() ? { AllowedDays: body.AllowedDays } : {}),
        },
        data.schedule.ID
      )
    );
  }

  remove() {
    const id = this.data()?.schedule?.ID;
    if (id !== undefined && !this.pending() && this.confirmRemove()) this.#submit(this.#service.remove(id));
  }

  #submit(request: Observable<unknown>) {
    this.pending.set(true);
    request
      .pipe(
        takeUntilDestroyed(this.#destroyRef),
        finalize(() => this.pending.set(false))
      )
      .subscribe({
        next: () => this.closed.emit(true),
        error: () => {},
      });
  }
}
