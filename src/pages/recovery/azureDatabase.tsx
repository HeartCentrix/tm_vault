import React, { useState, useMemo } from 'react';
import { useSearchParams } from 'react-router-dom';
import { API } from '../../config/api';
import { RecoverySearch } from '../../hooks/useRecoverySearch';
import { useRequest } from '../../hooks/useRequest';
import { type SnapshotItemDetail, SnapshotService, type SnapshotItem } from '../../services/snapshot';
import { type SnapshotMetadata, type DatabaseConfig, type TableRow } from '../../services/snapshotTypes';
import { tableValue } from '../../services/snapshotValues';
import { fmtLocal, parseAsUtc } from '../../utils/datetime';
import { matchesText } from '../../utils/recoverySearch';
import { odFileIcon } from './fileIcons';
import { useSnapshotFiles } from './shared';

// ==================== Power BI Files view ====================
// Power BI workspaces don't fit the five fixed Mail/OneDrive/... tabs —
// they have reports, datasets, dashboards, permissions blobs, etc. The
// Recovery page collapses all that into a single "Files" panel for
// power_bi resources: one flat list pulled from the generic
// /snapshots/{id}/files endpoint.

/**
 * Azure SQL / PostgreSQL Recovery view — 3 tabs matching AFI's layout:
 *   Configuration → structured detail card (Essential / Compute /
 *                   Backup / Networking / HA / Replication).
 *   Schema        → 2-panel. Left: list of databases. Right: schema
 *                   files / folders for the selected database.
 *   Data          → 3-panel. Left: databases tree. Middle: tables.
 *                   Right: row detail (empty state until backups
 *                   capture table-row snapshots).
 *
 * Expected snapshot_item shapes (backup handlers land later; frontend
 * renders empty states cleanly until then):
 *   - AZURE_DB_CONFIG        — one per resource. extra_data.raw holds
 *                              the full server JSON (subscriptionId,
 *                              resourceGroup, serverName, location,
 *                              endpoint, adminLogin, sku, version,
 *                              availabilityZone, timeCreated, pricingTier,
 *                              computeSize, storageGB, backupRetentionDays,
 *                              maintenance, connectivityMethod, firewallRules,
 *                              haEnabled, replicationRole, …).
 *   - AZURE_DB_DATABASE      — one per database. name = db name,
 *                              folder_path empty.
 *   - AZURE_DB_SCHEMA_FILE   — dump / sql files for a database.
 *                              folder_path = db_name.
 *   - AZURE_DB_TABLE         — each table. folder_path = db_name/schema.
 *   - AZURE_DB_ROW           — future: per-row snapshots for the Data tab.
 */
type AzureDbTab = 'configuration' | 'database' | 'schema';

const AZURE_DB_TAB_LABELS: Record<AzureDbTab, string> = {
  configuration: 'Configuration',
  database: 'Database',
  schema: 'Schema',
};

// ── Configuration tab helpers — format fields from the captured JSON.
function databaseConfig(metadata: SnapshotMetadata): DatabaseConfig {
  const config = metadata.raw || metadata;
  return { ...config, location: typeof config.location === 'string' ? config.location : undefined };
}

