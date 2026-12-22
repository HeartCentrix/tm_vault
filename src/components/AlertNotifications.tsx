import { useEffect, useState } from 'react';
import { API } from '../config/api';
import { authService } from '../services/auth';
import { getDataSources, type DataSourceType } from '../services/datasource';
import './AlertNotifications.css';

const levels = ['critical', 'high', 'medium', 'low'] as const;
type Preferences = {
  emailEnabled: boolean;
  slackEnabled: boolean;
  teamsEnabled: boolean;
  recipients: string[];
  alertThresholds: Record<typeof levels[number], boolean>;
};
type Hook = { id: string; channel: 'slack' | 'teams'; name: string };

async function request<T>(tenant: string, path: string, method = 'GET', body?: unknown): Promise<T> {
  const result = await fetch(`${API.BASE_URL}/alerts/${path}?tenantId=${encodeURIComponent(tenant)}`, {
    method,
    ...(body ? { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : {}),
  });
  if (!result.ok) throw new Error(String(result.status));
  return result.status === 204 ? undefined as T : result.json();
}

export default function AlertNotifications() {
  const roles = authService.getCurrentUserStored()?.roles ?? [];
  return roles.some(role => ['SUPER_ADMIN', 'ORG_ADMIN', 'TENANT_ADMIN', 'tenant_admin'].includes(role))
    ? <TenantSelector /> : null;
}

function TenantSelector() {
  const [sources, setSources] = useState<DataSourceType[]>();
  const [selected, setSelected] = useState('');
  const [failed, setFailed] = useState(false);
  const [locked, setLocked] = useState(false);
  useEffect(() => {
    getDataSources().then(rows => setSources([...new Map(rows.map(row => [row.id, row])).values()]))
      .catch(() => setFailed(true));
  }, []);
  const tenant = selected || sources?.[0]?.id;
  return (
    <section className="config-section notification-settings" aria-labelledby="notification-heading">
      <h2 className="section-title" id="notification-heading">Alert notifications</h2>
      <p>Choose who receives new alerts and severity increases. Scheduled reports have separate destinations.</p>
      {failed ? <p role="alert">Could not load tenants.</p> : !sources ? <p>Loading tenants…</p> :
        !tenant ? <p>No assigned tenants.</p> : <>
          <label>Notification tenant
            <select disabled={locked} value={tenant} onChange={event => setSelected(event.target.value)}>
              {sources.map(source => <option key={source.id} value={source.id}>{source.name}</option>)}
            </select>
          </label>
          <TenantAlerts key={tenant} tenant={tenant} setLocked={setLocked} />
        </>}
    </section>
  );
}

function TenantAlerts({ tenant, setLocked }: { tenant: string; setLocked: (value: boolean) => void }) {
  const [prefs, setPrefs] = useState<Preferences>();
  const [emails, setEmails] = useState('');
  const [hooks, setHooks] = useState<Hook[]>([]);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  useEffect(() => {
    let active = true;
    Promise.all([request<Preferences>(tenant, 'notifications/settings'), request<Hook[]>(tenant, 'webhooks')])
      .then(([settings, registered]) => {
        if (!active) return;
        setEmails(settings.recipients.join(', '));
        setHooks(registered);
        setPrefs(settings);
      }).catch(() => { if (active) setFailed(true); });
    return () => { active = false; };
  }, [tenant]);

  async function run(action: () => Promise<void>, success: string, failure: string) {
    setBusy(true);
    setLocked(true);
    setError('');
    setNotice('');
    try {
      await action();
      setNotice(success);
    } catch {
      setError(failure);
    } finally {
      setLocked(false);
      setBusy(false);
    }
  }

  if (failed) return <p role="alert">Could not load alert destinations for this tenant.</p>;
  if (!prefs) return <p role="status">Loading alert settings…</p>;
  return <>
    <fieldset disabled={busy} className="notification-controls">
      <legend>Alert delivery</legend>
      <form onChange={() => setNotice('Unsaved alert settings')} onSubmit={event => {
        event.preventDefault();
        void run(async () => {
          const recipients = emails.split(',').map(email => email.trim()).filter(Boolean);
          const saved = await request<Preferences>(tenant, 'notifications/settings', 'PUT', { ...prefs, recipients });
          setPrefs(saved);
          setEmails(saved.recipients.join(', '));
        }, 'Alert settings saved.', 'Could not save alerts. Check the recipient addresses and try again.');
      }}>
        <div>{levels.map(key => <label key={key}>
          <input type="checkbox" checked={prefs.alertThresholds[key]} onChange={event =>
            setPrefs({ ...prefs, alertThresholds: { ...prefs.alertThresholds, [key]: event.target.checked } })} />
          {key}
        </label>)}</div>
        <div>{(['email', 'slack', 'teams'] as const).map(channel => <label key={channel}>
          <input type="checkbox" checked={prefs[`${channel}Enabled`]} onChange={event =>
            setPrefs({ ...prefs, [`${channel}Enabled`]: event.target.checked })} />
          {channel}
        </label>)}</div>
        <label>Alert recipients
          <input type="email" multiple required={prefs.emailEnabled} value={emails}
            onChange={event => setEmails(event.target.value)} placeholder="Separate addresses with commas" />
        </label>
        <button>Save alert settings</button>
      </form>
      <h3>Alert webhooks</h3>
      <p>Changes here take effect immediately. Enable each channel above to receive alerts.</p>
      {hooks.map(hook => <div key={hook.id}>
        <span>{hook.name} ({hook.channel})</span>
        <button type="button" aria-label={`Test ${hook.name}`} onClick={() => void run(async () => {
          await request(tenant, `webhooks/${hook.id}/test`, 'POST');
        }, 'Webhook accepted the test.', 'Webhook test failed.')}>Test</button>
        <button type="button" aria-label={`Remove ${hook.name}`} onClick={() => {
          if (window.confirm(`Remove ${hook.name} from alert delivery?`)) void run(async () => {
            await request(tenant, `webhooks/${hook.id}`, 'DELETE');
            setHooks(hooks.filter(item => item.id !== hook.id));
          }, 'Webhook removed.', 'Could not remove webhook.');
        }}>Remove</button>
      </div>)}
      <form onSubmit={event => {
        event.preventDefault();
        const form = event.currentTarget;
        const body = Object.fromEntries(new FormData(form));
        void run(async () => {
          const hook = await request<Hook>(tenant, 'webhooks', 'POST', body);
          setHooks([...hooks, hook]);
          form.reset();
        }, 'Webhook added.', 'Could not add webhook. Check the HTTPS address and existing destinations.');
      }}>
        <div>
          <label>Channel<select name="channel"><option value="slack">Slack</option><option value="teams">Teams</option></select></label>
          <label>Webhook name<input name="name" required maxLength={100} /></label>
          <label>Webhook URL<input name="url" type="password" autoComplete="off" required pattern="https://.+" /></label>
          <button>Add webhook</button>
        </div>
      </form>
    </fieldset>
    {notice && <p role="status">{notice}</p>}
    {error && <p role="alert">{error}</p>}
  </>;
}
