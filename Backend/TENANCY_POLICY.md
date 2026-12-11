# Workspace ownership policy

This document defines the ownership boundary for tenant data in ReadyTech CRM.

## Tenant-owned records

CRM business and audit records are owned by exactly one workspace. Their workspace is derived from the authenticated user and is never accepted from request input. This includes leads, companies, contacts, opportunities, tasks, activities, products, quotations, sales orders, invoices, payments, pipeline stages, automations, automation executions, saved reports, audit logs, notes, teams, territories, lead sources, email templates, and email campaigns.

Users and notifications belong to one workspace. User administration is limited to that workspace. Notifications also require ownership by the current user.

## Global system records

Workspace definitions and roles are global configuration. Role mutation is restricted to super administrators, and role assignment cannot grant permissions beyond the caller's authority. Authentication sessions are user-bound operational records, not CRM resources.

The API request context is initialized before routing. Pre-authentication lookups are limited to user identity/session resolution and global configuration. Tenant-owned model access without an authenticated or explicitly server-derived workspace returns no tenant records and rejects writes. Public enquiry intake requires `DEFAULT_LEAD_OWNER_USER_ID` to resolve to an active user and workspace. Inbound email webhooks require `EMAIL_WEBHOOK_WORKSPACE_ID` and the existing webhook secret in production. Scheduled reminder jobs enumerate active workspaces and execute one workspace context at a time.

## Legacy records

Records without an unambiguous workspace are quarantined from normal tenant API reads and writes. Migration tooling must report these records and require explicit mapping; it must not infer an owner or move records automatically.

`src/migrations/002-explicit-workspace-mapping.js` defaults to dry-run. The mapping file is a JSON object keyed by model, with explicit record and workspace IDs, for example:

```json
{
  "Company": [
    { "id": "<record-object-id>", "workspaceId": "<workspace-object-id>" }
  ]
}
```

From `Backend/`, run `node src/migrations/002-explicit-workspace-mapping.js --mapping=<path-to-reviewed-mapping.json>` to print the JSON report. Only after reviewing every `unmappedIds` entry should an operator choose to run the same command with `--apply`. The report includes per-model unassigned, explicitly mapped, unmapped, and updated counts, the unresolved record IDs, and whether the old global pipeline-stage key index would be replaced. No migration was run as part of this change.

The older `001-assign-siva-workspace.js` is not an approved multi-tenant migration: do not use its `--apply` mode for this rollout.
