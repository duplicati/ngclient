import { HttpClient } from '@angular/common/http';
import { inject, Injectable } from '@angular/core';
import { ENVIRONMENT_TOKEN } from '../../environments/environment-token';
import { ScheduleDto, ScheduleInputDto } from '../core/openapi';
import { getApiBase, getApiConfigHeaders } from '../core/utils/proxy-config.util';

export type GroupSchedule = Omit<ScheduleDto, 'Rule' | 'Tags' | 'Repeat' | 'AllowedDays'> & {
  Tags: string[];
  Repeat: string;
  AllowedDays: NonNullable<ScheduleDto['AllowedDays']>;
  BackupIDs: string[];
};

@Injectable({ providedIn: 'root' })
export class GroupSchedulesService {
  #http = inject(HttpClient);
  #environment = inject(ENVIRONMENT_TOKEN);

  get #base() {
    return getApiBase() + this.#environment.baseUrl;
  }

  list() {
    return this.#http.get<GroupSchedule[]>(`${this.#base}/v1/schedules`, { headers: getApiConfigHeaders() });
  }

  save(body: ScheduleInputDto & { Tags?: string[] }, id?: number) {
    const options = { headers: getApiConfigHeaders() };
    return id === undefined
      ? this.#http.post(`${this.#base}/v1/schedules`, body, options)
      : this.#http.put(`${this.#base}/v1/schedule/${id}`, body, options);
  }

  remove(id: number) {
    return this.#http.delete(`${this.#base}/v1/schedule/${id}`, { headers: getApiConfigHeaders() });
  }
}
