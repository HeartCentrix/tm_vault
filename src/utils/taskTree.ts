// Planner and To Do backups as a tree: plans > buckets > tasks, lists > tasks. The backup stores flat rows that
// name each other by Microsoft's ids; a task's details, checklist and links are rows of their own.

export interface TaskRow {
  id: string;
  itemType: string;
  externalId: string;
  name: string;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  metadata?: Record<string, any>;
}
export interface Task { row: TaskRow; extras: TaskRow[] }
export interface TaskBucket { key: string; name: string; tasks: Task[]; picks: string[] }
export interface TaskGroup {
  key: string;
  name: string;
  buckets: TaskBucket[];
  tasks: number;
  /** Row ids that stand for all of it: every task, and each bucket / plan that holds none. */
  picks: string[];
}

export const isTaskKind = (kind?: string) => kind === 'planner' || kind === 'todo';

const isTask = (r: TaskRow) => r.itemType === 'PLANNER_TASK' || r.itemType === 'TODO_TASK';
const isGroup = (r: TaskRow) => r.itemType === 'PLANNER_PLAN' || r.itemType === 'TODO_LIST';
const groupOf = (r: TaskRow): string => (isGroup(r) ? r.externalId : r.metadata?.planId ?? r.metadata?.listId ?? '');
const byName = (a: { name: string }, b: { name: string }) => a.name.localeCompare(b.name);

function pushTo<K, V>(map: Map<K, V[]>, key: K, value: V) {
  const list = map.get(key);
  if (list) list.push(value); else map.set(key, [value]);
}

export function taskTree(rows: TaskRow[]): TaskGroup[] {
  const groups = new Map<string, TaskRow | undefined>();
  const buckets = new Map<string, TaskRow[]>();
  const tasks = new Map<string, TaskRow[]>();
  const extras = new Map<string, TaskRow[]>();
  for (const r of rows) {
    const group = groupOf(r);
    if (isGroup(r) || !groups.has(group)) groups.set(group, isGroup(r) ? r : undefined);
    if (r.itemType === 'PLANNER_BUCKET') pushTo(buckets, group, r);
    else if (isTask(r)) pushTo(tasks, group, r);
    else if (r.metadata?.taskId) pushTo(extras, r.metadata.taskId, r);
  }
  return [...groups].map(([key, row]): TaskGroup => {
    const inBucket = new Map<string, Task[]>();
    const own = buckets.get(key) ?? [];
    const known = new Set(own.map(b => b.externalId));
    for (const t of tasks.get(key) ?? []) {
      const bucket = t.metadata?.raw?.bucketId;
      pushTo(inBucket, known.has(bucket) ? bucket : '', { row: t, extras: extras.get(t.externalId) ?? [] });
    }
    const make = (id: string, name: string, bucketRow?: TaskRow): TaskBucket => {
      const list = (inBucket.get(id) ?? []).sort((a, b) => byName(a.row, b.row));
      return { key: id, name, tasks: list, picks: list.length ? list.map(t => t.row.id) : bucketRow ? [bucketRow.id] : [] };
    };
    const all = own.map(b => make(b.externalId, b.name, b)).sort(byName);
    if (inBucket.has('')) all.push(make('', own.length ? 'No bucket' : ''));
    const picks = all.flatMap(b => b.picks);
    return {
      key, buckets: all, tasks: (tasks.get(key) ?? []).length,
      name: row?.name || (rows.some(r => r.itemType.startsWith('TODO')) ? 'Unnamed list' : 'Unnamed plan'),
      picks: picks.length || !row ? picks : [row.id],
    };
  }).sort(byName);
}

/** What restore and download get for the ticked rows: a task also needs its details, its bucket and its plan
 *  (list): without the plan's row the restore has nowhere to put it. */
export function taskSelection(rows: TaskRow[], picked: ReadonlySet<string>): string[] {
  const chosen = rows.filter(r => picked.has(r.id));
  const groups = new Set(chosen.map(groupOf));
  const buckets = new Set(chosen.map(r => r.metadata?.raw?.bucketId).filter(Boolean));
  const tasks = new Set(chosen.filter(isTask).map(r => r.externalId));
  return rows.filter(r => picked.has(r.id)
    || (isGroup(r) && groups.has(r.externalId))
    || (r.itemType === 'PLANNER_BUCKET' && buckets.has(r.externalId))
    || tasks.has(r.metadata?.taskId)).map(r => r.id);
}

/** The task as the previews expect it: its details / checklist / links inside, its plan by name. */
export function taskPreviewItem(task: Task, groupName: string, loaded: Record<string, unknown>): TaskRow {
  const md = { ...(task.row.metadata || {}) };
  for (const extra of task.extras) {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const content = loaded[extra.id] as any;
    if (!content) continue;
    if (extra.itemType === 'PLANNER_TASK_DETAILS') md.raw = { ...md.raw, details: content };
    else if (extra.itemType === 'TODO_TASK_CHECKLIST') md.checklist = content.value;
    else if (extra.itemType === 'TODO_TASK_LINKED') md.linked = content.value;
  }
  if (md.planId) md.planId = groupName;
  return { ...task.row, metadata: md };
}
