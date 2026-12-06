# APT ERP + WMS — Unified System Blueprint

## 1. Architecture Overview
- **Frontend**: React 19, TypeScript, Vite (`@tailwindcss/vite`), bilingual English (LTR) & Arabic (RTL), Clean White Enterprise palette (`#FFFFFF`, `#F7F8FA`, `#172033`, `#2563EB`), zero AI features.
- **Backend**: Node.js + Express (`server.ts` serving API under `/api/v1` and Vite dev/static assets on port `3000`).
- **Database**: Embedded transactional `node:sqlite` (`apt_erp.sqlite`) with WAL journaling, foreign keys, optimistic locking (`version`), and atomic `withTransaction()` wrappers.

---

## 2. Core Database Schema

### 2.1 Master & Security Tables
- `departments`, `roles`, `permissions`, `role_permissions`
- `users`, `sessions`, `audit_logs`
- `warehouse_users`: `(user_id, warehouse_id, can_view, can_pick, can_pack, can_manage_stock, can_supervise, is_default)` — enforces per-warehouse isolation across **Anshas 1–4**.
- `user_table_preferences`: Persists visible columns & layout per `(user_id, table_key)`.
- `saved_filters`: Saved filter views per user and workspace.
- `working_day_settings` (`weekday`, `day_name`, `day_name_ar`, `is_working_day`) & `holidays` (`holiday_date`, `name`, `name_ar`, `holiday_type`).

### 2.2 Warehouses, Inventory & Catalog
- `warehouses`:
  - `WH-ANS1` — **Anshas 1** (Main Central Warehouse)
  - `WH-ANS2` — **Anshas 2** (Distribution Warehouse)
  - `WH-ANS3` — **Anshas 3** (Heavy Equipment Warehouse)
  - `WH-ANS4` — **Anshas 4** (Fast-Pick Dispatch Warehouse)
- `warehouse_locations` (Zone -> Aisle -> Rack -> Shelf -> Bin, with `is_blocked` lock control)
- `product_categories`, `products`, `product_barcodes`
- `inventory`, `inventory_reservations`, `inventory_blocks`, `inventory_transactions` (immutable ledger)

### 2.3 Order-to-Cash & Advanced Picking Lifecycle
- `customers`, `suppliers`
- `sales_orders`, `sales_order_lines`, `order_status_history`, `operations_reviews`, `allocations`
- `picking_orders` (strictly single-warehouse per picking task; multi-warehouse SOs split automatically into per-warehouse picking lists)
- `picking_lines`, `picking_sessions`, `picking_transactions` (`PICK_CONFIRM` positive deltas / `PICK_REVERSAL` negative deltas + `idempotency_key`), `picking_assignment_history`
- `scan_events`, `packing_orders`, `cartons`, `carton_items`
- `shipping_orders`, `shipment_events`, `delivery_confirmations` (POD)
- `returns`, `return_lines` (Quarantine hold -> Inspect -> Restock / Scrap / Supplier Return)
- `transfers`, `transfer_lines`, `purchase_orders`, `purchase_order_lines`
- `invoices`, `accounts`, `journal_entries`, `journal_entry_lines` (automated double-entry AR, Revenue, 14% VAT, COGS, Inventory Asset)
- `print_jobs` (`document_type`, `order_number`, `reference_number`, `document_version`, `is_reprint`, `printed_by_id`, `printed_by_name`)

---

## 3. Key API Surface (`/api/v1`)
- **Auth & Preferences**: `/auth/status`, `/auth/bootstrap-admin`, `/auth/login`, `/auth/me`, `/preferences/table/:tableKey`, `/saved-filters`
- **Admin & Calendar**: `/admin/users`, `/admin/roles`, `/admin/warehouse-permissions`, `/admin/holidays`, `/admin/working-days`, `/admin/settings`, `/admin/audit-logs`, `/admin/backup`, `/admin/restore`
- **All Orders Control Center**:
  - `GET /orders/control-center` (20 combined filters: Sales Order #, Invoice #, Customer, Item/SKU/Barcode, Warehouse, Invoice/Confirm/Delivery/Created date ranges, Invoice Weekday, Holiday/Non-Working Day, Delivery Method, Picking/Packing/Shipping statuses, Assigned User, Warehouse Responsible, Quantity Completion State `Partial|Complete|Pending`, `hasRemainingQty`, `notYetPicked`)
  - `POST /orders/bulk-validate` & `POST /orders/bulk-action`
- **Operations & Warehouses**:
  - `POST /operations/review`, `POST /operations/allocate`, `GET /operations/shortages/:orderId`
  - `GET /warehouses/workspaces/comparison` & `GET /warehouses/:warehouseId/workspace`
- **Picking Engine**:
  - `GET /picking`, `POST /picking/create`, `POST /picking/:id/claim`, `POST /picking/:id/reassign`, `POST /picking/:id/start`, `POST /picking/:id/confirm`, `POST /picking/:id/reverse`
- **Packing, Shipping, POD, Finance & Contextual Print**:
  - `/packing/scan`, `/packing/cartons`, `/packing/:orderId/complete`
  - `/shipping/dispatch`, `/delivery/confirm`, `/returns`, `/transfers`, `/purchasing`, `/finance/*`, `/reports/:id`
  - `GET /print/document/:docType/:refId`, `POST /print/documents/batch`, `POST /print/log`, `GET /print/history`

---

## 4. State Machine & RBAC Rules
1. **Order Workflow**: `Draft -> Pending Review -> Approved -> Allocated -> Picking Pending -> Picking In Progress -> Partially Picked / Picked -> Packing In Progress / Packing Exception -> Packed -> Ready to Ship -> Shipped -> Partially Delivered / Delivered -> Closed` (with controlled Supervisor Picking Reversal back to `Picking Pending` / `Partially Picked`).
2. **Warehouse Isolation**: Non-global operators (`wh1@apt-corp.com`..`wh4@apt-corp.com`) are strictly restricted by `warehouse_users` flags (`can_view`, `can_pick`, `can_pack`, `can_manage_stock`, `can_supervise`).
3. **Financial Isolation**: Users in `Warehouse`, `Packing`, and `Shipping` departments always receive `null` for price/cost/total columns and `HTTP 403` on financial endpoints and financial document prints (`customer_invoice`, `proforma_invoice`).
