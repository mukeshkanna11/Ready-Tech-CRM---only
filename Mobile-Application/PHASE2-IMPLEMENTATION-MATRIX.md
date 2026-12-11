# Phase 2 implementation matrix

This audit was completed before implementation. Website and backend files were read only.

| Module | Verified routes and methods | Request/data contract source | Scope and current decision |
|---|---|---|---|
| Opportunities | `GET/POST /opportunities`, `GET/PUT/DELETE /opportunities/:id`, `PATCH /opportunities/:id/stage`, `POST /opportunities/:id/close`; stats, pipeline, forecast, mine and upcoming-closures GETs | `Frontend/src/pages/Opportunities.jsx` save builds name/description, company/contact/lead/owner, value/currency/stage/probability/dates/priority/source/tags/notes/products; `SalesPipeline.jsx` stage body `{stage}`. Backend route: `Backend/src/routes/opportunity.routes.js` | `Opportunity` is registered as tenant-owned with `workspace`; app installs global tenant plugin; auth middleware derives request tenant. Source-level scope evidence present. No client workspace field. |
| Pipeline | `GET /pipeline-stages`, `GET /opportunities`, `PATCH /opportunities/:id/stage` body `{stage}` | `Frontend/src/pages/SalesPipeline.jsx`; `Backend/src/routes/pipelineStage.routes.js`, `opportunity.routes.js` | Same Opportunity scope evidence; stages also tenant-owned. |
| Quotations | `GET/POST /quotations`, `GET/PUT/DELETE /quotations/:id`, `PATCH /quotations/:id/status`, `POST /:id/send`, `/accept`, `/reject`; stats GET | `Frontend/src/pages/Quotations.jsx` submit payload and action handlers; `Backend/src/routes/quotation.routes.js` | `Quotation` and linked Product/Opportunity/Company/Contact/ User models are tenant-owned. Scope evidence present. |
| Sales Orders | `GET/POST /sales-orders`, `GET/PUT/DELETE /sales-orders/:id`, `PATCH /:id/status`, `/payment`; `POST /:id/confirm`, `/process`, `/complete`, `/cancel`; stats GET | `Frontend/src/pages/SalesOrders.jsx` `saveOrder` payload and workflow handlers; `Backend/src/routes/salesOrder.routes.js` | `SalesOrder` and linked models are tenant-owned. Scope evidence present. |
| Products | `GET/POST /products`, `GET/PUT/DELETE /products/:id`, `PATCH /:id/status`, `/restore`, `/bulk/status`, `DELETE /:id/permanent`; stats, low-stock, barcode/SKU GET | `Frontend/src/pages/Products.jsx` submit payload; `Backend/src/routes/product.routes.js` | Product is tenant-owned. Product `vendor`/`warehouse` refs have no registered models or lookup routes and are not selectable in mobile. Scope evidence for Product present. |
| Invoices | `GET/POST /invoices`, `GET/PUT/DELETE /invoices/:id`, `POST /invoices/from-sales-order/:salesOrderId`, `PATCH /:id/status`, `/payment`, `/cancel`, `GET /:id/pdf` | `Frontend/src/pages/Invoices.jsx` `saveInvoice`, conversion, payment; `Backend/src/routes/invoice.routes.js`, `invoice.validator.js` | `Invoice` and linked records are tenant-owned. Scope evidence present. |
| Payments | `GET/POST /payments`, `GET /payments/:id`, `GET /payments/invoice/:invoiceId`, `PATCH /payments/:id/cancel` | `Frontend/src/pages/Payments.jsx` create payload: invoice, amount, paymentMethod, paymentDate, transactionReference, notes; `Backend/src/routes/payment.routes.js` | `Payment`, Invoice and linked records are tenant-owned. Scope evidence present. |

## Security evidence and limits

