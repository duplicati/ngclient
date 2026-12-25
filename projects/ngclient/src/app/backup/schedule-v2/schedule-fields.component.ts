import { ChangeDetectionStrategy, Component, input } from '@angular/core';
import { FieldTree, FormField } from '@angular/forms/signals';
import { ShipDatepickerInput } from '@ship-ui/core/ship-datepicker';
import { ShipFormField } from '@ship-ui/core/ship-form-field';
import { ShipIcon } from '@ship-ui/core/ship-icon';
import { ShipSelect } from '@ship-ui/core/ship-select';
import { ShipToggle } from '@ship-ui/core/ship-toggle';
import { ShipToggleCard } from '@ship-ui/core/ship-toggle-card';
import { ScheduleFormValue } from '../models/schedule-form';
import { ScheduleCalendarControl } from './schedule-calendar-control';

const UNIT_OPTIONS = [
  {
    key: 's',
    label: $localize`Seconds`,
  },
  {
    key: 'm',
    label: $localize`Minutes`,
  },
  {
    key: 'h',
    label: $localize`Hours`,
  },
  {
    key: 'D',
    label: $localize`Days`,
  },
  {
    key: 'W',
    label: $localize`Weeks`,
  },
  {
    key: 'M',
    label: $localize`Months`,
  },
  {
    key: 'Y',
    label: $localize`Years`,
  },
];

@Component({
  selector: 'app-schedule-fields',
  imports: [
    FormField,
    ScheduleCalendarControl,
    ShipDatepickerInput,
    ShipFormField,
    ShipIcon,
    ShipSelect,
    ShipToggle,
    ShipToggleCard,
  ],
  templateUrl: './schedule-fields.component.html',
  styleUrl: './schedule-fields.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ScheduleFieldsComponent {
  fields = input.required<FieldTree<ScheduleFormValue>>();
  unitOptions = UNIT_OPTIONS;
}
