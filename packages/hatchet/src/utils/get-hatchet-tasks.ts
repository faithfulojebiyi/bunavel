import { readMeta } from '@bunavel/core/internal';
import { TASKS } from '../hatchet.constants';
import type { TaskDef } from '../interfaces/task-def.interface';

export function getHatchetTasks(target: Function): TaskDef[] {
  return readMeta<TaskDef[]>(target, TASKS) ?? [];
}