- `Backend/src/app.js` installs `Backend/src/tenancy/tenantPlugin.js` as a global Mongoose plugin.
- `Backend/src/middleware/auth.middleware.js` calls tenant context setup with the authenticated user; `Backend/src/tenancy/context.js` derives the workspace from that server-side user.
- `Backend/src/tenancy/tenantModelCoverage.test.js` enumerates all seven Phase 2 models and asserts workspace fields plus tenant find/aggregate hooks. The tenant plugin also scopes writes and referenced tenant records in source.
- These are source-level findings. The coverage/security tests were not run here, no database/API request was made, and this is not runtime or database-backed verification.
- Mobile must require a workspace-bearing authenticated session and must never include a workspace ID in request parameters or bodies. Existing Phase 1 gates remain in place until a module is explicitly marked source-verified.

## Contract notes

- Website source is the primary reference for form payloads and lifecycle actions; backend route files establish available HTTP methods. Each workflow must retain backend validation and derived totals rather than send invented fields.
- Search/filter/pagination are module-specific and must use the website's query builders and backend list controllers, not assumed generic parameter names.
- Invoice payment entry through `/invoices/:id/payment` is cumulative `amountPaid`; the separate `/payments` workflow records an individual payment against an invoice. These must not be conflated.

## Phase 2 mobile coverage

Status: **PARTIALLY COMPLETE**. The mobile screen uses the routes listed above. It sends no workspace ID; list, detail, lookup, create, update, and lifecycle calls rely on the authenticated API client and server-derived tenant context. Product vendor/warehouse assignment remains blocked because the referenced models are not registered and no lookup routes exist.

| Module | Create | Edit | Detail | Lifecycle and related coverage |
|---|---|---|---|---|
| Opportunities | Supported fields, company/contact/owner/stage lookups | Supported through `PUT /opportunities/:id` | Detail, notes, linked activity/task history | Stage movement and won/lost close flow; links open related CRM and sales records |
| Pipeline | Not a separate record form | Not applicable | Opportunities grouped by configured stages, with stage filter | Stage move through opportunity detail, confirmation and list refresh |
| Quotations | Customer/opportunity/product lookups, multiple items | Supported through `PUT /quotations/:id` | Detail with line items | Send, accept, reject and status actions; no quotation-to-order conversion route was found in the audited API |
| Sales Orders | Customer/quotation/opportunity/product lookups, multiple items | Supported through `PUT /sales-orders/:id` | Detail with line items | Confirm, process, complete and cancel with confirmation where destructive |
| Products | Supported catalog, identifier, pricing/tax, inventory, media and variant fields; category/brand suggestions from the product list | Supported through `PUT /products/:id` | Structured detail for product, pricing, identifiers, inventory, tracking, images and variants | Activate/deactivate, archive, restore and confirmed permanent delete; category/brand text fields also offer existing value suggestions |
| Invoices | Customer/order/product lookups, multiple items; from-order conversion | Supported through `PUT /invoices/:id` | Detail, cumulative paid/balance, payment history, PDF download/share | Status, cumulative payment, cancellation; invoice, order, customer, product and payment links |
| Payments | Invoice lookup and payment fields | No update route exists | Detail | Cancellation; invoice/customer/related record links |

### Line items and calculations

Quotations, sales orders, and invoices support adding, editing, and removing multiple line items. Quantity, unit price, discount rate, and tax rate update a subtotal/discount/tax/total preview. The preview follows the website formulas; invoice preview rounds monetary totals to two decimal places like the website, while quotation and order previews retain the website's unrounded aggregation. Saved totals remain backend-authoritative. Invoice payment entry remains the cumulative `amountPaid` contract and is distinct from individual `/payments` records.

### API paths exercised by the mobile implementation

