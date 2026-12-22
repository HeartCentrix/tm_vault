import { useMemo, useState } from 'react';
import type { BatchChildResource, ProviderError } from '../services/activity';
import { rollupParentStatus } from '../utils/activityGlyphs';
import { collectExclusions, leftOut, recordText, SIDE_LABEL, statusLine, totalsLabel, type Exclusion } from '../utils/notBackedUp';
import { plural } from '../utils/activityLabels';

const FIRST = 3;
const PAGE = 50;   // as the drilldown's own resource list

const RECORDS = 20;   // as many as one backup keeps

/** Microsoft's answers in full for support; closed. On screen only what identifies them: the rest is in the copied text. */
function TechnicalDetails({ records }: { records: ProviderError[] }) {
  return (
    <details className="mini-tech">
      <summary>Technical details</summary>
      <p>Answers Microsoft gave in this backup that belong to these items or have the same status and code.</p>
      {records.slice(0, RECORDS).map((e) => <Answer key={e.id} record={e} />)}
      {records.length > RECORDS && <p>{RECORDS} of {records.length.toLocaleString()} answers shown.</p>}
    </details>
  );
}

function Answer({ record: e }: { record: ProviderError }) {
  const [copied, setCopied] = useState('');
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(recordText(e));
      setCopied('Copied');
    } catch {   // no permission, or not a secure page
      setCopied('Could not copy');
    }
  };
  const rows = [
    ['Answer', [e.status && `HTTP ${e.status}`, e.code].filter(Boolean).join(' ')],
    ['Inner errors', (e.inner ?? []).map((i) => i.code || i.type).filter(Boolean).join(' → ')],
    ['Request id', e.headers?.['request-id']],
    ['Client request id', e.headers?.['client-request-id']],
    ['Time', e.at && new Date(e.at).toLocaleString()],
    ['Request', [e.request?.method, e.request?.route].filter(Boolean).join(' ')],
    ['Stage', e.request?.stage],
    ['Attempt', e.attempt],
  ].filter(([, value]) => value);
  return (
    <div className="mini-tech-answer">
      <dl>{rows.map(([name, value]) => <div key={name}><dt>{name}</dt><dd>{value}</dd></div>)}</dl>
      <button type="button" className="mini-show-more-link" onClick={copy}>Copy for support</button>
      <span role="status">{copied}</span>
      {!!e.mask?.length && <p>The copied text is the whole record. Microsoft&apos;s own words in it can contain names or addresses.</p>}
    </div>
  );
}

function Cause({ group: g }: { group: Exclusion }) {
  const [visible, setVisible] = useState(FIRST);
  const total = g.examples.length;
  const left = total - visible;
  // The button stays once all are shown: removing it would drop keyboard focus.
  const more = left > PAGE ? `Show ${PAGE} more` : left > 0 ? `Show all ${total.toLocaleString()}` : 'Show fewer';
  return (
    <li className="mini-cause">
      {leftOut([g]).length > 0 && <><span className={`mini-tag ${g.side === 'owed' ? 'is-owed' : 'is-incremental'}`}>{SIDE_LABEL[g.side]}</span>{' '}</>}
      <strong>{plural(g.count, g.unit)}{g.items ? `, ${plural(g.items, 'item')}` : ''}</strong>
      <p>{g.text}</p>
      {g.action && <p><strong>What you can do:</strong> {g.action}</p>}
      {g.answer && <p className="mini-cause-answer">{g.answer}</p>}
      {!!g.records?.length && <TechnicalDetails records={g.records} />}
      {total > 0 && <ul>{g.examples.slice(0, visible).map((x, i) => <li key={i}>{x}</li>)}</ul>}
      {total > FIRST && (
        <p>
          <button type="button" className="mini-show-more-link" aria-label={`${more}: ${g.text}`}
            onClick={() => setVisible(left > 0 ? visible + PAGE : FIRST)}>{more}</button>
          {Math.min(visible, total).toLocaleString()} of {total.toLocaleString()} shown
        </p>
      )}
      {g.unnamed > 0 && <p className="mini-cause-answer">{g.unnamed.toLocaleString()} more are counted but not named by the backup.</p>}
    </li>
  );
}

function CauseList({ title, groups, open }: { title: string; groups: Exclusion[]; open?: boolean }) {
  if (!groups.length) return null;
  return (
    <details className="mini-gaps" open={open}>
      <summary>{title}: {totalsLabel(groups)}</summary>
      <ul className="mini-causes">
        {groups.map((g) => <Cause key={[g.side, g.text, g.answer, g.unit].join('|')} group={g} />)}
      </ul>
    </details>
  );
}

/** What a run or one workload did not back up, and why; then, apart and without blame, what was never a file or is gone. */
export function NotBackedUp({ groups, status, open }: { groups: Exclusion[]; status?: string; open?: boolean }) {
  const missing = leftOut(groups);
  return (
    <>
      {missing.length > 0 && <div className="mini-reason is-note">{statusLine(status)}</div>}
      <CauseList title="Not backed up, and why" groups={missing} open={open} />
      <CauseList title={SIDE_LABEL.link} groups={groups.filter((g) => g.side === 'link')} open={open} />
      <CauseList title={SIDE_LABEL.none} groups={groups.filter((g) => g.side === 'none')} open={open} />
    </>
  );
}

/** On top of a run of several users: one row per cause over all of them. A single one says it on its own rows. */
export function RunExclusions({ resources }: { resources: BatchChildResource[] }) {
  const groups = useMemo(() => (resources.length > 1 ? collectExclusions(resources) : []), [resources]);
  if (!groups.length) return null;
  const rows = resources.flatMap((p) => (p.children?.length ? p.children : [p]));
  return <div className="mini-run-causes"><NotBackedUp groups={groups} status={rollupParentStatus(undefined, rows)} /></div>;
}
