import { Backup } from '../core/states/backups.state';

export function groupBackups(backups: Backup[]) {
  const groups = new Map<string, Backup[]>();
  const untagged: Backup[] = [];
  for (const backup of backups) {
    const tags = new Set(backup.Backup.Tags?.filter((tag) => tag.trim() && !/^ID=/i.test(tag)));
    if (!tags.size) untagged.push(backup);
    for (const tag of tags) {
      const group = groups.get(tag);
      if (group) group.push(backup);
      else groups.set(tag, [backup]);
    }
  }
  return { groups, untagged };
}

export function groupStartIds(backups: Backup[], canStart: (backup: Backup) => boolean) {
  return backups
    .filter(canStart)
    .flatMap(({ Backup: { ID } }) => (ID == null ? [] : [String(ID)]))
    .sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
}