- Opportunities and pipeline: `GET/POST /opportunities`, `GET/PUT /opportunities/:id`, `PATCH /opportunities/:id/stage`, `POST /opportunities/:id/close`, `GET /pipeline-stages`, `GET /activities/opportunity/:id`, `GET /tasks/opportunity/:id`, `GET/POST /notes`.
- Quotations: `GET/POST /quotations`, `GET/PUT /quotations/:id`, `POST /quotations/:id/send`, `/accept`, `/reject`, `PATCH /quotations/:id/status`.
- Sales orders: `GET/POST /sales-orders`, `GET/PUT /sales-orders/:id`, `POST /sales-orders/:id/confirm`, `/process`, `/complete`, `/cancel`.
- Products: `GET/POST /products`, `GET/PUT /products/:id`, `GET /products/sku/:sku`, `GET /products/barcode/:barcode`, `GET /products?lowStock=true`, `GET /products?outOfStock=true`, `PATCH /products/:id/status`, `PATCH /products/:id/restore`, `DELETE /products/:id`, `DELETE /products/:id/permanent`.
- Invoices: `GET/POST /invoices`, `GET/PUT /invoices/:id`, `POST /invoices/from-sales-order/:salesOrderId`, `PATCH /invoices/:id/status`, `/payment`, `/cancel`, and `GET /payments/invoice/:invoiceId`.
- Payments: `GET/POST /payments`, `GET /payments/:id`, `GET /payments/invoice/:invoiceId`, `PATCH /payments/:id/cancel`.
- Lookups use existing `/companies`, `/contacts`, `/users`, `/opportunities`, `/products`, `/quotations`, `/sales-orders`, and `/pipeline-stages` list routes. Search and pagination use the existing list endpoints.

### Security evidence and limits

The read-only source audit found a global tenant plugin, authenticated middleware that derives tenant context from the authenticated user, and tenant-owned model coverage tests for all seven modules. The mobile calls use the existing API client, preserving bearer authentication and token refresh, and keep the workspace session gate in place. This is source-level evidence only: no backend tests, runtime security checks, database access, or API calls were made as part of this work.

### Remaining incomplete functionality

- Quotation-to-sales-order conversion and payment editing are not supported by existing backend routes (see statuses below).
- Product vendor and warehouse assignment is blocked. Product schema fields reference `Vendor` and `Warehouse`, but backend source says those models are not registered and product detail deliberately does not populate them. There are no verified vendor/warehouse routes or lookup services; mobile does not accept arbitrary client-entered IDs.
- The backend supports only the product tracking flags `hasBatchTracking`, `hasSerialTracking`, and `hasExpiryTracking`; it defines no batch records, serial records, or expiry-date field/route. Mobile exposes and displays those supported flags only.

## Final gap closure audit

| Gap | Status | Implementation or route evidence |
|---|---|---|
| Invoice PDF viewing/download | **IMPLEMENTED** | Authenticated `GET /invoices/:id/pdf` in `Backend/src/routes/invoice.routes.js`; `Backend/src/controllers/invoice.controller.js` returns `Content-Type: application/pdf` and inline/attachment disposition. Mobile downloads through the shared API token/refresh lifecycle, checks PDF MIME and empty responses, then downloads via browser on web or writes a temporary local file and opens the native share sheet. Loading and error states are shown. |
| Related-record navigation | **IMPLEMENTED** | Existing `/module/[key]` screen accepts `recordId` and opens the actual detail route: `GET /:id` for Sales/Finance modules, and the existing CRM service detail calls for leads, contacts, companies, activities, and tasks. Details link supported populated or ID-based relationships, line-item products, invoice payments, opportunity activities/tasks, and company contacts. Existing permissions and workspace gates apply when opening the destination. |
| Product category lookup | **IMPLEMENTED** | There is no dedicated category route. Product create/edit requests `GET /products` (the same list route and data source used by the website); distinct non-empty `category` values are offered as selectors alongside the existing free-text field. Backend list controller accepts `category` filtering; product create/update payloads store the string field. |
| Product brand lookup | **IMPLEMENTED** | There is no dedicated brand route. Distinct non-empty `brand` values are offered from authenticated `GET /products`, alongside the existing free-text field. Backend list controller accepts `brand` filtering; product create/update payloads store the string field. |
| Quotation-to-sales-order conversion | **NOT SUPPORTED BY EXISTING BACKEND** | `Backend/src/routes/quotation.routes.js` exposes quotation CRUD, status, send, accept and reject; it has no conversion route. The inverse invoice creation route `POST /invoices/from-sales-order/:salesOrderId` does not convert a quotation to an order. Mobile shows the limitation and exposes no conversion action. |
| Payment editing | **NOT SUPPORTED BY EXISTING BACKEND** | `Backend/src/routes/payment.routes.js` has `GET/POST /payments`, `GET /payments/invoice/:invoiceId`, `PATCH /payments/:id/cancel`, and `GET /payments/:id`; no `PUT` or update `PATCH`. `payment.controller.js` implements create, detail, history, and cancel; mobile keeps payment details read-only and exposes the supported cancel action. |

