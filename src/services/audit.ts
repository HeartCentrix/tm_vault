import { apiError } from './apiError';
import { API } from '../config/api';

export interface AuditItem {
  id: string;
  date: string;
  actor: string;
  actor_email?: string;
  actorId?: string;
  operation: string;
  adminOperation?: string;
  tenantId?: string;
  outcome?: string;
  jobId?: string;
  snapshotId?: string;
  recoveryMode?: string;
  providerMayContinue?: boolean;
  object: string;
  object_type?: string;
  actor_ip?: string;
  actor_location?: string;
  details?: string;
  enrichment?: Record<string, unknown> & { sla_policy?: string; last_backup_at?: string };
  risk_signals?: Record<string, unknown>;
  risk_score?: number;
  risk_level?: string;
}

export interface AuditListParams {
  startDate?: string;
  endDate?: string;
  actorType?: string;
  action?: string;
  resourceId?: string;
  retentionRunId?: string;
  page?: number;
  size?: number;
}

export interface AuditListResponse {
  items: AuditItem[];
  total: number;
  page: number;
  size: number;
  has_more: boolean;
}

export interface AuditDetailsResponse extends AuditItem {
  additional_info?: Record<string, unknown>;
}

export interface RiskSignalItem extends AuditItem {
  risk_signals: Record<string, unknown>;
  risk_score: number;
  risk_level: string;
}

export interface RiskSignalParams {
  startDate?: string;
  endDate?: string;
  riskLevel?: string;
  minRiskScore?: number;
  page?: number;
  size?: number;
  /** Server-side ordering — must match pagination, so never sort client-side. */
  sort?: 'date' | 'risk_score';
  order?: 'asc' | 'desc';
}

export interface RiskSignalResponse {
  items: RiskSignalItem[];
  total: number;
  page: number;
  size: number;
  has_more: boolean;
}

// Map backend audit event to frontend expected format
function mapAuditEvent(event: AuditEvent): AuditItem {
  const details = event.details || {};
  const enrichment = details.enrichment || {};
  const riskSignals = details.risk_signals || null;

  return {
    id: event.id,
    date: event.occurred_at,
    actor: event.actor_type || 'UNKNOWN',
    actorId: event.actor_id || undefined,
    actor_email: event.actor_email,
    operation: event.action,
    adminOperation: typeof details.admin_change?.operation === 'string' ? details.admin_change.operation : undefined,
    tenantId: event.tenant_id,
    outcome: event.outcome,
    jobId: event.job_id,
    snapshotId: event.snapshot_id,
    recoveryMode: typeof details.azure_restore_mode === 'string' ? details.azure_restore_mode : undefined,
    providerMayContinue: details.provider_may_continue === true,
    object: event.resource_name || event.resource_type || 'N/A',
    object_type: event.resource_type,
    details: event.details ? JSON.stringify(event.details) : undefined,
    enrichment: Object.keys(enrichment).length > 0 ? enrichment : undefined,
    risk_signals: riskSignals || undefined,
    risk_score: riskSignals?.risk_score,
    risk_level: riskSignals?.risk_level,
  };
}

export async function getAudits(params?: AuditListParams, signal?: AbortSignal): Promise<AuditListResponse> {
  let url = API.AUDIT.LIST;
  const queryParams = new URLSearchParams();

  if (params?.startDate) queryParams.append('from_date', params.startDate);
  if (params?.endDate) queryParams.append('to_date', params.endDate);
  if (params?.actorType) queryParams.append('actorType', params.actorType);
  if (params?.action) queryParams.append('action', params.action);
  if (params?.resourceId) queryParams.append('resourceId', params.resourceId);
  if (params?.retentionRunId) queryParams.append('retentionRunId', params.retentionRunId);
  if (params?.page) queryParams.append('page', params.page.toString());
  if (params?.size) queryParams.append('size', params.size.toString());

  const queryString = queryParams.toString();
  if (queryString) url += `?${queryString}`;

  const res = await fetch(url, signal ? { signal } : undefined);
  if (!res.ok) throw await apiError(res, 'Failed to fetch audits');
  const data = await res.json();

  return {
    items: (data.items || []).map(mapAuditEvent),
    total: data.total || 0,
    page: data.page || 1,
    size: data.size || 50,
    has_more: data.page < data.pages,
  };
}

export async function getAuditDetails(id: string): Promise<AuditDetailsResponse> {
  const res = await fetch(API.AUDIT.DETAILS(id));
  if (!res.ok) throw await apiError(res, 'Failed to fetch audit details');
  const event = await res.json();
  return mapAuditEvent(event);
}

export async function getRiskSignals(params?: RiskSignalParams, signal?: AbortSignal): Promise<RiskSignalResponse> {
  let url = `${API.AUDIT.LIST.replace('/events', '')}/risk-signals`;
  const queryParams = new URLSearchParams();

  if (params?.startDate) queryParams.append('from_date', params.startDate);
  if (params?.endDate) queryParams.append('to_date', params.endDate);
  if (params?.riskLevel) queryParams.append('risk_level', params.riskLevel);
  if (params?.minRiskScore) queryParams.append('min_risk_score', params.minRiskScore.toString());
  if (params?.page) queryParams.append('page', params.page.toString());
  if (params?.size) queryParams.append('size', params.size.toString());
  if (params?.sort) queryParams.append('sort', params.sort);
  if (params?.order) queryParams.append('order', params.order);

  const queryString = queryParams.toString();
  if (queryString) url += `?${queryString}`;

  const res = await fetch(url, signal ? { signal } : undefined);
  if (!res.ok) throw await apiError(res, 'Failed to fetch risk signals');
  const data = await res.json();

  return {
    items: (data.items || []).map((item: AuditEvent) => ({
      ...mapAuditEvent(item),
      risk_signals: item.risk_signals || {},
      risk_score: item.risk_score || 0,
      risk_level: item.risk_level || 'UNKNOWN',
    })),
    total: data.total || 0,
    page: data.page || 1,
    size: data.size || 50,
    has_more: data.has_more || false,
  };
}

export async function downloadAuditCSV(params?: AuditListParams): Promise<Blob> {
  let url = API.AUDIT.LIST.replace('/events', '/export');
  const queryParams = new URLSearchParams();

  if (params?.startDate) queryParams.append('from_date', params.startDate);
  if (params?.endDate) queryParams.append('to_date', params.endDate);
  if (params?.actorType) queryParams.append('actorType', params.actorType);
  if (params?.action) queryParams.append('action', params.action);
  if (params?.resourceId) queryParams.append('resourceId', params.resourceId);
  if (params?.retentionRunId) queryParams.append('retentionRunId', params.retentionRunId);

  const queryString = queryParams.toString();
  if (queryString) url += `?${queryString}`;

  const res = await fetch(url);
  if (!res.ok) throw await apiError(res, 'Failed to download audits');
  return res.blob();
}

interface AuditEvent {
  id: string;
  occurred_at: string;
  action: string;
  actor_type?: string;
  actor_id?: string;
  actor_email?: string;
  tenant_id?: string;
  outcome?: string;
  job_id?: string;
  snapshot_id?: string;
  resource_name?: string;
  resource_type?: string;
  risk_score?: number;
  risk_level?: string;
  risk_signals?: Record<string, unknown>;
  details?: {
    admin_change?: { operation?: string };
    azure_restore_mode?: string;
    provider_may_continue?: boolean;
    enrichment?: Record<string, unknown> & { sla_policy?: string; last_backup_at?: string };
    risk_signals?: Record<string, unknown> & { risk_score?: number; risk_level?: string };
  };
}
