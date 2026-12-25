import { describe, expect, it } from 'vitest';
import { taskSelection, taskTree, taskPreviewItem, type TaskRow } from './taskTree';

const r = (id: string, itemType: string, externalId: string, name: string, metadata = {}): TaskRow => ({ id, itemType, externalId, name, metadata });
const planner = [
  r('t2', 'PLANNER_TASK', 'T2', 'Book room', { planId: 'P1', raw: { bucketId: 'B1' } }),
  r('p1', 'PLANNER_PLAN', 'P1', 'Launch', { raw: { title: 'Launch' } }),
  r('b2', 'PLANNER_BUCKET', 'B2', 'Done', { planId: 'P1', raw: { orderHint: '2' } }),
  r('b1', 'PLANNER_BUCKET', 'B1', 'To do', { planId: 'P1', raw: { orderHint: '1' } }),
  r('t1', 'PLANNER_TASK', 'T1', 'Agenda', { planId: 'P1', raw: { bucketId: 'B1' } }),
  r('d1', 'PLANNER_TASK_DETAILS', 'T1:details', 'Agenda (details)', { planId: 'P1', taskId: 'T1' }),
  r('t3', 'PLANNER_TASK', 'T3', 'Loose', { planId: 'P1', raw: { bucketId: 'gone' } }),
  r('p2', 'PLANNER_PLAN', 'P2', 'Empty plan', { raw: {} }),
];
const todo = [
  r('l1', 'TODO_LIST', 'L1', 'Groceries', { raw: {} }),
  r('x1', 'TODO_TASK', 'X1', 'milk', { listId: 'L1', raw: {} }),
  r('c1', 'TODO_TASK_CHECKLIST', 'X1:checklist', 'milk (checklist)', { listId: 'L1', taskId: 'X1' }),
  r('k1', 'TODO_TASK_LINKED', 'X1:linked', 'milk (linked)', { listId: 'L1', taskId: 'X1' }),
];

describe('taskTree', () => {
  it('plans, their buckets, the tasks in them; a task without a bucket is not lost', () => {
    const tree = taskTree(planner);
    expect(tree.map(p => [p.name, p.tasks])).toEqual([['Empty plan', 0], ['Launch', 3]]);
    expect(tree[1].buckets.map(b => [b.name, b.tasks.map(t => t.row.name)])).toEqual([
      ['Done', []], ['To do', ['Agenda', 'Book room']], ['No bucket', ['Loose']]]);
  });
  it('To Do: lists and their tasks, without buckets', () => {
    const [list] = taskTree(todo);
    expect([list.name, list.tasks, list.buckets.length, list.buckets[0].name]).toEqual(['Groceries', 1, 1, '']);
  });
  it('a task whose plan was not read still shows', () => {
    const [plan] = taskTree([planner[0]]);
    expect([plan.name, plan.tasks]).toEqual(['Unnamed plan', 1]);
  });
  it('a plan holds one pick per task, and one per part that has no task', () => {
    const [empty, launch] = taskTree(planner);
    expect(empty.picks).toEqual(['p2']);
    expect([...launch.picks].sort()).toEqual(['b2', 't1', 't2', 't3']);
  });
  it('5,000 tasks: quick', () => {
    const many = Array.from({ length: 5000 }, (_, i) => r(`t${i}`, 'PLANNER_TASK', `T${i}`, `Task ${i}`, { planId: 'P1', raw: { bucketId: 'B1' } }));
    const t0 = performance.now();
    expect(taskTree([...planner, ...many])[1].tasks).toBe(5003);
    expect(performance.now() - t0).toBeLessThan(500);
  });
});

describe('taskSelection', () => {
  it('one ticked task goes with its details, its bucket and its plan, and nothing else', () => {
    expect(taskSelection(planner, new Set(['t1'])).sort()).toEqual(['b1', 'd1', 'p1', 't1']);
  });
  it('a ticked empty bucket goes with its plan; a To Do task with checklist, links and list', () => {
    expect(taskSelection(planner, new Set(['b2'])).sort()).toEqual(['b2', 'p1']);
    expect(taskSelection(todo, new Set(['x1'])).sort()).toEqual(['c1', 'k1', 'l1', 'x1']);
  });
  it('a whole plan is every row of it; no tick, no row', () => {
    expect(taskSelection(planner, new Set(taskTree(planner)[1].picks)).sort()).toEqual(['b1', 'b2', 'd1', 'p1', 't1', 't2', 't3']);
    expect(taskSelection(planner, new Set())).toEqual([]);
  });
});

describe('taskPreviewItem', () => {
  it('puts what lies beside a task where the previews look for it', () => {
    const task = taskTree(planner)[1].buckets[1].tasks[0];
    const item = taskPreviewItem(task, 'Launch', { d1: { description: 'Bring slides' } });
    expect(item.metadata!.raw.details.description).toBe('Bring slides');
    expect(item.metadata!.planId).toBe('Launch');
    const milk = taskTree(todo)[0].buckets[0].tasks[0];
    const m = taskPreviewItem(milk, 'Groceries', { c1: { value: [{ displayName: '2%' }] }, k1: { value: [{ webUrl: 'https://a' }] } }).metadata!;
    expect([m.checklist, m.linked]).toEqual([[{ displayName: '2%' }], [{ webUrl: 'https://a' }]]);
  });
});