function AzureDbConfiguration({ raw, snapshotId, itemId }: { raw: DatabaseConfig; snapshotId: string; itemId: string | null }) {
  const query = React.useContext(RecoverySearch);
  const copy = (v: string) => navigator.clipboard?.writeText(v);
  const Row = ({ label, value, copyable, link }: { label: string; value: React.ReactNode; copyable?: string; link?: boolean }) => !matchesText(query, label, value) ? null : (
    <div className="az-db-field">
      <span className="az-db-field-label">{label}</span>
      <span className={`az-db-field-val${link ? ' az-db-link' : ''}`}>
        {value}
        {copyable && (
          <button className="az-db-copy" onClick={() => copy(copyable)} title="Copy">
            <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" style={{ width: 12, height: 12 }}>
              <rect x="4" y="4" width="9" height="9" rx="1.2" />
              <path d="M3 11V3.5A1.5 1.5 0 0 1 4.5 2h7" />
            </svg>
          </button>
        )}
      </span>
    </div>
  );

  const fmtTime = (v?: string) => v ? fmtLocal(v, { year: 'numeric', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) : '';
  // Firewall rules — prefer the new scalar count emitted by the handler;
  // fall back to the array-length of any legacy firewallRules list.
  let fwLabel = '';
  const fwCount = raw.firewallRuleCount ?? raw.firewall_rule_count;
  if (typeof fwCount === 'number') {
    fwLabel = `${fwCount} firewall rules`;
  } else {
    const fw = raw.firewallRules || raw.firewall_rules;
    if (Array.isArray(fw)) fwLabel = `${fw.length} firewall rules`;
    else if (fw) fwLabel = String(fw);
  }

  return (
    <div className="az-db-config">
      <div className="az-db-config-actions">
        {snapshotId && itemId && (
          <a
            className="az-db-action-btn"
            href={API.SNAPSHOTS.ITEM_CONTENT_DOWNLOAD(snapshotId, itemId)}
            target="_blank" rel="noopener noreferrer"
            title="Download raw config JSON"
          >
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" style={{ width: 16, height: 16 }}>
              <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
              <polyline points="7 10 12 15 17 10" />
              <line x1="12" y1="15" x2="12" y2="3" />
            </svg>
          </a>
        )}
      </div>

      {/* Normalise both key shapes — new backups emit snake_case
          (administrator_login, fully_qualified_domain_name, …) and
          older captures may have flat sku/tier strings instead of an
          object. Each field tries camelCase → snake_case → legacy key. */}
      {(() => { return null; })()}
      <section className="az-db-section">
        <h4 className="az-db-section-title">Essential</h4>
        <div className="az-db-grid">
          <Row label="Subscription ID" value={raw.subscriptionId || raw.subscription_id || ''} copyable={raw.subscriptionId || raw.subscription_id} />
          <Row label="Resource Group" value={raw.resourceGroup || raw.resource_group || ''} copyable={raw.resourceGroup || raw.resource_group} link />
          <Row label="Server Name" value={raw.serverName || raw.server_name || raw.name || ''} copyable={raw.serverName || raw.server_name || raw.name} link />
          <Row label="Location" value={raw.location || ''} />
          <Row label="Endpoint" value={raw.fullyQualifiedDomainName || raw.fully_qualified_domain_name || raw.endpoint || ''} copyable={raw.fullyQualifiedDomainName || raw.fully_qualified_domain_name || raw.endpoint} link />
          <Row label="Administrator Login" value={raw.administratorLogin || raw.administrator_login || raw.admin_login || ''} />
          <Row label="Configuration" value={(() => {
            const name = (typeof raw.sku === 'object' ? raw.sku?.name : raw.sku) || '';
            const tier = (typeof raw.sku === 'object' ? raw.sku?.tier : raw.tier) || '';
            if (!name && !tier) return raw.configuration || '';
            return tier ? `${name} (${tier})` : name;
          })()} />
          <Row label={raw.server_type === 'FLEXIBLE' || raw.server_type === 'SINGLE (DEPRECATED)' || raw.engine === 'postgres' ? 'PostgreSQL Version' : 'Version'} value={raw.version || ''} />
          <Row label="Availability Zone" value={raw.availabilityZone || raw.availability_zone || ''} />
          <Row label="Time created" value={fmtTime(raw.timeCreated || raw.time_created || raw.createdAt)} />
        </div>
      </section>

      <div className="az-db-split">
        <section className="az-db-section">
          <h4 className="az-db-section-title">Compute + storage</h4>
          <div className="az-db-grid">
            <Row label="Pricing Tier" value={(typeof raw.sku === 'object' && raw.sku?.tier) || raw.pricing_tier || ''} />
            <Row label="Compute size" value={(typeof raw.sku === 'object' && raw.sku?.name) || raw.compute_size || ''} />
            <Row label="Storage" value={raw.storage?.storageSizeGB ? `${raw.storage.storageSizeGB} GB` : (raw.storage_gb ? `${raw.storage_gb} GB` : '')} />
            <Row label="Storage autogrow" value={raw.storage?.autoGrow || raw.storage_autogrow || ''} />
          </div>
          <h4 className="az-db-section-title" style={{ marginTop: 16 }}>Backup</h4>
          <div className="az-db-grid">
            <Row label="Retention period" value={String(raw.backup?.backupRetentionDays ?? raw.backup_retention_days ?? '')} />
            <Row label="Maintenance" value={
              raw.maintenance?.customWindow
              || raw.maintenance?.configurationName
              || (typeof raw.maintenance === 'string' ? raw.maintenance : '')
              || 'System-managed schedule'
            } />
          </div>
        </section>

        <section className="az-db-section">
          <h4 className="az-db-section-title">Networking</h4>
          <div className="az-db-grid">
            <Row label="Connectivity method" value={raw.network?.publicNetworkAccess === 'Enabled' ? 'Public access (allowed)' : (raw.connectivity_method || raw.network?.publicNetworkAccess || '')} />
            <Row label="Firewall rules" value={fwLabel} />
          </div>
          <h4 className="az-db-section-title" style={{ marginTop: 16 }}>High availability</h4>
          <div className="az-db-grid">
            <Row label="High availability" value={raw.highAvailability?.mode || raw.ha_enabled || 'Disabled'} />
          </div>
          <h4 className="az-db-section-title" style={{ marginTop: 16 }}>Replication</h4>
          <div className="az-db-grid">
            <Row label="Replication role" value={raw.replicationRole || raw.replication_role || 'None'} />
          </div>
        </section>
      </div>
    </div>
  );
}

/**
 * Azure SQL Configuration card — distinct from the Postgres one because
 * SQL exposes a different field set (Pricing tier / Compute+storage /
 * Availability / Backups / Networking / Connections / Authentication /
 * Security). Server-type branching happens in AzureDbView.
 */
function AzureSqlConfiguration({ raw, snapshotId, itemId }: { raw: DatabaseConfig; snapshotId: string; itemId: string | null }) {
  const copy = (v: string) => navigator.clipboard?.writeText(v);
  const Row = ({ label, value, copyable }: { label: string; value: React.ReactNode; copyable?: string }) => (
    <div className="az-db-field">
      <span className="az-db-field-label">{label}</span>
      <span className="az-db-field-val">
        {value || <span className="az-db-muted">—</span>}
        {copyable && (
          <button className="az-db-copy" onClick={() => copy(copyable)} title="Copy">
            <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" style={{ width: 12, height: 12 }}>
              <rect x="4" y="4" width="9" height="9" rx="1.2" />
              <path d="M3 11V3.5A1.5 1.5 0 0 1 4.5 2h7" />
            </svg>
          </button>
        )}
      </span>
    </div>
  );

  const sku = typeof raw.sku === 'object' ? raw.sku : { name: raw.sku };
  const tier = sku.tier || '';
  const skuName = sku.name || '';
  const capacity = sku.capacity;
  const pricingTier = tier && skuName
    ? `${tier} - ${skuName}${capacity ? `, ${capacity} vCore` : ''}`
    : '';
  const maxGb = raw.storage?.storageSizeGB != null ? `${raw.storage.storageSizeGB} GB` : '';
  const identity = raw.identity || {};
  const auth = raw.authentication || {};
  const ledger = raw.ledger || {};
  const replication = raw.replication || {};
  const fwCount = raw.firewallRuleCount ?? (Array.isArray(raw.firewall_rules) ? raw.firewall_rules.length : null);
  const fwLabel = fwCount != null ? `${fwCount} firewall rule${fwCount === 1 ? '' : 's'}` : '';
  const peCount = raw.network?.privateEndpointCount ?? 0;
  const uaidCount = identity.user_assigned_count ?? 0;

  return (
    <div className="az-db-config">
      <div className="az-db-config-actions">
        {snapshotId && itemId && (
          <a
            className="az-db-action-btn"
            href={API.SNAPSHOTS.ITEM_CONTENT_DOWNLOAD(snapshotId, itemId)}
            target="_blank" rel="noopener noreferrer"
            title="Download raw config JSON"
          >
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" style={{ width: 16, height: 16 }}>
              <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
              <polyline points="7 10 12 15 17 10" />
              <line x1="12" y1="15" x2="12" y2="3" />
            </svg>
          </a>
        )}
      </div>

    <div className="az-db-config-card az-db-config-2col">
      <section className="az-db-config-col az-db-config-col-full">
        <h4 className="az-db-section-title">Essential</h4>
        <div className="az-db-grid">
          <Row label="Subscription ID" value={raw.subscription_id || ''} copyable={raw.subscription_id} />
          <Row label="Resource Group" value={raw.resource_group || ''} />
          <Row label="Location" value={raw.location || ''} />
          <Row label="Server name" value={raw.fully_qualified_domain_name || raw.server_name || ''} copyable={raw.fully_qualified_domain_name} />
          <Row label="Pricing tier" value={pricingTier} />
          <Row label="Auto-pause delay" value={raw.auto_pause_delay || 'Disabled'} />
        </div>
      </section>

      <div className="az-db-config-col">
        <section>
          <h4 className="az-db-section-title">Compute + storage</h4>
          <div className="az-db-grid">
            <Row label="Service tier" value={tier} />
            <Row label="Compute tier" value={skuName} />
            <Row label="vCores" value={capacity != null ? `${capacity} vCore` : ''} />
            <Row label="Max storage" value={maxGb} />
            <Row label="Auto-pause delay" value={raw.auto_pause_delay || 'Disabled'} />
          </div>
        </section>

        <section>
          <h4 className="az-db-section-title">Availability</h4>
          <div className="az-db-grid">
            <Row label="Replication" value={String(replication.replica_count ?? 0)} />
            <Row label="Availability Zone" value={raw.availability_zone || ''} />
          </div>
        </section>

        <section>
          <h4 className="az-db-section-title">Backups</h4>
          <div className="az-db-grid">
            <Row label="Storage redundancy" value={raw.backup_storage_redundancy || ''} />
          </div>
        </section>
      </div>

      <div className="az-db-config-col">
        <section>
          <h4 className="az-db-section-title">Networking</h4>
          <div className="az-db-grid">
            <Row label="Public access" value={raw.network?.publicNetworkAccess || ''} />
            <Row label="Firewall rules" value={fwLabel} />
            <Row label="Private access" value={`${peCount} private endpoint connection${peCount === 1 ? '' : 's'}`} />
          </div>
        </section>

        <section>
          <h4 className="az-db-section-title">Connections</h4>
          <div className="az-db-grid">
            <Row label="Primary endpoint" value={raw.fully_qualified_domain_name || ''} copyable={raw.fully_qualified_domain_name} />
          </div>
        </section>

        <section>
          <h4 className="az-db-section-title">Authentication</h4>
          <div className="az-db-grid">
            <Row label="Authentication method" value={auth.method || ''} />
            <Row label="SQL admin" value={auth.sql_admin || ''} />
            <Row label="Entra ID admin" value={auth.entra_admin || ''} />
          </div>
        </section>

        <section>
          <h4 className="az-db-section-title">Security</h4>
          <div className="az-db-grid">
            <Row label="System-assigned identity" value={identity.system_assigned || 'Disabled'} />
            <Row label="User-assigned identities" value={`${uaidCount} identit${uaidCount === 1 ? 'y' : 'ies'}`} />
            <Row label="Primary identity" value={identity.primary_user_assigned || 'Not configured'} />
            <Row label="Ledger database" value={ledger.enabled || 'Disabled'} />
            <Row label="Ledger automatic digest storage" value={ledger.digest_storage || 'Not configured'} />
            <Row label="Always encrypted with secure enclaves" value={raw.secure_enclaves || 'Disabled'} />
          </div>
        </section>
      </div>
    </div>
    </div>
  );
}

/**
 * Database tab body — tree db → schema → tables on the left, paginated
 * row-view with search (op + value on the first column) on the right.
 */
const emptyTable = {
  columns: [] as string[], rows: [] as TableRow[], total: 0, hasMore: false, firstColumn: null,
};

function AzureDbDataTab({
  snapshotId, databases, tableItems, selectedItems, onToggleItem,
}: {
  snapshotId: string;
  databases: string[];
  tableItems: SnapshotItemDetail[];
  selectedItems: Set<string>;
  onToggleItem: (id: string) => void;
}) {
  // Tree state — set of expanded db names and schema keys.
  const [expandedDbs, setExpandedDbs] = useState<Set<string>>(new Set());
  const [expandedSchemas, setExpandedSchemas] = useState<Set<string>>(new Set());
  const [selectedTableId, setSelectedTableId] = useState<string | null>(null);

  // All dbs start collapsed — user expands what they need. Keeps the
  // left rail compact on load, matching the AFI behavior.

  // Build db → schema → tables map from folder_path.
  const tree = useMemo(() => {
    const t: Record<string, Record<string, SnapshotItemDetail[]>> = {};
    for (const it of tableItems) {
      const [db, schema = 'public'] = (it.folderPath || '').split('/');
      if (!db) continue;
      if (!t[db]) t[db] = {};
      if (!t[db][schema]) t[db][schema] = [];
      t[db][schema].push(it);
    }
    // Ensure every discovered db at least shows up even if it has no tables.
    for (const db of databases) if (!t[db]) t[db] = {};
    return t;
  }, [tableItems, databases]);

  // ── Selected table + its row data ──
  const selectedTable = useMemo(
    () => tableItems.find(t => t.id === selectedTableId) || null,
    [tableItems, selectedTableId],
  );

  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState<number>(50);
  // Search input state — default op to "=" so the first option shown
  // in the dropdown matches the state, otherwise `submitSearch` bails
  // out early thinking no operator was chosen.
  const [searchOp, setSearchOp] = useState<'=' | '>' | '<' | '>=' | '<=' | '[]'>('=');
  const [searchVal, setSearchVal] = useState('');
  const [appliedFilter, setAppliedFilter] = useState<{ op: string; val: string } | null>(null);

  // Column-visibility state powering the table Settings modal. Lets the
  // user hide columns from the rendered table and bring them back via
  // the "Add new column" input. Reset whenever the user switches table
  // so a fresh set of columns is shown.
  const [chosenColumns, setVisibleColumns] = useState<string[] | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);

  const selectTable = (id: string) => {
    if (id === selectedTableId) return;
    setSelectedTableId(id);
    setPage(1);
    setSearchOp('=');
    setSearchVal('');
    setAppliedFilter(null);
    setVisibleColumns(null);
    setSettingsOpen(false);
  };

  const request = useMemo(() => selectedTableId && snapshotId
    ? () => SnapshotService.getAzureDbTable(snapshotId, selectedTableId, {
        page, size: pageSize, op: appliedFilter?.op, val: appliedFilter?.val,
      })
    : null, [snapshotId, selectedTableId, page, pageSize, appliedFilter]);
  const { data: result, loading, error: tableError } = useRequest(request);
  const data = result ?? emptyTable;
  const visibleColumns = chosenColumns ?? data.columns;

  // Columns that are hidden right now = present in data but not visible.
  // Used by the Settings modal's "Add new column" input to validate.
  const hiddenColumns = useMemo(
    () => data.columns.filter(c => !visibleColumns.includes(c)),
    [data.columns, visibleColumns],
  );

  const column = selectedTable?.metadata?.columns?.[0];
  const firstCol = data.firstColumn || (typeof column === 'string' ? column : '');
  const totalPages = Math.max(1, Math.ceil(data.total / pageSize));
  const breadcrumb = selectedTable
    ? `${selectedTable.metadata?.database_name || ''} > ${selectedTable.metadata?.schema || 'public'} > ${selectedTable.name}`
    : '';
  const rangeStart = data.total === 0 ? 0 : (page - 1) * pageSize + 1;
  const rangeEnd = Math.min(data.total, page * pageSize);

  // Client-side "look in current page first" — quick visual filter of
  // the already-loaded rows matching the typed value, without a fetch.
  // "[]" now means "any of these values" — tokens split on commas and
  // whitespace.
  const clientMatches = useMemo(() => {
    if (!searchVal || !firstCol || !searchOp) return null;
    const coerce = (x: unknown) => { const n = Number(x); return Number.isNaN(n) ? String(x) : n; };
    const target = coerce(searchVal);
    let targetSet: Array<string | number> = [];
    if (searchOp === '[]') {
      targetSet = searchVal.split(/[\s,]+/).filter(Boolean).map(coerce);
    }
    const filtered = data.rows.filter(r => {
      const v = coerce(tableValue(r, data.columns, firstCol));
      try {
        if (searchOp === '=') return v === target;
        if (searchOp === '>') return v > target;
        if (searchOp === '<') return v < target;
        if (searchOp === '>=') return v >= target;
        if (searchOp === '<=') return v <= target;
        if (searchOp === '[]') {
          return targetSet.includes(v) || targetSet.map(String).includes(String(v));
        }
      } catch { return false; }
      return false;
    });
    return filtered;
  }, [data.rows, data.columns, searchVal, searchOp, firstCol]);

  const submitSearch = () => {
    if (!searchOp || !searchVal) { setAppliedFilter(null); return; }
    // If the current page already has matches, keep them local; otherwise
    // apply the filter server-side (separate call).
    if (clientMatches && clientMatches.length > 0) {
      setAppliedFilter(null);
      return;
    }
    setPage(1);
    setAppliedFilter({ op: searchOp, val: searchVal });
  };

  const clearSearch = () => {
    setSearchOp('=');
    setSearchVal('');
    setAppliedFilter(null);
  };

  const visibleRows = (clientMatches && clientMatches.length > 0 && !appliedFilter)
    ? clientMatches : data.rows;

  // Inline SVG carets supplied by the user — "open" (down-pointing V)
  // appears when the node is expanded; "closed" (right-pointing chevron)
  // appears when collapsed. Matches the AFI icon set exactly.
  const CaretOpen = (
    <svg viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg" style={{ width: 14, height: 14 }} aria-hidden>
      <path d="M7 10L12 15L17 10" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
  const CaretClosed = (
    <svg viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg" style={{ width: 14, height: 14 }} aria-hidden>
      <path d="M10 7L15 12L10 17" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );

  const toggleDb = (db: string) => setExpandedDbs(prev => {
    const n = new Set(prev); if (n.has(db)) n.delete(db); else n.add(db); return n;
  });
  const toggleSchema = (key: string) => setExpandedSchemas(prev => {
    const n = new Set(prev); if (n.has(key)) n.delete(key); else n.add(key); return n;
  });

  // Cascade selection — checking a database/schema row should tick
  // every table beneath it; unchecking should untick the same set.
  // Re-uses onToggleItem so the lifted `selectedItems` Set on the
  // parent stays the single source of truth.
  const tablesUnderDb = (db: string): SnapshotItemDetail[] => {
    const out: SnapshotItemDetail[] = [];
    for (const sch of Object.keys(tree[db] || {})) {
      out.push(...(tree[db][sch] || []));
    }
    return out;
  };
  const tablesUnderSchema = (db: string, schema: string): SnapshotItemDetail[] =>
    (tree[db] && tree[db][schema]) || [];

  const setMany = (items: SnapshotItemDetail[], on: boolean) => {
    for (const t of items) {
      const isOn = selectedItems.has(t.id);
      if (on && !isOn) onToggleItem(t.id);
      else if (!on && isOn) onToggleItem(t.id);
    }
  };

  const dbChecked = (db: string): boolean => {
    const ts = tablesUnderDb(db);
    return ts.length > 0 && ts.every(t => selectedItems.has(t.id));
  };
  const schemaChecked = (db: string, schema: string): boolean => {
    const ts = tablesUnderSchema(db, schema);
    return ts.length > 0 && ts.every(t => selectedItems.has(t.id));
  };

  return (
    <div className="three-panel-layout az-db-data-layout">
      <div className="panel-left">
        <div className="az-db-tree">
          {databases.length === 0 ? (
            <div className="folder-empty"><p>No databases</p></div>
          ) : databases.map(db => {
            const dbOpen = expandedDbs.has(db);
            const schemas = Object.keys(tree[db] || {}).sort();
            return (
              <div key={db} className="az-db-tree-db">
                {/* Entire db row is clickable — click anywhere to toggle.
                    Checkbox click is stopped so it doesn't bubble. */}
                <div
                  className="az-db-tree-row az-db-tree-dbrow"
                  onClick={() => toggleDb(db)}
                  role="button"
                  aria-expanded={dbOpen}
                >
                  <input
                    type="checkbox"
                    className="az-db-tree-check"
                    checked={dbChecked(db)}
                    onClick={e => e.stopPropagation()}
                    onChange={e => setMany(tablesUnderDb(db), e.target.checked)}
                  />
                  <span className="az-db-tree-caret">{dbOpen ? CaretOpen : CaretClosed}</span>
                  <span className="az-db-icon az-db-icon-db" aria-hidden>
                    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" style={{ width: 14, height: 14 }}>
                      <ellipse cx="12" cy="5" rx="9" ry="3" /><path d="M3 5v6a9 3 0 0 0 18 0V5" /><path d="M3 11v6a9 3 0 0 0 18 0v-6" />
                    </svg>
                  </span>
                  <span className="az-db-tree-label">{db}</span>
                </div>
                {dbOpen && schemas.length === 0 && (
                  <div className="az-db-noschemas">No schemas</div>
                )}
                {dbOpen && schemas.map(schema => {
                  const key = `${db}/${schema}`;
                  const schemaOpen = expandedSchemas.has(key);
                  const tablesHere = tree[db][schema] || [];
                  return (
                    <div key={key} className="az-db-tree-schema">
                      <div
                        className="az-db-tree-row az-db-tree-schemarow"
                        onClick={() => toggleSchema(key)}
                        role="button"
                        aria-expanded={schemaOpen}
                      >
                        <input
                          type="checkbox"
                          className="az-db-tree-check"
                          checked={schemaChecked(db, schema)}
                          onClick={e => e.stopPropagation()}
                          onChange={e => setMany(tablesUnderSchema(db, schema), e.target.checked)}
                        />
                        <span className="az-db-tree-caret">{schemaOpen ? CaretOpen : CaretClosed}</span>
                        <span className="az-db-icon az-db-icon-folder" aria-hidden>
                          <svg viewBox="0 0 24 24" fill="currentColor" style={{ width: 13, height: 13 }}>
                            <path d="M3 5a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" />
                          </svg>
                        </span>
                        <span className="az-db-tree-label">{schema}</span>
                      </div>
                      {schemaOpen && tablesHere.length === 0 && (
                        <div className="az-db-noschemas az-db-noschemas-deep">No tables</div>
                      )}
                      {schemaOpen && tablesHere.map(tbl => (
                        <div
                          key={tbl.id}
                          className={`az-db-tree-row az-db-tree-tablerow ${selectedTableId === tbl.id ? 'active' : ''}`}
                          onClick={() => selectTable(tbl.id)}
                        >
                          <input
                            type="checkbox"
                            className="az-db-tree-check"
                            checked={selectedItems.has(tbl.id)}
                            onClick={e => e.stopPropagation()}
                            onChange={() => onToggleItem(tbl.id)}
                          />
                          <span className="az-db-tree-label">{tbl.name}</span>
                        </div>
                      ))}
                    </div>
                  );
                })}
              </div>
            );
          })}
        </div>
      </div>

      <div className="panel-middle az-db-data-main">
        {!selectedTable ? (
          <div className="empty-preview"><p>Select a table to view rows.</p></div>
        ) : (
          <>
            <div className="az-db-header-row">
              <div className="az-db-breadcrumb-new">{breadcrumb}</div>
              <div className="az-db-pager-top">
                <span className="az-db-pager-label">Rows per page:</span>
                <select
                  className="az-db-pager-size"
                  value={pageSize}
                  onChange={e => { setPageSize(Number(e.target.value)); setPage(1); }}
                >
                  <option value={25}>25</option>
                  <option value={50}>50</option>
                  <option value={100}>100</option>
                </select>
                <span className="az-db-pager-range">
                  {rangeStart} – {rangeEnd} of {data.total.toLocaleString()} rows
                </span>
                <div className="az-db-pager-nav">
                  <button disabled={page <= 1} onClick={() => setPage(1)} aria-label="First">⏮</button>
                  <button disabled={page <= 1} onClick={() => setPage(p => Math.max(1, p - 1))} aria-label="Prev">‹</button>
                  <button disabled={page >= totalPages} onClick={() => setPage(p => p + 1)} aria-label="Next">›</button>
                  <button disabled={page >= totalPages} onClick={() => setPage(totalPages)} aria-label="Last">⏭</button>
                </div>
                <button
                  className="az-db-settings-btn"
                  onClick={() => setSettingsOpen(true)}
                  title="Choose columns to show"
                  aria-label="Table settings"
                  type="button"
                >
                  <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                    <circle cx="12" cy="12" r="3" />
                    <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1 0 2.83 2 2 0 0 1-2.83 0l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 0 1-2.83 0 2 2 0 0 1 0-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 0 1 0-2.83 2 2 0 0 1 2.83 0l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 0 1 2.83 0 2 2 0 0 1 0 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z" />
                  </svg>
                </button>
              </div>
            </div>

            <div className="az-db-search-bar">
              <span className="az-db-search-label">Search</span>
              <input
                className="az-db-search-col"
                value={firstCol || '(column)'}
                disabled
                title="Search is applied to the first column"
              />
              <select
                className="az-db-search-op"
                value={searchOp}
                onChange={e => setSearchOp(e.target.value as typeof searchOp)}
              >
                <option value="=">=</option>
                <option value=">">&gt;</option>
                <option value="<">&lt;</option>
                <option value=">=">&gt;=</option>
                <option value="<=">&lt;=</option>
                <option value="[]">[ ]</option>
              </select>
              <div className="az-db-search-field">
                <input
                  className="az-db-search-val"
                  placeholder={searchOp === '[]' ? 'Values (e.g. 2 4 6 or 2,4,6)' : 'Type to search'}
                  value={searchVal}
                  onChange={e => setSearchVal(e.target.value)}
                  onKeyDown={e => { if (e.key === 'Enter') submitSearch(); }}
                />
                <button className="az-db-search-btn" onClick={submitSearch} aria-label="Search" type="button">
                  <svg viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden>
                    <path d="M15.7955 15.8111L21 21M18 10.5C18 14.6421 14.6421 18 10.5 18C6.35786 18 3 14.6421 3 10.5C3 6.35786 6.35786 3 10.5 3C14.6421 3 18 6.35786 18 10.5Z" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
                  </svg>
                </button>
              </div>
              {(appliedFilter || (clientMatches && clientMatches.length > 0)) && (
                <button className="az-db-search-clear" onClick={clearSearch}>Clear</button>
              )}
            </div>

            <div className="az-db-table-wrap">
              {loading ? (
                <div className="loading-container"><div className="spinner" /><p>Loading rows…</p></div>
              ) : visibleRows.length === 0 ? (
                <div className="empty-state"><p>No rows.</p></div>
              ) : (
                <table className="az-db-data-table">
                  <thead>
                    <tr>
                      {visibleColumns.map(c => {
                        // `firstCol` is the PK/primary column the backend
                        // returned; keep the key badge on it even when
                        // the user hides earlier columns via Settings.
                        const isPk = c === firstCol;
                        return (
                          <th key={c}>
                            {c}
                            {isPk && (
                              <span className="az-db-col-pk" aria-hidden title="Primary column (searchable)">
                                <svg viewBox="0 0 24 24" xmlns="http://www.w3.org/2000/svg" fill="currentColor" aria-hidden>
                                  <path d="M11.852,5.78189 C13.6093,4.02453 16.4586,4.02453 18.2159,5.78189 C19.9733,7.53925 19.9733,10.3885 18.2159,12.1459 C16.8717,13.49 14.8868,13.8075 13.2397,13.0923 C12.9957,12.9863 12.7116,12.9136 12.4028,12.9136 L11.0413,12.9136 C10.3509,12.9136 9.79129,13.4733 9.7913,14.1636 L9.7913,15.742 L8.21287,15.742 C7.52251,15.742 6.96287,16.3017 6.96287,16.992 L6.96287,18.5705 L4.72023,18.5705 L4.72023,17.1563 L10.0756,11.8009 C10.62,11.2565 10.7551,10.5046 10.6254,9.8695 C10.3325,8.43555 10.7426,6.89123 11.852,5.78189 Z M19.6301,4.36768 C17.0917,1.82927 12.9761,1.82927 10.4377,4.36768 C8.83366,5.97176 8.24428,8.20575 8.66584,10.2697 C8.67902,10.3343 8.66399,10.3813 8.66021,10.3878 L3.15957,15.8885 C2.87827,16.1698 2.72023,16.5513 2.72023,16.9492 L2.72023,19.5605 C2.72023,20.1182 3.17239,20.5705 3.7301,20.5705 L7.71287,20.5705 C8.40322,20.5705 8.96287,20.0108 8.96287,19.3205 L8.96287,17.742 L10.5413,17.742 C11.2317,17.742 11.7913,17.1824 11.7913,16.492 L11.7913,14.9136 L12.4015,14.9136 C12.4035,14.9138 12.4173,14.9156 12.4431,14.9268 C14.8181,15.958 17.6858,15.5044 19.6301,13.5601 C22.1685,11.0217 22.1685,6.90609 19.6301,4.36768 Z M14.6804,9.31743 C15.2662,9.90321 16.2159,9.90321 16.8017,9.31743 C17.3875,8.73164 17.3875,7.78189 16.8017,7.19611 C16.2159,6.61032 15.2662,6.61032 14.6804,7.19611 C14.0946,7.78189 14.0946,8.73164 14.6804,9.31743 Z" />
                                </svg>
                              </span>
                            )}
                          </th>
                        );
                      })}
                    </tr>
                  </thead>
                  <tbody>
                    {visibleRows.map((r, i) => (
                      <tr key={i}>
                        {visibleColumns.map(c => {
                          // Backend returns rows as arrays aligned with
                          // data.columns (`rows: [[1, "Ada", ...], ...]`).
                          // Use the original column index so hiding a
                          // column doesn't shift other cells. Fall back
                          // to an object lookup for legacy dict rows.
                          const v = tableValue(r, data.columns, c);
                          return <td key={c} title={String(v ?? '')}>{v === null || v === undefined ? '' : String(v)}</td>;
                        })}
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>
          </>
        )}
      </div>

      {tableError && <p role="alert">Could not load table rows.</p>}
      {settingsOpen && <ColumnSettingsModal
        key={JSON.stringify(visibleColumns)}
        onClose={() => setSettingsOpen(false)}
        allColumns={data.columns}
        visibleColumns={visibleColumns}
        hiddenColumns={hiddenColumns}
        primaryColumn={firstCol}
        onSave={next => setVisibleColumns(next)}
      />}
    </div>
  );
}

/**
 * Modal for choosing which columns are rendered on the Database tab's
 * data table. Follows the design in azure/table_setting.png:
 *   • title, × close
 *   • one row per currently-visible column with a trash icon (lid opens
 *     on hover); the PK column renders the key badge next to its name
 *   • "Add new column" input at the bottom — type a previously-removed
 *     column name + Enter (or the + button) to bring it back
 *   • Cancel / Save buttons. Clicking outside also closes (as cancel).
 *   • Clicking a trash icon does NOT close the modal.
 */
function ColumnSettingsModal({
  onClose, allColumns, visibleColumns, hiddenColumns, primaryColumn, onSave,
}: {
  onClose: () => void;
  allColumns: string[];
  visibleColumns: string[];
  hiddenColumns: string[];
  primaryColumn: string;
  onSave: (next: string[]) => void;
}) {
  const [pending, setPending] = useState<string[]>(visibleColumns);
  const [addText, setAddText] = useState('');
  const [addError, setAddError] = useState<string | null>(null);

  const handleDelete = (c: string) => {
    // Don't let the user remove the primary column — the backend search
    // is anchored to it, and the key icon badge still points there.
    if (c === primaryColumn) return;
    setPending(prev => prev.filter(x => x !== c));
  };

  const handleAdd = () => {
    const target = addText.trim();
    if (!target) return;
    if (pending.includes(target)) {
      setAddError(`${target} is already shown`);
      return;
    }
    if (!allColumns.includes(target)) {
      setAddError(`${target} isn't a column in this table`);
      return;
    }
    // Restore in the table's original column order so the restored
    // cell lines up with the right data position.
    const next = allColumns.filter(c => pending.includes(c) || c === target);
    setPending(next);
    setAddText('');
    setAddError(null);
  };

  const handleSave = () => {
    onSave(pending);
    onClose();
  };

  return (
    <div className="col-settings-overlay" onClick={onClose} role="presentation">
      <div className="col-settings-modal" onClick={e => e.stopPropagation()} role="dialog" aria-modal="true">
        <div className="col-settings-header">
          <h3>Choose columns to show in the table</h3>
          <button className="col-settings-x" onClick={onClose} aria-label="Close">×</button>
        </div>

        <div className="col-settings-body">
          {pending.map(c => {
            const isPk = c === primaryColumn;
            return (
              <div key={c} className="col-settings-row">
                <span className="col-settings-name">
                  {c}
                  {isPk && (
                    <span className="col-settings-key" aria-hidden title="Primary column">
                      <svg viewBox="0 0 24 24" xmlns="http://www.w3.org/2000/svg" fill="currentColor">
                        <path d="M11.852,5.78189 C13.6093,4.02453 16.4586,4.02453 18.2159,5.78189 C19.9733,7.53925 19.9733,10.3885 18.2159,12.1459 C16.8717,13.49 14.8868,13.8075 13.2397,13.0923 C12.9957,12.9863 12.7116,12.9136 12.4028,12.9136 L11.0413,12.9136 C10.3509,12.9136 9.79129,13.4733 9.7913,14.1636 L9.7913,15.742 L8.21287,15.742 C7.52251,15.742 6.96287,16.3017 6.96287,16.992 L6.96287,18.5705 L4.72023,18.5705 L4.72023,17.1563 L10.0756,11.8009 C10.62,11.2565 10.7551,10.5046 10.6254,9.8695 C10.3325,8.43555 10.7426,6.89123 11.852,5.78189 Z M19.6301,4.36768 C17.0917,1.82927 12.9761,1.82927 10.4377,4.36768 C8.83366,5.97176 8.24428,8.20575 8.66584,10.2697 C8.67902,10.3343 8.66399,10.3813 8.66021,10.3878 L3.15957,15.8885 C2.87827,16.1698 2.72023,16.5513 2.72023,16.9492 L2.72023,19.5605 C2.72023,20.1182 3.17239,20.5705 3.7301,20.5705 L7.71287,20.5705 C8.40322,20.5705 8.96287,20.0108 8.96287,19.3205 L8.96287,17.742 L10.5413,17.742 C11.2317,17.742 11.7913,17.1824 11.7913,16.492 L11.7913,14.9136 L12.4015,14.9136 C12.4035,14.9138 12.4173,14.9156 12.4431,14.9268 C14.8181,15.958 17.6858,15.5044 19.6301,13.5601 C22.1685,11.0217 22.1685,6.90609 19.6301,4.36768 Z M14.6804,9.31743 C15.2662,9.90321 16.2159,9.90321 16.8017,9.31743 C17.3875,8.73164 17.3875,7.78189 16.8017,7.19611 C16.2159,6.61032 15.2662,6.61032 14.6804,7.19611 C14.0946,7.78189 14.0946,8.73164 14.6804,9.31743 Z" />
                      </svg>
                    </span>
                  )}
                </span>
                <button
                  type="button"
                  className="col-settings-del"
                  onClick={() => handleDelete(c)}
                  title={isPk ? 'Primary column cannot be hidden' : `Hide ${c}`}
                  disabled={isPk}
                  aria-label={`Hide ${c}`}
                >
                  <svg viewBox="0 0 24 24" width="18" height="18" fill="none" xmlns="http://www.w3.org/2000/svg">
                    {/* lid + handle grouped so CSS can tilt them on :hover */}
                    <g className="col-settings-del-lid">
                      <path d="M4 7H20" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
                      <path d="M9 5C9 3.89543 9.89543 3 11 3H13C14.1046 3 15 3.89543 15 5V7H9V5Z" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
                    </g>
                    <path d="M10 12V17" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
                    <path d="M14 12V17" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
                    <path d="M6 10V18C6 19.6569 7.34315 21 9 21H15C16.6569 21 18 19.6569 18 18V10" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
                  </svg>
                </button>
              </div>
            );
          })}

          <div className="col-settings-add-wrap">
            <input
              type="text"
              className="col-settings-add"
              placeholder="Add new column"
              value={addText}
              onChange={e => { setAddText(e.target.value); setAddError(null); }}
              onKeyDown={e => { if (e.key === 'Enter') handleAdd(); }}
              list="col-settings-hidden"
            />
            <datalist id="col-settings-hidden">
              {hiddenColumns.map(c => <option key={c} value={c} />)}
            </datalist>
          </div>
          {addError && <div className="col-settings-add-error">{addError}</div>}
        </div>

        <div className="col-settings-footer">
          <button type="button" className="col-settings-cancel" onClick={onClose}>Cancel</button>
          <button type="button" className="col-settings-save" onClick={handleSave}>Save</button>
        </div>
      </div>
    </div>
  );
}

export function AzureDbView({
  resourceId, snapshots, selectedItems, onToggleItem, onSelectAll, overrideSnapshotId,
}: {
  resourceId: string;
  snapshots: SnapshotItem[];
  selectedItems: Set<string>;
  onToggleItem: (id: string) => void;
  onSelectAll: (ids: string[], checked: boolean) => void;
  overrideSnapshotId?: string;
}) {
  // Sync the active tab to the URL (?tab=configuration|database|schema)
  // so the main Recovery page can decide — per-tab — whether to show
  // the global search input. Also makes the URL shareable / refresh-
  // stable, matching M365's behavior.
  const [searchParams, setSearchParams] = useSearchParams();
  const urlTab = (searchParams.get('tab') || '') as AzureDbTab;
  const activeTab: AzureDbTab =
    urlTab === 'database' || urlTab === 'schema' || urlTab === 'configuration'
      ? urlTab
      : 'configuration';
  const setActiveTab = (tab: AzureDbTab) => {
    const next = new URLSearchParams(searchParams);
    next.set('tab', tab);
    setSearchParams(next, { replace: true });
  };

  // If the parent-provided version picker has a value we honour it;
  // otherwise fall back to the newest COMPLETED snapshot for this resource.
  const latestSnapshot = useMemo(() => {
    const completed = snapshots
      .filter(s => s.resourceId === resourceId && s.status === 'COMPLETED')
      .sort((a, b) => {
        const ta = parseAsUtc(a.createdAt)?.getTime() ?? 0;
        const tb = parseAsUtc(b.createdAt)?.getTime() ?? 0;
        return tb - ta;
      });
    if (overrideSnapshotId) {
      const picked = completed.find(s => s.id === overrideSnapshotId);
      if (picked) return picked;
    }
    return completed[0] || null;
  }, [snapshots, resourceId, overrideSnapshotId]);

  const { items, loading } = useSnapshotFiles(latestSnapshot?.id);

  // ── Bucket items by item_type for fast access across tabs.
  const configItem = useMemo(
    () => items.find(i => {
      const t = (i.itemType || '').toUpperCase();
      return t === 'AZURE_DB_CONFIG' || t.endsWith('_CONFIG') || t.endsWith('_CONFIGURATION');
    }) || null,
    [items],
  );
  const dbItems = useMemo(
    () => items.filter(i => (i.itemType || '').toUpperCase() === 'AZURE_DB_DATABASE'),
    [items],
  );
  const schemaFiles = useMemo(
    () => items.filter(i => {
      const t = (i.itemType || '').toUpperCase();
      return t === 'AZURE_DB_SCHEMA_FILE' || t.endsWith('_SCHEMA') || t.endsWith('_DUMP') || t.endsWith('_DDL');
    }),
    [items],
  );
  const tableItems = useMemo(
    () => items.filter(i => (i.itemType || '').toUpperCase() === 'AZURE_DB_TABLE'),
    [items],
  );

  // Derive the database list used by Schema + Data left rails. Prefer
  // AZURE_DB_DATABASE rows; fall back to unique folder_path prefixes.
  const databases: string[] = useMemo(() => {
    if (dbItems.length > 0) return dbItems.map(d => d.name || '').filter(Boolean).sort();
    const names = new Set<string>();
    for (const it of [...schemaFiles, ...tableItems]) {
      const fp = (it.folderPath || '').split('/')[0];
      if (fp) names.add(fp);
    }
    return Array.from(names).sort();
  }, [dbItems, schemaFiles, tableItems]);

  // Schema tab state
  const [requestedDb, setSchemaSelectedDb] = useState<string | null>(null);
  const schemaSelectedDb = requestedDb && databases.includes(requestedDb) ? requestedDb : databases[0];

  // Build an N-level deep tree for the selected db. folder_path values
  // like "testdb/sql/public/Tables" yield nested nodes under sql →
  // public → Tables with the file (`customers`, `orders`, …) at the
  // leaf. Matches AFI's schema layout where tables, sequences, views
  // and role grants each live in their own nested folder.
  type SchemaNode = { name: string; children: Record<string, SchemaNode>; files: SnapshotItemDetail[] };
  const schemaTree: SchemaNode = useMemo(() => {
    const root: SchemaNode = { name: '', children: {}, files: [] };
    if (!schemaSelectedDb) return root;
    for (const f of schemaFiles) {
      const parts = (f.folderPath || '').split('/').filter(Boolean);
      if (parts[0] !== schemaSelectedDb) continue;
      let cur = root;
      for (const seg of parts.slice(1)) {
        if (!cur.children[seg]) cur.children[seg] = { name: seg, children: {}, files: [] };
        cur = cur.children[seg];
      }
      cur.files.push(f);
    }
    return root;
  }, [schemaFiles, schemaSelectedDb]);

  const [expandedSchemaFolders, setExpandedSchemaFolders] = useState<Set<string>>(new Set());

  const renderSchemaNode = (node: SchemaNode, path: string, depth: number): React.ReactNode[] => {
    const out: React.ReactNode[] = [];
    const folderKeys = Object.keys(node.children).sort();
    for (const key of folderKeys) {
      const child = node.children[key];
      const fullPath = path ? `${path}/${key}` : key;
      const expanded = expandedSchemaFolders.has(fullPath);
      const descendantFiles: SnapshotItemDetail[] = [];
      const collect = (n: SchemaNode) => {
        descendantFiles.push(...n.files);
        Object.values(n.children).forEach(collect);
      };
      collect(child);
      out.push(
        <div
          key={`folder-${fullPath}`}
          className="od-row od-row-folder az-db-schema-row az-db-schema-folder"
          style={{ paddingLeft: 8 + depth * 20 }}
          onClick={() => setExpandedSchemaFolders(prev => {
            const next = new Set(prev);
            if (next.has(fullPath)) next.delete(fullPath); else next.add(fullPath);
            return next;
          })}
        >
          <div className="od-td od-td-check" onClick={e => e.stopPropagation()}>
            <input
              type="checkbox"
              checked={descendantFiles.length > 0 && descendantFiles.every(c => selectedItems.has(c.id))}
              onChange={() => {
                const allOn = descendantFiles.every(c => selectedItems.has(c.id));
                descendantFiles.forEach(c => {
                  if (allOn === selectedItems.has(c.id)) onToggleItem(c.id);
                });
              }}
            />
          </div>
          <div className="od-td">
            <span className="od-row-icon az-db-folder-caret" aria-hidden>
              <svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" strokeWidth="2.2"
                   style={{ transform: expanded ? 'rotate(90deg)' : 'rotate(0deg)', transition: 'transform .12s' }}>
                <polyline points="9 6 15 12 9 18" />
              </svg>
            </span>
            <span className="od-row-icon" aria-hidden>
              <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.8">
                <path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7z" />
              </svg>
            </span>
            <span className="od-row-name">{key}</span>
          </div>
        </div>
      );
      if (expanded) {
        out.push(...renderSchemaNode(child, fullPath, depth + 1));
      }
    }
    for (const f of node.files) {
      const hasBlob = !!f.blobPath;
      out.push(
        <div key={f.id} className="od-row od-row-file az-db-schema-row"
             style={{ paddingLeft: 8 + depth * 20 }}>
          <div className="od-td od-td-check" onClick={e => e.stopPropagation()}>
            <input type="checkbox" checked={selectedItems.has(f.id)} onChange={() => onToggleItem(f.id)} />
          </div>
          <div className="od-td">
            {hasBlob && latestSnapshot ? (
              <a
                className="od-row-link"
                href={API.SNAPSHOTS.ITEM_CONTENT_DOWNLOAD(latestSnapshot.id, f.id)}
                download={f.name || undefined}
                target="_blank" rel="noopener noreferrer"
              >
                <span className="od-row-icon" aria-hidden>{odFileIcon(f.name || '')}</span>
                <span className="od-row-name">{f.name}</span>
              </a>
            ) : (
              <>
                <span className="od-row-icon" aria-hidden>{odFileIcon(f.name || '')}</span>
                <span className="od-row-name">{f.name}</span>
              </>
            )}
          </div>
        </div>
      );
    }
    return out;
  };

  return (
    <>
      <div className="content-type-tabs">
        {(['configuration', 'database', 'schema'] as AzureDbTab[]).map(tab => (
          <button
            key={tab}
            className={`content-tab ${activeTab === tab ? 'active' : ''}`}
            onClick={() => setActiveTab(tab)}
          >
            {AZURE_DB_TAB_LABELS[tab]}
          </button>
        ))}
      </div>

      {activeTab === 'configuration' ? (
        !latestSnapshot ? (
          <div className="pbi-empty"><p>No completed backup for this database yet.</p></div>
        ) : loading ? (
          <div className="loading-container"><div className="spinner" /><p>Loading configuration…</p></div>
        ) : !configItem ? (
          <div className="pbi-empty"><p>No configuration captured in this snapshot.</p></div>
        ) : (configItem.metadata?.server_type === 'AZURE_SQL' || configItem.metadata?.raw?.server_type === 'AZURE_SQL') ? (
          <AzureSqlConfiguration
            raw={databaseConfig(configItem.metadata || {})}
            snapshotId={latestSnapshot.id}
            itemId={configItem.id}
          />
        ) : (
          <AzureDbConfiguration
            raw={databaseConfig(configItem.metadata || {})}
            snapshotId={latestSnapshot.id}
            itemId={configItem.id}
          />
        )
      ) : activeTab === 'schema' ? (
        <div className="three-panel-layout">
          <div className="panel-left">
            <div className="folder-list">
              {databases.length === 0 ? (
                <div className="folder-empty"><p>No databases</p></div>
              ) : (
                databases.map(db => (
                  <button
                    key={db}
                    className={`folder-item az-db-row ${schemaSelectedDb === db ? 'active' : ''}`}
                    onClick={() => { if (db !== schemaSelectedDb) setExpandedSchemaFolders(new Set()); setSchemaSelectedDb(db); }}
                  >
                    {/* No checkbox on the Schema left rail — selection
                        happens in the middle-panel folder tree. Left
                        rail is just a database picker. */}
                    <span className="az-db-icon" aria-hidden>
                      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" style={{ width: 16, height: 16 }}>
                        <ellipse cx="12" cy="5" rx="9" ry="3" /><path d="M3 5v6a9 3 0 0 0 18 0V5" /><path d="M3 11v6a9 3 0 0 0 18 0v-6" />
                      </svg>
                    </span>
                    <span className="folder-name">{db}</span>
                  </button>
                ))
              )}
            </div>
          </div>
          <div className="panel-middle" style={{ flex: 1 }}>
            {!schemaSelectedDb ? (
              <div className="empty-preview"><p>Select a database</p></div>
            ) : (
              <>
                <div className="az-db-breadcrumb">{schemaSelectedDb}</div>
                <div className="od-table">
                  <div className="od-table-head"><div className="od-th az-db-th-check" /><div className="od-th">Name</div></div>
                  <div className="od-table-body">
                    {(Object.keys(schemaTree.children).length === 0 && schemaTree.files.length === 0) ? (
                      <div className="empty-state"><p>No schema files captured for this database.</p></div>
                    ) : (
                      renderSchemaNode(schemaTree, '', 0)
                    )}
                  </div>
                </div>
              </>
            )}
          </div>
        </div>
      ) : (
        /* Database tab — tree left rail (db → schema → tables) +
           full-width middle data pane with search + pagination. */
        <AzureDbDataTab
          key={latestSnapshot?.id}
          snapshotId={latestSnapshot?.id || ''}
          databases={databases}
          tableItems={tableItems}
          selectedItems={selectedItems}
          onToggleItem={onToggleItem}
        />
      )}
      {/* Suppress unused lint for onSelectAll — reserved for future
          multi-select export once Data / Schema have more actions. */}
      {(() => { void onSelectAll; return null; })()}
    </>
  );
}
