# Phase 3 Implementation Matrix

Scope: the ten module keys routed from `src/app/module/[key].tsx` to `src/features/phase3/Phase3Screen.tsx`, plus `DashboardDataPanel.tsx` on `/dashboard`. Automations, Notifications and Import & Export are **out of scope** (not implemented; they still use the generic, workspace-gated screen).

## Module matrix

| Module | Status | Mobile features | API coverage (existing routes) | Backend gate (source) |
|---|---|---|---|---|
| Reports | **IMPLEMENTED** | Lead, sales, pipeline, activity, revenue and sales-order summaries; date/owner/team/territory/source/status/stage/groupBy filters | `GET /reports/leads`, `/sales`, `/pipeline`, `/activities`, `/revenue`, `/sales-orders` | `requirePermission('REPORTS')` |
| Forecast | **IMPLEMENTED** | Forecast summary with filters; AI forecast | `GET /opportunities/forecast`; `POST /ai/forecast` | Opportunity routes; `/ai` uses `authenticate` |
| Sales Performance | **IMPLEMENTED** | Performance summary with filters | `GET /reports/performance` | `requirePermission('REPORTS')` |
| Conversion | **IMPLEMENTED** | Lead conversion summary with source filter | `GET /reports/leads`, `GET /leads/sources` (only if LEADS access) | `requirePermission('REPORTS')` |
| Custom Reports | **IMPLEMENTED** | List, create, edit, delete, preview, run, CSV export (web download; native cache file + share sheet). Edit/delete offered to owner or SUPER_ADMIN; data sources filtered by READ permission | `GET/POST /reports/custom`, `GET /reports/custom/sources`, `POST /reports/custom/preview`, `GET/PUT/DELETE /reports/custom/:id`, `GET /:id/run`, `GET /:id/export` | `requirePermission('REPORTS', { write: 'READ' })` |
| Users | **IMPLEMENTED** | Search/paginate, role and status filters, details, create/edit (empty password not sent), activate/deactivate, delete with confirmation | `GET/POST /users`, `GET/PUT/DELETE /users/:id` | `requirePermission('USERS', { openRead: true })` |
| Roles | **IMPLEMENTED (SUPER_ADMIN mutations only)** | List/details for ROLES holders; create/edit/delete and permission selection only for SUPER_ADMIN; `isSystem` never sent | `GET/POST /roles`, `GET/PUT/DELETE /roles/:id` | `requirePermission('ROLES')` + controller `SUPER_ADMIN` check; system roles and in-use roles cannot be deleted |
| Teams | **IMPLEMENTED** | List, details, create/edit (manager, members), delete | `GET/POST /teams`, `GET/PUT/DELETE /teams/:id` | `requirePermission('USERS', { openRead: true })` |
| Territories | **IMPLEMENTED** | List, details, create/edit (region, teams, members), delete. Module entry added to `config/modules.ts` (previously routed but unresolvable) | `GET/POST /territories`, `GET/PUT/DELETE /territories/:id` | `requirePermission('USERS', { openRead: true })` |
| Pipeline Stages | **IMPLEMENTED** | List, create, rename, activate/deactivate, delete, Move up/Move down reordering (same contract as website: swap adjacent IDs, send full ordered list, reload on success; duplicate taps blocked while saving) | `GET/POST /pipeline-stages`, `PUT/DELETE /pipeline-stages/:id`, `PUT /pipeline-stages/reorder` `{ ids }` | `requirePermission('OPPORTUNITIES')` |

Dashboard: `DashboardDataPanel` shows dashboard stats and recent records, gated by `DASHBOARD` access.

## Security evidence (source-level only)

- All calls use the shared API client (bearer token + refresh). No workspace ID is sent; `_id` and `workspace` are stripped from request bodies.
- The global tenant plugin is installed in `Backend/src/app.js` before routes load. Team/Territory models (`Backend/src/models/Team.js`) carry a `workspace` field, same convention as Teams; Territories is marked `workspaceScopeVerified: true` on that basis.
- Roles have no workspace field (global). Not marked `workspaceScopeVerified`; mutations are restricted to SUPER_ADMIN on both mobile and backend. `readOnly` was removed from the Roles config entry because the screen already enforces the backend policy (the flag is not consumed by `Phase3Screen`).
- Mobile action gates (`allowsAction`, `canAccess`) are UX only; the backend `requirePermission` and controller checks are authoritative.

## Limitations

- Automations, Notifications, Import & Export: not implemented (out of scope).
- Pipeline stage reordering is source-validated only (typecheck/lint); not exercised against a running backend. No drag-and-drop (would need a new dependency).
- No runtime, API, database or security tests were performed; evidence is source inspection only.

## Validation

| Check | Result |
|---|---|
| `npx.cmd tsc --noEmit` (Windows) | Pass (exit 0) — TS18048 at `Phase3Screen.tsx` `openDetails` fixed with a `module` guard |
| `npm.cmd run lint` (Windows) | Pass (exit 0). WSL `expo lint` cannot run (Windows-installed native resolver binding) |
| `git diff --check` | Not applicable — `Mobile-Application/` is untracked |
| Builds, API/DB calls, commits, deployments | None performed |
