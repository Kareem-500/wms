# APT ERP + WMS — Reengineering & Repair Roadmap

## Phase Summary & Completion Status

| Phase | Scope | Status | Verified Artifacts |
|---|---|---|---|
| **Phase 1: Core Schema & Anshas 1–4 Migration** | Migrate warehouses to `WH-ANS1..WH-ANS4`; add `warehouse_users`, `picking_sessions`, `picking_transactions`, `picking_assignment_history`, `holidays`, `working_day_settings`, `user_table_preferences`, and `print_jobs` versioning. | **Completed** | `src/server/db.ts`, `src/server/rbac.ts`, `src/server/calendar.ts`, `src/server/stateMachine.ts` |
| **Phase 2: Advanced Picking & Concurrency Engine** | Server-authenticated attribution, cumulative delta math, strict duplicate/over-pick `422` checks, atomic transaction serialization, multi-warehouse SO consolidation, self-claim, supervisor reassign & audited pick reversal. | **Completed** | `src/server/routes/operationsAndWmsRoutes.ts`, `src/components/picking/PickingView.tsx` |
| **Phase 3: All Orders Control Center & Bulk Pre-Validation** | Unified primary workspace (`InvoicesAllHomeView`) with 20 combined filters, persistent columns, saved views, pre-validated batch actions, and preserved operational queues. | **Completed** | `src/server/routes/homeAndSalesRoutes.ts`, `src/components/home/InvoicesAllHomeView.tsx`, `src/components/sales/OrderDetailModal.tsx` |
| **Phase 4: Anshas 1–4 Isolated Workspaces & Shortage Lookup** | Consolidated comparison dashboard, per-warehouse isolated workspaces, cross-warehouse shortage visibility without auto-transfer, and Admin Warehouse Permissions Matrix + Holidays Calendar UI. | **Completed** | `src/components/wms/WarehouseWorkspacesView.tsx`, `src/components/operations/OperationsControlView.tsx`, `src/components/admin/AdminView.tsx`, `src/components/admin/SettingsView.tsx` |
| **Phase 5: Remove Print Center -> Contextual Printing** | Eliminate standalone Print Center; embed B&W compact A4/A5/Thermal 80mm contextual single & batch print modal with reprint version tracking across all workflow screens. | **Completed** | `src/components/printing/ContextualPrintModal.tsx`, `src/server/routes/logisticsFinanceRoutes.ts`, `src/App.tsx` |
| **Phase 6: Build Repair, QA Suite & Production Readiness** | Fix schema/UI column mismatches, TS/i18n types, execute 20-suite automated test verification, clean build/lint, and live port 3000 smoke verification. | **Completed** | `tests/verify_all.ts`, `src/services/i18n.ts`, `APT_FINAL_QA_REPORT.md` |

---

## Operational Deployment Notes
1. **Start Command**: `npm run dev` (development via `tsx server.ts`) or `npm run build && npm start` (production serving built `dist/` via Express on port `3000`).
2. **Initial Admin Setup**: On a fresh database, visit `/` or `POST /api/v1/auth/bootstrap-admin` (or configure `APT_ADMIN_PASSCODE` in environment) to initialize the Administrator password, then configure department/warehouse operator credentials in **Users & Permissions**.
3. **Database Backups**: Full JSON backup & transactional restore remain available under **Settings, Calendar & Backup** (`/api/v1/admin/backup` and `/api/v1/admin/restore`).
