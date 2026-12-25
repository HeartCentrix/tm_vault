# UI and gateway map

[App.tsx](src/App.tsx) registers browser routes. [api.ts](src/config/api.ts) supplies client URLs. The backend dispatches in `api-gateway/main.py` and `api-gateway/routes/admin_storage.py`. Paths in the gateway column are relative to `/api/v1` except for storage. These are representative calls, including actions triggered by a user.

| Browser route | Main view | Gateway method and path | Owner |
| --- | --- | --- | --- |
| `/` | Session redirect | Local navigation | App |
| `/signin` | Sign in | `GET /auth/microsoft/url` | Auth |
| `/signup` | Organization sign-up guidance | Local navigation | App |
| `/auth/callback` | Sign-in callback | `POST /auth/callback` | Auth |
| `/datasource-callback` | Microsoft 365 consent | `POST /auth/microsoft/datasource/callback` | Auth |
| `/azure-datasource-callback` | Azure consent | `POST /auth/azure/datasource/callback` | Auth |
| `/power-bi-callback` | Power BI consent | `POST /auth/power-bi/callback` | Auth |
| `/docs` | Engineering reference | Bundled content | Docs |
| `/tenants` | Data sources | `GET /tenants` | Tenant |
| `/tenants/:tenantId/:serviceType/overview` | Overview | `GET /dashboard/overview`, `GET /activity` | Dashboard and audit |
| `/tenants/:tenantId/:serviceType/protection` | Resources and assignments | `GET /resources`, `GET /policies` | Resource |
| `/tenants/:tenantId/:serviceType/protection/recovery` | Point browser | `GET /resources/with-backups`, `GET /resources/{resource_id}/content-snapshots`, `GET /jobs/restore/history` | Snapshot and job |
| `/tenants/:tenantId/:serviceType/protection/settings` | Tenant settings | `GET /tenants/{tenant_id}/info`, `GET /policies` | Tenant and resource |
| `/tenants/:tenantId/:serviceType/global-search` | Legacy bookmark | Redirect to Recovery and drop query | App |
| `/activity` | Jobs, audit and risk | `GET /activity`, `GET /audit/events`, `GET /audit/risk-signals` | Audit |
| `/settings` | Settings | `GET /policies` | Resource |
| `/settings/storage` | Backend status and events | `GET /api/admin/storage/status`, `GET /api/admin/storage/events` | Gateway |
| `/configuration` | App and report configuration | `GET /settings/app`, `GET /reports/config` | Tenant and report |
| `/health` | Aggregated checks | `GET /health` | Gateway |
| `*` | Missing page | Local navigation | App |

## Trace a restore

1. Resolve the selected tenant and resource in [Recovery](src/pages/Recovery.tsx). Use [snapshot.ts](src/services/snapshot.ts) for point and item requests. The gateway dispatches the static with-backups route before the resource ID route.
2. Inspect [restore.ts](src/services/restore.ts) and [recovery.ts](src/services/recovery.ts) for the selected operation. The [contract](src/services/recovery.contract.json) records exact trigger, export, status and cancellation routes. Verify the job ID, requested point and selection scope.
3. Compare the result with [Activity](src/pages/Activity.tsx). A tenant history request requires the matching tenant in the response. For downloads check the audit outcome separately, including client-generated configuration files.
4. When adding a page, update this table and run `node scripts/check-ui-map.mjs`. For API changes compare gateway decorators and downstream handlers, update paired recovery fixtures as needed, and run the browser suite. The route inventory check covers client paths only.
