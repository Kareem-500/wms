# APT ERP + WMS — Full System Audit

## 1. Executive Audit Summary
This audit covers the complete reengineering of the **APT ERP + WMS** unified intranet platform (`Express + Vite + React 19 + node:sqlite`) for APT Commercial Trading Company, designed for multi-user daily throughput of 1,000–2,000 sales orders across four independent warehouses (**Anshas 1** through **Anshas 4**).

---

## 2. Critical Architectural Flaws Identified & Resolved

| # | Audited Gap / Risk | Root Cause in Prior Build | Verified Remediation Implemented |
|---|---|---|---|
| 1 | **Disconnected Print Center** | Standalone `PrintingCenterView` forced operators to leave active order/picking/packing/shipping screens to print documents. | Removed `PrintingCenterView` completely from routing and navigation; replaced with inline **Contextual Document Print (`ContextualPrintModal`)** triggered directly inside Orders Control Center, Order Detail Modal, Sales, Picking, Packing, Shipping, Delivery POD, Returns, Transfers, and Finance. Added single & bulk printing with per-document `document_version` & `is_reprint` tracking. |
| 2 | **Legacy Regional Warehouses** | Seeded warehouses used `WH-CAI`, `WH-ALX`, `WH-PSZ` with stale UI defaults. | Migrated idempotently in `src/server/db.ts` (`migrateAndEnsureOperationalData`) to **Anshas 1 (`WH-ANS1`)**, **Anshas 2 (`WH-ANS2`)**, **Anshas 3 (`WH-ANS3`)**, and **Anshas 4 (`WH-ANS4`)**, complete with bin locations, balances, seeded multi-warehouse & per-warehouse orders, and dedicated warehouse operators (`USR-WH1..USR-WH4`). |
| 3 | **Missing Warehouse-Scoped RBAC** | Access checks only inspected global role permissions (`picking.execute`), not per-warehouse assignment. | Added `warehouse_users` table (`can_view`, `can_pick`, `can_pack`, `can_manage_stock`, `can_supervise`, `is_default`), enforced via `canAccessWarehouse()` and `getViewableWarehouseIds()` across picking, packing, inventory adjustments, bin locks, and warehouse workspaces, configurable in `AdminView`. |
| 4 | **Picking Attribution & Duplicate/Over-Pick Risk** | Allowed free-text `pickerName` entry and lacked line-level cumulative delta validation or concurrent serialization. | Removed manual picker text entry. Server attributes every confirmation strictly to authenticated `req.user!`. Added cumulative delta calculation (`Remaining = Ordered - Prev Picked`), atomic SQLite transaction gating blocking `<= 0` and `> remaining` (`HTTP 422`), `idempotency_key` deduplication, `picking_sessions`, immutable `picking_transactions` ledger, supervisor `reassign`, self-`claim`, and audited `reverse` (`PICK_REVERSAL` negative delta). |
| 5 | **Multi-Page Fragmented Order Lookup** | Operators had to switch modules to inspect order progress, picking status, delivery method, or remaining quantities. | Elevated **`InvoicesAllHomeView` (All Orders Control Center)** into the primary unified workspace with **20 combined real-DB filters**, saved views, persistent user column layout (`user_table_preferences`), KPI strip, bulk pre-validation (`/orders/bulk-validate`), bulk execution (`/orders/bulk-action`), and preserved operational handover/receiving queues. |
| 6 | **UI/Schema Mismatches Fixed in Audit** | `SettingsView.tsx` referenced `weekday_name` instead of `day_name`; `OrderDetailModal.tsx` referenced `pj.job_number` / `pj.printed_by` instead of `pj.id` / `pj.printed_by_name`; `InvoicesAllHomeView.tsx` missed 4 i18n keys (`clearAll`, `matchingOrders`, `columns`, `inspect`); `homeAndSalesRoutes.ts` lacked `Array<Record<string, any>>` typing on `enriched`; `operationsAndWmsRoutes.ts` checked `'Reversed'` instead of `'Picking Reversed'`. | Fixed all mismatches across backend routes, React views, and `src/services/i18n.ts`; verified clean `tsc --noEmit` and Vite production compile. |
| 7 | **AI Removal & Financial Isolation** | Verified zero chatbots, AI agents, or LLM runtime calls exist anywhere in the codebase, and enforced strict financial redaction (`redactFinancialsForUser`) for Warehouse, Packing, and Shipping accounts across all APIs including Control Center and Contextual Print. | Zero AI references confirmed; strict `null` redaction and `HTTP 403` enforcement on financial endpoints & financial prints verified by automated tests. |

---

## 3. Data Integrity & Concurrency Controls Verified
- **SQLite WAL Mode + Foreign Keys (`PRAGMA journal_mode = WAL`, `PRAGMA foreign_keys = ON`)** enabled on database startup.
- **Optimistic Concurrency Control (`version` column)**: Conflicting concurrent updates to sales orders return `HTTP 409`.
- **Atomic Warehouse Allocation & Cross-Warehouse Shortage Visibility**: `/operations/allocate` checks non-blocked bins inside the line's target warehouse and returns `HTTP 422` detailing availability across other Anshas warehouses without auto-transferring stock.
- **Paper Picking vs. Physical Confirmation Separation**: Printing/starting a picking task transitions an order to `Picking In Progress` and never completes picking or unlocks packing scans (`HTTP 422` enforced until floor quantities are confirmed).