### Product field coverage audit

`POST /products` and `PUT /products/:id` pass the website payload through `normalizeProductPayload` into the Mongoose `Product` schema. The mobile create/edit form covers the website fields and schema fields below, except vendor/warehouse assignment and server-owned workspace scope.

| Product field group | Mobile coverage | Source evidence / limits |
|---|---|---|
| Name, SKU, description, short description, type, category, subcategory, brand, unit, tags | Create/edit and structured detail; product type uses the schema enum; category/brand suggestions come from the product list | Website `Products.jsx` form and payload; `Backend/src/models/Product.js` |
| Barcode and barcode type | Create/edit/detail plus direct SKU/barcode lookup | `GET /products/sku/:sku` and `GET /products/barcode/:barcode` in `product.routes.js`; barcode type enum in `Product.js` |
| Purchase price, selling price, MRP, currency, tax/discount rates, tax type, HSN/SAC, GST rate | Create/edit/detail; non-negative prices/stock and 0–100 rates validated against model constraints | Website payload and numeric constraints in `Product.js` |
| Current/opening/reserved stock, reorder/minimum/maximum, inventory enabled/type | Create/edit/detail; supported low-stock and out-of-stock filters | `GET /products?lowStock=true`, `GET /products?outOfStock=true`; fields and derived stock summary in `product.controller.js` |
| Batch, serial, expiry tracking | Tracking flags editable and displayed | Model has Boolean flags only; no batch/serial records, serial values, or expiry-date field/API were found |
| Manufacturer and storage location | Create/edit/detail as text | `manufacturer` and `location` are Product schema strings; warehouse relation is blocked as described above |
| Primary/additional images | Create/edit/detail as URL and newline-separated URL list | Model accepts `image` and `images`; no image upload route exists |
| Variants | Add/edit/remove variant name, SKU, barcode, attributes, purchase/selling price, stock, image URL, active flag | Nested `variants` schema in `Product.js`; mobile serializes attributes to the schema string map and numbers/Boolean to their model types |
| Active/archive lifecycle | Activate/deactivate, archive, restore, and confirmed permanent delete for archived products | `PATCH /products/:id/status`, `DELETE /products/:id`, `PATCH /products/:id/restore`, `DELETE /products/:id/permanent`; permanent delete is offered by the website only for archived products |
| Vendor and warehouse references | Not editable/selectable; existing references display if returned | Schema has ObjectId refs, but the controller says those models are not registered and intentionally avoids populate; no matching models or routes were found |

### Expo dependency compatibility and advisories

The app uses Expo SDK 57 (`expo ~57.0.34`). `expo-file-system ~57.0.7` and `expo-sharing ~57.0.27` match the SDK 57 recommended versions, and `package-lock.json` resolves those exact versions. No dependency changes were made during this Product audit and no unrelated packages were upgraded. The prior dependency installation reported six npm audit advisories (3 moderate, 3 high); no `npm audit fix` or automatic remediation was run.

The PDF and product selectors use existing routes and contracts. No workspace ID is sent. Invoice PDF requests use bearer authentication and the existing refresh behavior; screen and destination route permissions/workspace gates remain active. Backend tenant evidence remains source-level: routes use authentication, the global tenant plugin and authenticated-user tenant context were verified in source. No runtime security, API, or database checks were performed.

Validation: `npm.cmd run lint`, `npx.cmd tsc --noEmit`, `npx.cmd expo config --type public`, and `git diff --check` returned success. The mobile directory is untracked in this worktree, so `git diff --check` does not inspect its files; a separate scan of edited mobile files found no trailing whitespace. No database operations, production API requests, native builds, staging, commits, or deployments were performed.
