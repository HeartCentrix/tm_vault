import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { SnapshotService } from '../../services/snapshot';
import { fmtLocalDate } from '../../utils/datetime';
import { walkAllPages } from '../../utils/folderWalk';
import { taskPreviewItem, taskTree, type Task, type TaskRow } from '../../utils/taskTree';

const SHOWN = 500; // task rows drawn at once; ticks always take the whole bucket or plan

/** Planner: plans, their buckets and tasks. To Do: lists and their tasks. Ticks are row ids; what else a task
 *  needs to be restored is added when the dialogs open (taskSelection). */
export function TasksView({ kind, snapshotId, selectedItems, onTick, onRows, preview }: {
  kind: string;
  snapshotId: string;
  selectedItems: Set<string>;
  onTick: (ids: string[], checked: boolean) => void;
  onRows: (rows: TaskRow[]) => void;
  preview: (item: TaskRow) => ReactNode;
}) {
  const [rows, setRows] = useState<TaskRow[]>([]);
  const [loadedFor, setLoadedFor] = useState('');
  const [error, setError] = useState('');
  const [openGroup, setOpenGroup] = useState('');
  const [openTask, setOpenTask] = useState<Task | null>(null);
  const [parts, setParts] = useState<Record<string, unknown>>({});
  const [partsMissing, setPartsMissing] = useState(false);
  const [limit, setLimit] = useState(SHOWN);

  useEffect(() => {
    if (!snapshotId) return;
    let stale = false;
    const done = (list: TaskRow[], message: string) => {
      if (stale) return;
      setRows(list); onRows(list); setError(message); setLoadedFor(snapshotId);
      setOpenTask(null); setOpenGroup(''); setLimit(SHOWN);
    };
    walkAllPages((page, size) => SnapshotService.listAnyItems(snapshotId, page, size), 1000)
      .then(list => done(list, ''))
      .catch(err => done([], err instanceof Error ? err.message : 'Failed to load tasks'));
    return () => { stale = true; };
  }, [snapshotId, onRows]);

  // A task's description, checklist and links are stored beside it: read when it is opened.
  const wanted = useRef('');
  useEffect(() => {
    if (!openTask) return;
    wanted.current = openTask.row.id;
    Promise.all(openTask.extras.map(async x => [x.id, (await SnapshotService.getItemContent(snapshotId, x.id)).content] as const))
      .then(got => {
        if (wanted.current !== openTask.row.id) return;
        setParts(Object.fromEntries(got)); setPartsMissing(got.some(([, content]) => !content));
      })
      .catch(() => { if (wanted.current === openTask.row.id) setPartsMissing(true); });
  }, [openTask, snapshotId]);

  const groups = useMemo(() => taskTree(rows), [rows]);
  const group = groups.find(g => g.key === openGroup) ?? groups[0];
  const word = kind === 'todo' ? 'list' : 'plan';
  const all = useMemo(() => groups.flatMap(g => g.picks), [groups]);
  const box = (picks: string[], label: string) => (
    <input
      type="checkbox"
      className="folder-check"
      checked={picks.length > 0 && picks.every(id => selectedItems.has(id))}
      disabled={picks.length === 0}
      onChange={e => onTick(picks, e.target.checked)}
      aria-label={label}
      title={label}
    />
  );

  if (snapshotId && loadedFor !== snapshotId) {
    return <div className="loading-container"><div className="spinner" /><p>Loading tasks...</p></div>;
  }
  if (!snapshotId || error || groups.length === 0) {
    const why = !snapshotId ? 'No completed backup for this resource yet.' : error || `No ${word}s in this backup.`;
    return <div className="pbi-empty"><p>{why}</p></div>;
  }
  const loadedParts = openTask?.extras.every(x => x.id in parts) ?? true;
  const starts: number[] = [];
  group.buckets.reduce((n, b) => { starts.push(n); return n + b.tasks.length; }, 0);
  return (
    <div className="three-panel-layout">
      <div className="panel-left">
        <div className="folder-list">
          <div className="folder-item has-check">
            {box(all, `Select every ${word}`)}
            <span className="folder-name">All {word}s</span>
            <span className="folder-count">{groups.length.toLocaleString()}</span>
          </div>
          {groups.map(g => (
            <div key={g.key} className={`folder-item has-check ${g === group ? 'active' : ''}`}>
              {box(g.picks, `Select the ${word} ${g.name}`)}
              <button
                type="button"
                className="folder-name-btn"
                onClick={() => { setOpenGroup(g.key); setOpenTask(null); setLimit(SHOWN); }}
                title={g.name}
              >{g.name}</button>
              <span className="folder-count">{g.tasks.toLocaleString()}</span>
            </div>
          ))}
        </div>
      </div>

      <div className="panel-middle">
        <div className="item-list">
          {group.buckets.length === 0 && <div className="empty-state"><p>No tasks in this {word}</p></div>}
          {group.buckets.map((b, i) => (
            <div key={b.key}>
              <div className="item-list-header">
                <label className="select-all-wrap" style={{ gap: 8 }}>
                  {box(b.picks, b.name ? `Select the bucket ${b.name}` : 'Select all tasks here')}
                  <strong>{b.name || 'Tasks'}</strong>
                </label>
                <span className="item-count">{b.tasks.length.toLocaleString()} task{b.tasks.length === 1 ? '' : 's'}</span>
              </div>
              {b.tasks.slice(0, Math.max(0, limit - starts[i])).map(t => {
                const raw = t.row.metadata?.raw || {};
                const due = raw.dueDateTime?.dateTime ?? raw.dueDateTime;
                const finished = raw.percentComplete === 100 || raw.status === 'completed';
                return (
                  <div
                    key={t.row.id}
                    className={`item-row ${openTask?.row.id === t.row.id ? 'selected' : ''}`}
                    onClick={() => { setParts({}); setPartsMissing(false); setOpenTask(t); }}
                  >
                    <input
                      type="checkbox"
                      checked={selectedItems.has(t.row.id)}
                      onClick={e => e.stopPropagation()}
                      onChange={e => onTick([t.row.id], e.target.checked)}
                      aria-label={`Select ${t.row.name}`}
                    />
                    <div className="item-content">
                      <div className="item-subject" title={t.row.name}>{t.row.name}</div>
                      <div className="item-date">
                        {finished ? 'Completed' : 'Open'}
                        {due ? ` · due ${fmtLocalDate(due, { month: 'short', day: 'numeric', year: 'numeric' })}` : ''}
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          ))}
          {group.tasks > limit && (
            <div className="od-load-more">
              <button type="button" className="action-btn" onClick={() => setLimit(limit + SHOWN)}>
                Load more ({limit.toLocaleString()} of {group.tasks.toLocaleString()} shown)
              </button>
            </div>
          )}
        </div>
      </div>

      <div className="panel-right">
        {!openTask ? <div className="empty-preview"><p>Select a task to preview</p></div>
          : !loadedParts && !partsMissing ? <div className="loading-container"><div className="spinner" /></div>
          : <>
              {partsMissing && <div className="restore-item-info">The description, checklist or links of this task could not be read.</div>}
              {preview(taskPreviewItem(openTask, group.name, parts))}
            </>}
      </div>
    </div>
  );
}
