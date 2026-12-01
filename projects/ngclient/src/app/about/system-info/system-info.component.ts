import { NgTemplateOutlet } from '@angular/common';
import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { ShipIcon } from '@ship-ui/core/ship-icon';
import { ShipList } from '@ship-ui/core/ship-list';
import { SysinfoState } from '../../core/states/sysinfo.state';

@Component({
  selector: 'app-server-settings',
  imports: [ShipList, ShipIcon, NgTemplateOutlet],
  templateUrl: './system-info.component.html',
  styleUrl: './system-info.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export default class SystemInfoComponent {
  #sysInfo = inject(SysinfoState);

  treeStructure = computed(() => {
    const sysInfo = this.#sysInfo.systemInfo();

    return this.processObject(sysInfo, 0);
  });

  toggleNode(node: any) {
    node.isOpen.update((isOpen: any) => !isOpen);
  }

  private processObject(obj: any, level: number): any {
    const children = [];
    const isArray = Array.isArray(obj);

    for (const key in obj) {
      const value = obj[key];

      if (typeof value === 'object') {
        children.push({
          id: key,
          text: (isArray && entryLabel(value)) || key,
          children: this.processObject(value, level + 1),
          level: level,
          isOpen: signal(false),
        });
      } else {
        children.push({
          id: key,
          text: isArray ? `${value}` : `${key}: ${value}`,
          children: [],
          level: level,
          isOpen: signal(false),
        });
      }
    }

    return children;
  }
}

// Properties that identify an entry in a list, in order of preference
const LABEL_KEYS = ['Key', 'Name', 'ID', 'Id', 'Code', 'DisplayName', 'Title'];

/** Returns a readable label for an array entry, or null if it has no identifying property */
function entryLabel(entry: any): string | null {
  if (entry === null || Array.isArray(entry)) return null;

  for (const key of LABEL_KEYS) {
    const value = entry[key];
    if ((typeof value === 'string' || typeof value === 'number') && `${value}`.trim() !== '') return `${value}`;
  }

  return null;
}
