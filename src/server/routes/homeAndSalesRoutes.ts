/**
 * APT ERP + WMS — Home (Invoices / All), Sales Orders, Customers, Products & Saved Filters Routes
 */

import crypto from 'node:crypto';
import type { SQLInputValue } from 'node:sqlite';
import { Router } from 'express';
import { db, nextSequenceCode, withTransaction } from '../db';
import { AuthedRequest, logAudit, requireAuth, requirePermission } from '../auth';
import { canAccessWarehouse, getViewableWarehouseIds, hasPermission, redactFinancialsForUser } from '../rbac';
import { computeDateCalendarMeta, getCalendarContext } from '../calendar';
import { validateAndTransitionOrder } from '../stateMachine';

export const homeAndSalesRouter = Router();

/**
 * Home Screen: Invoices / All
 * Returns real-DB KPIs + 3 mandatory sections:
 * 1. Warehouse Receiving
 * 2. Customer Warehouse Handover
 * 3. Shipping Companies
 */
homeAndSalesRouter.get('/home/invoices-all', requireAuth, (req: AuthedRequest, res) => {
  const warehouseId = String(req.query.warehouseId || '');
  const search = String(req.query.search || '').trim().toLowerCase();

  const whFilterSO = warehouseId ? 'AND so.warehouse_id = ?' : '';
  const whArgsSO = warehouseId ? [warehouseId] : [];

  // 10 Real Database KPIs
  const totalInvoices = (db.prepare('SELECT COUNT(*) AS cnt FROM invoices').get() as { cnt: number }).cnt;
  const totalOrders = (db.prepare('SELECT COUNT(*) AS cnt FROM sales_orders WHERE deleted_at IS NULL').get() as { cnt: number }).cnt;
  const pendingPicking = (db.prepare("SELECT COUNT(*) AS cnt FROM sales_orders WHERE deleted_at IS NULL AND status IN ('Allocated', 'Picking Pending')").get() as { cnt: number }).cnt;
  const pickingInProgress = (db.prepare("SELECT COUNT(*) AS cnt FROM sales_orders WHERE deleted_at IS NULL AND status IN ('Picking In Progress', 'Partially Picked')").get() as { cnt: number }).cnt;
  const pickedOrders = (db.prepare("SELECT COUNT(*) AS cnt FROM sales_orders WHERE deleted_at IS NULL AND status = 'Picked'").get() as { cnt: number }).cnt;
  const packingOrders = (db.prepare("SELECT COUNT(*) AS cnt FROM sales_orders WHERE deleted_at IS NULL AND status IN ('Packing In Progress', 'Packing Exception')").get() as { cnt: number }).cnt;
  const readyToShip = (db.prepare("SELECT COUNT(*) AS cnt FROM sales_orders WHERE deleted_at IS NULL AND status IN ('Packed', 'Ready to Ship')").get() as { cnt: number }).cnt;
  const shipped = (db.prepare("SELECT COUNT(*) AS cnt FROM sales_orders WHERE deleted_at IS NULL AND status = 'Shipped'").get() as { cnt: number }).cnt;
  const delivered = (db.prepare("SELECT COUNT(*) AS cnt FROM sales_orders WHERE deleted_at IS NULL AND status IN ('Delivered', 'Closed')").get() as { cnt: number }).cnt;
  const exceptions = (db.prepare("SELECT COUNT(*) AS cnt FROM sales_orders WHERE deleted_at IS NULL AND status IN ('On Hold', 'Packing Exception', 'Returned')").get() as { cnt: number }).cnt;

  // Section 1: Warehouse Receiving (Purchase Orders & Warehouse Transfers incoming)
  const receivingRows = db
    .prepare(
      `SELECT po.id, po.po_number AS invoice_ref, s.name AS partner_name, s.name_ar AS partner_name_ar,
              po.order_date AS received_date, po.expected_date, po.warehouse_id, w.name AS warehouse_name,
              po.status AS receiving_status, COALESCE(po.received_by, po.approved_by, 'Pending Assignment') AS responsible_user,
              po.total_amount,
              (SELECT COUNT(*) FROM purchase_order_lines pol WHERE pol.purchase_order_id = po.id) AS orders_count,
              (SELECT COALESCE(SUM(pol.received_qty), 0) FROM purchase_order_lines pol WHERE pol.purchase_order_id = po.id) AS received_qty,
              (SELECT COALESCE(SUM(pol.ordered_qty - pol.received_qty), 0) FROM purchase_order_lines pol WHERE pol.purchase_order_id = po.id) AS pending_qty
       FROM purchase_orders po
       JOIN suppliers s ON s.id = po.supplier_id
       JOIN warehouses w ON w.id = po.warehouse_id
       ${warehouseId ? 'WHERE po.warehouse_id = ?' : ''}
       ORDER BY po.order_date DESC`
    )
    .all(...(warehouseId ? [warehouseId] : [])) as Array<Record<string, any>>;

  // Section 2: Customer Warehouse Handover (Customer Warehouse Delivery / Store Pickup)
  const customerHandoverRows = db
    .prepare(
      `SELECT so.id, so.order_number, c.name AS customer_name, c.name_ar AS customer_name_ar,
              so.order_date, so.warehouse_id, w.name AS warehouse_name, so.delivery_method,
              COALESCE(pk.status, 'Not Created') AS picking_status,
              so.status AS delivery_status,
              COALESCE(pk.picker_name, so.sales_rep_name, so.created_by) AS employee_name,
              COALESCE(pk.supervisor_name, so.approved_by, '-') AS supervisor_name,
              (SELECT COUNT(*) FROM print_jobs pj WHERE pj.order_number = so.order_number) AS printed_docs_count,
              so.total_amount
       FROM sales_orders so
       JOIN customers c ON c.id = so.customer_id
       JOIN warehouses w ON w.id = so.warehouse_id
       LEFT JOIN picking_orders pk ON pk.sales_order_id = so.id
       WHERE so.deleted_at IS NULL
         AND so.delivery_method IN ('Customer Warehouse Delivery', 'Store Pickup', 'Warehouse Delivery')
         ${whFilterSO}
       ORDER BY so.order_date DESC`
    )
    .all(...whArgsSO) as Array<Record<string, any>>;

  // Section 3: Shipping Companies
  const shippingCompaniesRows = db
    .prepare(
      `SELECT so.id, so.order_number, c.name AS customer_name, c.name_ar AS customer_name_ar,
              COALESCE(sh.shipping_company, so.carrier_name, 'Unassigned Carrier') AS shipping_company,
              COALESCE(sh.shipment_number, '-') AS shipment_number,
              COALESCE(sh.bol_number, so.tracking_number, '-') AS bol_number,
              COALESCE(sh.total_cartons, so.carton_count, 0) AS total_cartons,
              COALESCE(pk.status, 'Not Created') AS picking_status,
              COALESCE(sh.status, 'Awaiting Dispatch') AS loading_status,
              COALESCE(sh.dispatch_date, '-') AS dispatch_date,
              so.status AS delivery_status,
              so.warehouse_id,
              so.total_amount
       FROM sales_orders so
       JOIN customers c ON c.id = so.customer_id
       LEFT JOIN shipping_orders sh ON sh.sales_order_id = so.id
       LEFT JOIN picking_orders pk ON pk.sales_order_id = so.id
       WHERE so.deleted_at IS NULL
         AND (so.delivery_method = 'Shipping Company' OR sh.id IS NOT NULL)
         ${whFilterSO}
       ORDER BY so.order_date DESC`
    )
    .all(...whArgsSO) as Array<Record<string, any>>;

  const filterSearch = (rows: Array<Record<string, any>>) => {
    if (!search) return rows;
    return rows.filter((r) => JSON.stringify(r).toLowerCase().includes(search));
  };

  const payload = {
    kpis: {
      totalInvoices,
      totalOrders,
      pendingPicking,
      pickingInProgress,
      pickedOrders,
      packingOrders,
      readyToShip,
      shipped,
      delivered,
      exceptions,
    },
    warehouseReceiving: filterSearch(receivingRows),
    customerHandover: filterSearch(customerHandoverRows),
    shippingCompanies: filterSearch(shippingCompaniesRows),
  };

  res.json(redactFinancialsForUser(payload, req.user!));
});

const WEEKDAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

function safeParseStringArray(raw: unknown): string[] {
  if (Array.isArray(raw)) return raw.map((x) => String(x).trim()).filter(Boolean);
  if (typeof raw !== 'string' || !raw.trim()) return [];
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.map((x) => String(x).trim()).filter(Boolean) : [];
  } catch {
    return raw.split(',').map((s) => s.trim()).filter(Boolean);
  }
}

function getWeekdayNameFromDate(dateStr: string | null | undefined): string | null {
  if (!dateStr) return null;
  const iso = String(dateStr).slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(iso)) return null;
  const dt = new Date(`${iso}T12:00:00Z`);
  if (Number.isNaN(dt.getTime())) return null;
  return WEEKDAY_NAMES[dt.getUTCDay()] || null;
}

// --- ALL ORDERS CONTROL CENTER (Combined Real-DB Filters + Customer Holidays + Calendar + Quantities) ---
homeAndSalesRouter.get('/orders/control-center', requireAuth, (req: AuthedRequest, res) => {
  const q = req.query as Record<string, string | undefined>;
  const page = Math.max(1, parseInt(String(q.page || '1'), 10));
  const pageSize = Math.min(200, Math.max(1, parseInt(String(q.pageSize || '25'), 10)));
  const sortByRaw = String(q.sortBy || 'order_date');
  const sortDir = String(q.sortDir || 'DESC').toUpperCase() === 'ASC' ? 'ASC' : 'DESC';

  const viewableWarehouses = getViewableWarehouseIds(req.user!);

  const rawOrders = db
    .prepare(
      `SELECT so.*,
              c.code AS customer_code, c.name AS customer_name, c.name_ar AS customer_name_ar,
              c.is_on_hold AS customer_on_hold, c.hold_reason AS customer_hold_reason,
              c.weekly_holiday AS customer_weekly_holiday,
              c.delivery_schedule AS customer_delivery_schedule,
              c.special_non_delivery_dates AS customer_special_non_delivery_dates,
              c.delivery_restrictions AS customer_delivery_restrictions,
              c.holiday_notes AS customer_holiday_notes,
              w.code AS warehouse_code, w.name AS warehouse_name, w.name_ar AS warehouse_name_ar,
              (SELECT inv.invoice_number FROM invoices inv WHERE inv.sales_order_id = so.id ORDER BY CASE WHEN inv.invoice_type = 'Sales Invoice' THEN 0 ELSE 1 END, inv.issue_date DESC LIMIT 1) AS invoice_number,
              (SELECT inv.issue_date FROM invoices inv WHERE inv.sales_order_id = so.id ORDER BY CASE WHEN inv.invoice_type = 'Sales Invoice' THEN 0 ELSE 1 END, inv.issue_date DESC LIMIT 1) AS invoice_date,
              (SELECT inv.payment_status FROM invoices inv WHERE inv.sales_order_id = so.id ORDER BY CASE WHEN inv.invoice_type = 'Sales Invoice' THEN 0 ELSE 1 END, inv.issue_date DESC LIMIT 1) AS payment_status,
              (SELECT inv.status FROM invoices inv WHERE inv.sales_order_id = so.id ORDER BY CASE WHEN inv.invoice_type = 'Sales Invoice' THEN 0 ELSE 1 END, inv.issue_date DESC LIMIT 1) AS invoice_status,
              (SELECT COUNT(*) FROM delivery_confirmations dc WHERE dc.sales_order_id = so.id) AS pod_confirmed_count,
              (SELECT COUNT(*) FROM print_jobs pj WHERE pj.order_number = so.order_number) AS print_count,
              (SELECT COALESCE(pk.assigned_picker_name, pk.picker_name) FROM picking_orders pk WHERE pk.sales_order_id = so.id ORDER BY pk.created_at DESC LIMIT 1) AS latest_picker_name,
              (SELECT pk.assigned_picker_id FROM picking_orders pk WHERE pk.sales_order_id = so.id ORDER BY pk.created_at DESC LIMIT 1) AS latest_picker_id,
              (SELECT pk.supervisor_name FROM picking_orders pk WHERE pk.sales_order_id = so.id ORDER BY pk.created_at DESC LIMIT 1) AS latest_supervisor_name,
              (SELECT COUNT(DISTINCT sol.warehouse_id) FROM sales_order_lines sol WHERE sol.sales_order_id = so.id) AS warehouse_split_count
       FROM sales_orders so
       JOIN customers c ON c.id = so.customer_id
       JOIN warehouses w ON w.id = so.warehouse_id
       WHERE so.deleted_at IS NULL`
    )
    .all() as Array<Record<string, any>>;

  const allLines = db
    .prepare(
      `SELECT sol.*, wh.name AS warehouse_name, wh.code AS warehouse_code
       FROM sales_order_lines sol
       LEFT JOIN warehouses wh ON wh.id = sol.warehouse_id`
    )
    .all() as Array<Record<string, any>>;

  const linesByOrder = new Map<string, Array<Record<string, any>>>();
  for (const l of allLines) {
    const oid = String(l.sales_order_id);
    if (!linesByOrder.has(oid)) linesByOrder.set(oid, []);
    linesByOrder.get(oid)!.push(l);
  }

  const calCtx = getCalendarContext();

  const enriched: Array<Record<string, any>> = rawOrders.map((o) => {
    const lines = linesByOrder.get(String(o.id)) || [];
    const totalOrdered = lines.reduce((s, l) => s + Number(l.ordered_qty || 0), 0);
    const totalAllocated = lines.reduce((s, l) => s + Number(l.allocated_qty || 0), 0);
    const totalPicked = lines.reduce((s, l) => s + Number(l.picked_qty || 0), 0);
    const totalPacked = lines.reduce((s, l) => s + Number(l.packed_qty || 0), 0);
    const totalShipped = lines.reduce((s, l) => s + Number(l.shipped_qty || 0), 0);
    const remainingPickQty = lines.reduce((s, l) => s + Math.max(0, Number(l.ordered_qty || 0) - Number(l.picked_qty || 0)), 0);
    const remainingPackQty = lines.reduce((s, l) => s + Math.max(0, Number(l.picked_qty || 0) - Number(l.packed_qty || 0)), 0);

    const qtyCompletionState =
      totalOrdered > 0 && remainingPickQty === 0
        ? 'Complete'
        : totalPicked > 0 && remainingPickQty > 0
        ? 'Partial'
        : 'Pending';

    const lineWarehouseIds = Array.from(new Set([String(o.warehouse_id), ...lines.map((l) => String(l.warehouse_id))]));
    const effectiveInvoiceDate = o.invoice_date || o.confirm_date || o.order_date;
    const calMeta = computeDateCalendarMeta(effectiveInvoiceDate, calCtx);
    const confirmMeta = computeDateCalendarMeta(o.confirm_date || o.approval_date, calCtx);

    const deliveryTargetDate = (o.delivery_date || o.required_delivery_date || '') ? String(o.delivery_date || o.required_delivery_date).slice(0, 10) : '';
    const deliveryDayName = getWeekdayNameFromDate(deliveryTargetDate);
    const customerWeeklyHoliday = String(o.customer_weekly_holiday || 'Friday');
    const customerDeliverySchedule = safeParseStringArray(o.customer_delivery_schedule);
    const customerSpecialDates = safeParseStringArray(o.customer_special_non_delivery_dates);
    const isSpecialNonDeliveryDate = Boolean(deliveryTargetDate && customerSpecialDates.includes(deliveryTargetDate));
    const isWeeklyHolidayMatch = Boolean(deliveryDayName && deliveryDayName.toLowerCase() === customerWeeklyHoliday.toLowerCase());
    // Special non-delivery dates take precedence over ordinary weekly schedules
    const effectiveCustomerHolidayLabel = isSpecialNonDeliveryDate
      ? `Special Non-Delivery (${deliveryTargetDate})`
      : customerWeeklyHoliday;
    const isCustomerNonDeliveryConflict = isSpecialNonDeliveryDate || isWeeklyHolidayMatch;

    const pickingStatus =
      o.picking_status ||
      (totalOrdered > 0 && remainingPickQty === 0
        ? 'Fully Picked'
        : totalPicked > 0
        ? 'Partially Picked'
        : o.status === 'Picking In Progress'
        ? 'Picking In Progress'
        : o.status === 'Picking Pending'
        ? 'Picking Pending'
        : 'Not Picked');

    return {
      ...o,
      lines,
      line_warehouse_ids: lineWarehouseIds,
      is_multi_warehouse: lineWarehouseIds.length > 1,
      total_ordered_qty: totalOrdered,
      total_allocated_qty: totalAllocated,
      total_picked_qty: totalPicked,
      remaining_pick_qty: remainingPickQty,
      total_packed_qty: totalPacked,
      remaining_pack_qty: remainingPackQty,
      total_shipped_qty: totalShipped,
      qty_completion_state: qtyCompletionState,
      picking_status: pickingStatus,
      packing_status: o.packing_status || 'Not Packed',
      shipping_status: o.shipping_status || 'Not Shipped',
      invoice_status: o.invoice_status || (o.invoice_number ? 'Issued' : 'Not Invoiced'),
      pod_confirmed: Number(o.pod_confirmed_count || 0) > 0,
      effective_invoice_date: effectiveInvoiceDate ? String(effectiveInvoiceDate).slice(0, 10) : null,
      invoice_weekday: calMeta?.weekday ?? null,
      invoice_weekday_name: calMeta?.weekdayName || '-',
      delivery_day_name: deliveryDayName || '-',
      customer_weekly_holiday: customerWeeklyHoliday,
      customer_delivery_schedule: customerDeliverySchedule,
      customer_special_non_delivery_dates: customerSpecialDates,
      is_special_non_delivery_date: isSpecialNonDeliveryDate,
      is_customer_holiday_conflict: isCustomerNonDeliveryConflict,
      effective_customer_holiday: effectiveCustomerHolidayLabel,
      is_non_working_day: calMeta?.isNonWorkingWeekday ? 1 : 0,
      is_holiday: calMeta?.isHoliday ? 1 : 0,
      holiday_name: calMeta?.holidayName || null,
      is_holiday_or_non_working: Boolean(calMeta?.isHolidayOrNonWorking || confirmMeta?.isHolidayOrNonWorking),
      assigned_display: o.assigned_user_name || o.latest_picker_name || o.sales_rep_name || o.created_by,
      warehouse_responsible_display: o.warehouse_responsible_name || o.latest_supervisor_name || '-',
    };
  });

  // Enforce warehouse view isolation when user doesn't have global view across all warehouses
  const isGlobalViewer =
    req.user!.roleId === 'ROLE-ADMIN' ||
    req.user!.roleId === 'ROLE-GM' ||
    req.user!.roleId === 'ROLE-OPS-MGR' ||
    req.user!.roleId === 'ROLE-FIN-MGR' ||
    req.user!.roleId === 'ROLE-SALES-REP' ||
    req.user!.roleId === 'ROLE-SHIP-OFF' ||
    req.user!.roleId === 'ROLE-PACK-SUP';

  const matchesDateRange = (val: string | null | undefined, exact?: string, from?: string, to?: string) => {
    const d = val ? String(val).slice(0, 10) : '';
    if (exact && d !== exact.slice(0, 10)) return false;
    if (from && (!d || d < from.slice(0, 10))) return false;
    if (to && (!d || d > to.slice(0, 10))) return false;
    return true;
  };

  const filtered = enriched.filter((o) => {
    if (!isGlobalViewer) {
      const canSee = o.line_warehouse_ids.some((wid: string) => viewableWarehouses.includes(wid));
      if (!canSee) return false;
    }

    // 1. Sales Order #
    if (q.salesOrderNumber) {
      const needle = q.salesOrderNumber.trim().toLowerCase();
      if (!String(o.order_number || '').toLowerCase().includes(needle)) return false;
    }
    // 2. Invoice #
    if (q.invoiceNumber) {
      const needle = q.invoiceNumber.trim().toLowerCase();
      if (!String(o.invoice_number || '').toLowerCase().includes(needle)) return false;
    }
    // 3. Customer Name
    if (q.customerName) {
      const needle = q.customerName.trim().toLowerCase();
      const hay = `${o.customer_name || ''} ${o.customer_name_ar || ''} ${o.customer_code || ''}`.toLowerCase();
      if (!hay.includes(needle)) return false;
    }
    // 4. Item Number or Product Name
    if (q.itemQuery) {
      const needle = q.itemQuery.trim().toLowerCase();
      const lineMatch = (o.lines as Array<Record<string, any>>).some((l) =>
        `${l.item_code || ''} ${l.search_name || ''} ${l.name_ar || ''} ${l.barcode || ''}`.toLowerCase().includes(needle)
      );
      if (!lineMatch) return false;
    }
    // 5. Warehouse (header or any line)
    if (q.warehouseId && q.warehouseId !== 'ALL') {
      if (!o.line_warehouse_ids.includes(q.warehouseId)) return false;
    }
    // 6. Invoice Date (exact or range)
    if (q.invoiceDate || q.invoiceDateFrom || q.invoiceDateTo) {
      if (!matchesDateRange(o.invoice_date || o.effective_invoice_date, q.invoiceDate, q.invoiceDateFrom, q.invoiceDateTo)) return false;
    }
    // 7. Confirmation Date (exact or range)
    if (q.confirmDate || q.confirmDateFrom || q.confirmDateTo) {
      if (!matchesDateRange(o.confirm_date || o.approval_date, q.confirmDate, q.confirmDateFrom, q.confirmDateTo)) return false;
    }
    // 8. Delivery Date (actual or required delivery date)
    if (q.deliveryDate || q.deliveryDateFrom || q.deliveryDateTo) {
      if (!matchesDateRange(o.delivery_date || o.required_delivery_date, q.deliveryDate, q.deliveryDateFrom, q.deliveryDateTo)) return false;
    }
    // 9. Order Creation Date
    if (q.createdDate || q.createdDateFrom || q.createdDateTo) {
      if (!matchesDateRange(o.created_at || o.order_date, q.createdDate, q.createdDateFrom, q.createdDateTo)) return false;
    }
    // 10. Invoice Day / Weekday
    if (q.invoiceWeekday && q.invoiceWeekday !== 'ALL') {
      const target = q.invoiceWeekday.trim().toLowerCase();
      const wdMatch = String(o.invoice_weekday) === target || String(o.invoice_weekday_name || '').toLowerCase() === target;
      if (!wdMatch) return false;
    }
    // 11. Holiday or Non-Working Day
    if (q.holidayFilter && q.holidayFilter !== 'ALL') {
      if (q.holidayFilter === 'holiday_only' && o.is_holiday !== 1) return false;
      if (q.holidayFilter === 'non_working_only' && o.is_non_working_day !== 1) return false;
      if (q.holidayFilter === 'holiday_or_non_working' && !o.is_holiday_or_non_working) return false;
      if (q.holidayFilter === 'working_only' && o.is_holiday_or_non_working) return false;
    }
    // 12. Delivery Method
    if (q.deliveryMethod && q.deliveryMethod !== 'ALL') {
      if (String(o.delivery_method || '') !== q.deliveryMethod) return false;
    }
    // 13. Picking Status
    if (q.pickingStatus && q.pickingStatus !== 'ALL') {
      if (String(o.picking_status || '') !== q.pickingStatus) return false;
    }
    // 14. Packing Status
    if (q.packingStatus && q.packingStatus !== 'ALL') {
      if (String(o.packing_status || '') !== q.packingStatus) return false;
    }
    // 15. Shipping Status
    if (q.shippingStatus && q.shippingStatus !== 'ALL') {
      if (String(o.shipping_status || '') !== q.shippingStatus) return false;
    }
    // 16. Assigned User
    if (q.assignedUser && q.assignedUser !== 'ALL') {
      const needle = q.assignedUser.trim().toLowerCase();
      const hay = `${o.assigned_user_id || ''} ${o.assigned_user_name || ''} ${o.sales_rep_id || ''} ${o.sales_rep_name || ''} ${o.latest_picker_id || ''} ${o.latest_picker_name || ''}`.toLowerCase();
      if (!hay.includes(needle)) return false;
    }
    // 17. Warehouse Responsible User
    if (q.warehouseResponsible && q.warehouseResponsible !== 'ALL') {
      const needle = q.warehouseResponsible.trim().toLowerCase();
      const hay = `${o.warehouse_responsible_id || ''} ${o.warehouse_responsible_name || ''} ${o.latest_supervisor_name || ''}`.toLowerCase();
      if (!hay.includes(needle)) return false;
    }
    // 18. Partial / Complete / Pending quantities
    if (q.qtyState && q.qtyState !== 'ALL') {
      if (o.qty_completion_state !== q.qtyState) return false;
    }
    // 19. Orders with remaining quantities
    if (q.hasRemainingQty === 'true' || q.hasRemainingQty === '1') {
      if (o.remaining_pick_qty <= 0) return false;
    }
    // 20. Orders not yet picked
    if (q.notYetPicked === 'true' || q.notYetPicked === '1') {
      if (o.total_picked_qty > 0 || ['Fully Picked', 'Picking Blocked'].includes(String(o.picking_status))) return false;
    }
    // 21. Customer Weekly Holiday & Special Non-Delivery Filter
    if (q.customerHoliday && q.customerHoliday !== 'ALL') {
      if (q.customerHoliday === 'SPECIAL_DATE') {
        if (!o.is_special_non_delivery_date && (o.customer_special_non_delivery_dates as string[]).length === 0) return false;
      } else if (q.customerHoliday === 'CONFLICT_ONLY') {
        if (!o.is_customer_holiday_conflict) return false;
      } else {
        if (String(o.customer_weekly_holiday || '').toLowerCase() !== q.customerHoliday.trim().toLowerCase()) return false;
      }
    }
    // 22. Delivery Day (Weekday of scheduled/actual delivery)
    if (q.deliveryDay && q.deliveryDay !== 'ALL') {
      if (String(o.delivery_day_name || '').toLowerCase() !== q.deliveryDay.trim().toLowerCase()) return false;
    }
    // 23. Invoice Status / Payment Status
    if (q.invoiceStatus && q.invoiceStatus !== 'ALL') {
      const target = q.invoiceStatus.trim().toLowerCase();
      const invSt = String(o.invoice_status || '').toLowerCase();
      const paySt = String(o.payment_status || '').toLowerCase();
      if (invSt !== target && paySt !== target) return false;
    }
    // 24. Delivery Status
    if (q.deliveryStatus && q.deliveryStatus !== 'ALL') {
      const target = q.deliveryStatus.trim().toLowerCase();
      if (String(o.shipping_status || '').toLowerCase() !== target && String(o.status || '').toLowerCase() !== target) return false;
    }
    // 25. Order Date range alias
    if (q.orderDate || q.orderDateFrom || q.orderDateTo) {
      if (!matchesDateRange(o.order_date, q.orderDate, q.orderDateFrom, q.orderDateTo)) return false;
    }
    // Extra: General Order Status or global quick search
    if (q.orderStatus && q.orderStatus !== 'ALL') {
      if (String(o.status) !== q.orderStatus) return false;
    }
    if (q.search) {
      const needle = q.search.trim().toLowerCase();
      const lineStr = (o.lines as Array<Record<string, any>>).map((l) => `${l.item_code} ${l.search_name}`).join(' ');
      const hay = `${o.order_number} ${o.invoice_number || ''} ${o.customer_name} ${o.customer_name_ar} ${o.customer_weekly_holiday || ''} ${o.warehouse_name} ${lineStr}`.toLowerCase();
      if (!hay.includes(needle)) return false;
    }
    return true;
  });

  // Dynamic sorting
  const dirMult = sortDir === 'ASC' ? 1 : -1;
  filtered.sort((a, b) => {
    const va = a[sortByRaw] ?? '';
    const vb = b[sortByRaw] ?? '';
    if (typeof va === 'number' && typeof vb === 'number') return (va - vb) * dirMult;
    return String(va).localeCompare(String(vb)) * dirMult;
  });

  const total = filtered.length;
  const start = (page - 1) * pageSize;
  const paged = filtered.slice(start, start + pageSize);

  const customerHolidayGroups: Record<string, number> = {};
  for (const o of filtered) {
    const key = String(o.customer_weekly_holiday || 'Unspecified');
    customerHolidayGroups[key] = (customerHolidayGroups[key] || 0) + 1;
  }

  const summary = {
    totalMatching: total,
    notYetPickedCount: filtered.filter((o) => o.total_picked_qty === 0).length,
    partialPickedCount: filtered.filter((o) => o.qty_completion_state === 'Partial').length,
    withRemainingQtyCount: filtered.filter((o) => o.remaining_pick_qty > 0).length,
    holidayOrNonWorkingCount: filtered.filter((o) => o.is_holiday_or_non_working).length,
    customerHolidayConflictCount: filtered.filter((o) => o.is_customer_holiday_conflict).length,
    customerHolidayGroups,
  };

  const matchingRefs =
    q.returnAllMatchingIds === 'true'
      ? filtered.map((o) => ({ id: o.id, orderNumber: o.order_number, invoiceNumber: o.invoice_number || null }))
      : undefined;
  const matchingOrderIds = matchingRefs ? matchingRefs.map((m) => m.id) : undefined;
  const matchingOrderNumbers = matchingRefs ? matchingRefs.map((m) => m.orderNumber) : undefined;

  const users = db.prepare('SELECT id, name, name_ar, role_id, default_warehouse_id FROM users WHERE is_active = 1 ORDER BY name').all();
  const warehouses = db.prepare('SELECT id, code, name, name_ar FROM warehouses WHERE is_active = 1 ORDER BY code').all();

  res.json(
    redactFinancialsForUser(
      { orders: paged, total, page, pageSize, summary, users, warehouses, matchingRefs, matchingOrderIds, matchingOrderNumbers },
      req.user!
    )
  );
});

function evaluateOrderBulkEligibility(orderId: string, action: string, user: NonNullable<AuthedRequest['user']>) {
  const order = db
    .prepare(
      `SELECT so.*, c.is_on_hold, c.hold_reason
       FROM sales_orders so JOIN customers c ON c.id = so.customer_id
       WHERE so.id = ? AND so.deleted_at IS NULL`
    )
    .get(orderId) as Record<string, any> | undefined;

  if (!order) {
    return { eligible: false as const, orderId, orderNumber: orderId, reason: 'Sales order not found.' };
  }
  const orderNumber = String(order.order_number);

  switch (action) {
    case 'print_context': {
      if (!hasPermission(user, 'print.execute')) {
        return { eligible: false as const, orderId, orderNumber, reason: 'Missing print.execute permission.' };
      }
      return { eligible: true as const, orderId, orderNumber, order };
    }
    case 'approve': {
      if (!hasPermission(user, 'operations.review')) {
        return { eligible: false as const, orderId, orderNumber, reason: 'Missing operations.review permission.' };
      }
      if (!['Pending Review', 'On Hold'].includes(String(order.status))) {
        return { eligible: false as const, orderId, orderNumber, reason: `Status "${order.status}" cannot be approved.` };
      }
      if (Number(order.is_on_hold) === 1) {
        return { eligible: false as const, orderId, orderNumber, reason: `Customer on hold (${order.hold_reason || 'Hold'}).` };
      }
      return { eligible: true as const, orderId, orderNumber, order };
    }
    case 'allocate': {
      if (!hasPermission(user, 'allocation.execute')) {
        return { eligible: false as const, orderId, orderNumber, reason: 'Missing allocation.execute permission.' };
      }
      if (!['Approved', 'On Hold'].includes(String(order.status))) {
        return { eligible: false as const, orderId, orderNumber, reason: `Must be Approved before allocation (current: ${order.status}).` };
      }
      const lines = db.prepare('SELECT * FROM sales_order_lines WHERE sales_order_id = ?').all(orderId) as Array<Record<string, any>>;
      for (const l of lines) {
        const needed = Number(l.ordered_qty) - Number(l.allocated_qty);
        if (needed <= 0) continue;
        const availRow = db
          .prepare(
            `SELECT COALESCE(SUM(i.physical_qty - i.reserved_qty - i.blocked_qty - i.damaged_qty), 0) AS avail
             FROM inventory i JOIN warehouse_locations wl ON wl.id = i.location_id
             WHERE i.product_id = ? AND i.warehouse_id = ? AND wl.is_blocked = 0`
          )
          .get(l.product_id, l.warehouse_id) as { avail: number };
        if (Number(availRow.avail) < needed) {
          return {
            eligible: false as const,
            orderId,
            orderNumber,
            reason: `Shortage for ${l.item_code} in ${l.warehouse_id} (need ${needed}, avail ${availRow.avail}).`,
          };
        }
      }
      return { eligible: true as const, orderId, orderNumber, order };
    }
    case 'create_picking': {
      if (!hasPermission(user, 'picking.execute')) {
        return { eligible: false as const, orderId, orderNumber, reason: 'Missing picking.execute permission.' };
      }
      if (!['Allocated', 'Picking Pending'].includes(String(order.status))) {
        return { eligible: false as const, orderId, orderNumber, reason: `Must be Allocated first (current: ${order.status}).` };
      }
      const lines = db
        .prepare('SELECT DISTINCT warehouse_id FROM sales_order_lines WHERE sales_order_id = ? AND allocated_qty > 0')
        .all(orderId) as Array<{ warehouse_id: string }>;
      if (lines.length === 0) {
        return { eligible: false as const, orderId, orderNumber, reason: 'No allocated lines ready for picking.' };
      }
      for (const lw of lines) {
        if (!canAccessWarehouse(user, lw.warehouse_id, 'pick')) {
          return { eligible: false as const, orderId, orderNumber, reason: `No picking permission in warehouse ${lw.warehouse_id}.` };
        }
      }
      return { eligible: true as const, orderId, orderNumber, order };
    }
    case 'assign_user': {
      if (!hasPermission(user, 'orders.write') && !hasPermission(user, 'operations.review') && !hasPermission(user, 'picking.supervise')) {
        return { eligible: false as const, orderId, orderNumber, reason: 'Permission denied to assign responsible user.' };
      }
      return { eligible: true as const, orderId, orderNumber, order };
    }
    default:
      return { eligible: false as const, orderId, orderNumber, reason: `Unsupported bulk action: ${action}` };
  }
}

homeAndSalesRouter.post('/orders/bulk-validate', requireAuth, (req: AuthedRequest, res) => {
  const { orderIds, action } = req.body || {};
  if (!Array.isArray(orderIds) || orderIds.length === 0 || !action) {
    res.status(400).json({ error: 'orderIds array and action are required.' });
    return;
  }

  const eligible: Array<{ orderId: string; orderNumber: string }> = [];
  const blocked: Array<{ orderId: string; orderNumber: string; reason: string }> = [];

  for (const oid of orderIds) {
    const check = evaluateOrderBulkEligibility(String(oid), String(action), req.user!);
    if (check.eligible) {
      eligible.push({ orderId: check.orderId, orderNumber: check.orderNumber });
    } else {
      blocked.push({ orderId: check.orderId, orderNumber: check.orderNumber, reason: check.reason });
    }
  }

  res.json({ action, eligible, blocked });
});

homeAndSalesRouter.post('/orders/bulk-action', requireAuth, (req: AuthedRequest, res) => {
  const { orderIds, action, targetUserId, notes } = req.body || {};
  if (!Array.isArray(orderIds) || orderIds.length === 0 || !action) {
    res.status(400).json({ error: 'orderIds array and action are required.' });
    return;
  }

  const succeeded: Array<{ orderId: string; orderNumber: string; detail: string }> = [];
  const blocked: Array<{ orderId: string; orderNumber: string; reason: string }> = [];
  const now = new Date().toISOString().replace('T', ' ').substring(0, 19);

  for (const rawId of orderIds) {
    const oid = String(rawId);
    const check = evaluateOrderBulkEligibility(oid, String(action), req.user!);
    if (!check.eligible) {
      blocked.push({ orderId: check.orderId, orderNumber: check.orderNumber, reason: check.reason });
      continue;
    }

    try {
      if (action === 'approve') {
        withTransaction(() => {
          const tr = validateAndTransitionOrder({
            orderId: oid,
            toStatus: 'Approved',
            user: req.user!,
            reason: notes || 'Bulk Operations Approval',
          });
          if (!tr.ok) throw new Error(tr.error);
          db.prepare('UPDATE sales_orders SET approved_by = ?, approval_date = ?, confirm_date = ? WHERE id = ?').run(
            req.user!.name,
            now,
            now,
            oid
          );
          db.prepare(
            `INSERT INTO operations_reviews (id, sales_order_id, reviewed_by, decision, customer_hold_checked, documents_checked, notes, reviewed_at)
             VALUES (?, ?, ?, 'Approve', 1, 1, ?, ?)`
          ).run(`OPR-${Date.now()}-${crypto.randomBytes(2).toString('hex')}`, oid, req.user!.name, notes || 'Bulk approval', now);
          logAudit(req.user!, 'Operations', 'BULK_APPROVE', 'SalesOrder', oid, check.orderNumber, 'Approved via Control Center bulk action', req.ip);
        });
        succeeded.push({ orderId: oid, orderNumber: check.orderNumber, detail: 'Approved' });
      } else if (action === 'allocate') {
        withTransaction(() => {
          const lines = db.prepare('SELECT * FROM sales_order_lines WHERE sales_order_id = ?').all(oid) as Array<Record<string, any>>;
          for (const line of lines) {
            let remaining = Number(line.ordered_qty) - Number(line.allocated_qty);
            if (remaining <= 0) continue;
            const prod = db.prepare('SELECT standard_cost FROM products WHERE id = ?').get(line.product_id) as { standard_cost: number };
            const invRows = db
              .prepare(
                `SELECT i.*, wl.code AS loc_code
                 FROM inventory i JOIN warehouse_locations wl ON wl.id = i.location_id
                 WHERE i.product_id = ? AND i.warehouse_id = ? AND wl.is_blocked = 0
                 ORDER BY (i.physical_qty - i.reserved_qty - i.blocked_qty - i.damaged_qty) DESC`
              )
              .all(line.product_id, line.warehouse_id) as Array<Record<string, any>>;
            for (const inv of invRows) {
              if (remaining <= 0) break;
              const avail = Number(inv.physical_qty) - Number(inv.reserved_qty) - Number(inv.blocked_qty) - Number(inv.damaged_qty);
              if (avail <= 0) continue;
              const take = Math.min(remaining, avail);
              db.prepare('UPDATE inventory SET reserved_qty = reserved_qty + ?, last_updated = ? WHERE id = ?').run(take, now, inv.id);
              db.prepare(
                `INSERT INTO inventory_reservations (id, sales_order_id, sales_order_line_id, product_id, warehouse_id, location_id, quantity, status, created_at, created_by)
                 VALUES (?, ?, ?, ?, ?, ?, ?, 'Active', ?, ?)`
              ).run(`RES-${Date.now()}-${crypto.randomBytes(2).toString('hex')}`, oid, line.id, line.product_id, line.warehouse_id, inv.location_id, take, now, req.user!.name);
              db.prepare(
                `INSERT INTO allocations (id, sales_order_id, sales_order_line_id, product_id, warehouse_id, location_id, allocated_qty, shortage_qty, status, allocated_by, allocated_at)
                 VALUES (?, ?, ?, ?, ?, ?, ?, 0, 'Allocated', ?, ?)`
              ).run(`ALC-${Date.now()}-${crypto.randomBytes(2).toString('hex')}`, oid, line.id, line.product_id, line.warehouse_id, inv.location_id, take, req.user!.name, now);
              const txNum = nextSequenceCode('inventory_transactions', 'tx_number', 'TX-2026-', 4);
              db.prepare(
                `INSERT INTO inventory_transactions (id, tx_number, timestamp, product_id, product_code, warehouse_id, source_location_id, destination_location_id, quantity, unit_cost, tx_type, ref_doc_type, ref_doc_number, user_id, user_name, reason)
                 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'ALLOCATION_RESERVE', 'SO', ?, ?, ?, ?)`
              ).run(`TX-${Date.now()}-${crypto.randomBytes(2).toString('hex')}`, txNum, now, line.product_id, line.item_code, line.warehouse_id, inv.location_id, inv.location_id, take, prod?.standard_cost || 0, check.orderNumber, req.user!.id, req.user!.name, `Bulk reserved for ${check.orderNumber}`);
              db.prepare("UPDATE sales_order_lines SET allocated_qty = allocated_qty + ?, line_status = 'Allocated' WHERE id = ?").run(take, line.id);
              remaining -= take;
            }
            if (remaining > 0) throw new Error(`Shortage for ${line.item_code}`);
          }
          const tr = validateAndTransitionOrder({ orderId: oid, toStatus: 'Allocated', user: req.user!, reason: 'Bulk Allocation completed' });
          if (!tr.ok) throw new Error(tr.error);
          logAudit(req.user!, 'Operations', 'BULK_ALLOCATE', 'SalesOrder', oid, check.orderNumber, 'Allocated stock via bulk action', req.ip);
        });
        succeeded.push({ orderId: oid, orderNumber: check.orderNumber, detail: 'Allocated' });
      } else if (action === 'create_picking') {
        withTransaction(() => {
          const whRows = db
            .prepare('SELECT DISTINCT warehouse_id FROM sales_order_lines WHERE sales_order_id = ? AND allocated_qty > 0')
            .all(oid) as Array<{ warehouse_id: string }>;
          for (const wr of whRows) {
            const existingPk = db
              .prepare("SELECT id FROM picking_orders WHERE sales_order_id = ? AND warehouse_id = ? AND status != 'Picking Reversed'")
              .get(oid, wr.warehouse_id);
            if (existingPk) continue;
            const lines = db
              .prepare('SELECT * FROM sales_order_lines WHERE sales_order_id = ? AND warehouse_id = ? AND allocated_qty > 0')
              .all(oid, wr.warehouse_id) as Array<Record<string, any>>;
            const plId = `PL-${Date.now()}-${crypto.randomBytes(2).toString('hex')}`;
            const plNum = nextSequenceCode('picking_orders', 'picking_number', 'PL-2026-', 4);
            const sessId = `PKS-${Date.now()}-${crypto.randomBytes(2).toString('hex')}`;
            const sessNum = nextSequenceCode('picking_sessions', 'session_number', 'SESS-2026-', 4);
            db.prepare(
              `INSERT INTO picking_orders (id, picking_number, sales_order_id, sales_order_number, warehouse_id, status, picker_name, assigned_picker_id, assigned_picker_name, supervisor_name, warehouse_responsible_id, warehouse_responsible_name, session_id, created_at, printed_count, notes, version)
               VALUES (?, ?, ?, ?, ?, 'Picking List Created', ?, ?, ?, ?, ?, ?, ?, ?, 0, 'Created via Bulk Picking Action (NOT yet picked)', 1)`
            ).run(plId, plNum, oid, check.orderNumber, wr.warehouse_id, req.user!.name, req.user!.id, req.user!.name, req.user!.name, req.user!.id, req.user!.name, sessId, now);
            db.prepare(
              `INSERT INTO picking_sessions (id, session_number, picking_order_id, sales_order_id, warehouse_id, assigned_picker_id, assigned_picker_name, status, started_at, device_info, notes)
               VALUES (?, ?, ?, ?, ?, ?, ?, 'Created', ?, ?, 'Bulk created session')`
            ).run(sessId, sessNum, plId, oid, wr.warehouse_id, req.user!.id, req.user!.name, now, req.headers['user-agent']?.slice(0, 80) || 'Web');
            const insLine = db.prepare(
              `INSERT INTO picking_lines (id, picking_order_id, sales_order_line_id, product_id, item_code, search_name, barcode, location_code, requested_qty, picked_qty, line_status, picking_session_id)
               VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 'Not Picked', ?)`
            );
            for (let i = 0; i < lines.length; i++) {
              const l = lines[i];
              const alloc = db.prepare('SELECT wl.code FROM allocations a JOIN warehouse_locations wl ON wl.id = a.location_id WHERE a.sales_order_line_id = ? LIMIT 1').get(l.id) as { code: string } | undefined;
              insLine.run(`PT-${Date.now()}-${i}-${crypto.randomBytes(2).toString('hex')}`, plId, l.id, l.product_id, l.item_code, l.search_name, l.barcode, alloc?.code || l.requested_location || 'FAST-PICK-A01', l.allocated_qty, sessId);
            }
          }
          if (check.order.status === 'Allocated') {
            validateAndTransitionOrder({ orderId: oid, toStatus: 'Picking Pending', user: req.user!, reason: 'Picking tasks created via bulk action' });
          }
          logAudit(req.user!, 'Picking', 'BULK_CREATE_PICK_LIST', 'SalesOrder', oid, check.orderNumber, 'Created warehouse-split picking tasks', req.ip);
        });
        succeeded.push({ orderId: oid, orderNumber: check.orderNumber, detail: 'Picking Task(s) Created' });
      } else if (action === 'assign_user') {
        const targetUser = targetUserId
          ? (db.prepare('SELECT id, name FROM users WHERE id = ? AND is_active = 1').get(String(targetUserId)) as { id: string; name: string } | undefined)
          : { id: req.user!.id, name: req.user!.name };
        if (!targetUser) {
          blocked.push({ orderId: oid, orderNumber: check.orderNumber, reason: 'Target user not found.' });
          continue;
        }
        db.prepare('UPDATE sales_orders SET assigned_user_id = ?, assigned_user_name = ?, last_action = ?, last_action_at = ? WHERE id = ?')
          .run(targetUser.id, targetUser.name, `Assigned to ${targetUser.name}`, now, oid);
        logAudit(req.user!, 'Operations', 'BULK_ASSIGN_USER', 'SalesOrder', oid, check.orderNumber, `Assigned order to ${targetUser.name}`, req.ip);
        succeeded.push({ orderId: oid, orderNumber: check.orderNumber, detail: `Assigned to ${targetUser.name}` });
      }
    } catch (err: any) {
      blocked.push({ orderId: oid, orderNumber: check.orderNumber, reason: err?.message || 'Execution blocked' });
    }
  }

  res.json({ action, succeeded, blocked });
});

// --- SALES ORDERS (Paginated, Sorted, Filtered) ---
homeAndSalesRouter.get('/orders', requireAuth, requirePermission('orders.read'), (req: AuthedRequest, res) => {
  const page = Math.max(1, parseInt(String(req.query.page || '1'), 10));
  const pageSize = Math.min(100, Math.max(1, parseInt(String(req.query.pageSize || '15'), 10)));
  const status = String(req.query.status || '');
  const warehouseId = String(req.query.warehouseId || '');
  const customerId = String(req.query.customerId || '');
  const search = String(req.query.search || '').trim();
  const dateFrom = String(req.query.dateFrom || '');
  const dateTo = String(req.query.dateTo || '');
  const sortByRaw = String(req.query.sortBy || 'order_date');
  const sortDir = String(req.query.sortDir || 'DESC').toUpperCase() === 'ASC' ? 'ASC' : 'DESC';

  const allowedSorts: Record<string, string> = {
    order_number: 'so.order_number',
    order_date: 'so.order_date',
    status: 'so.status',
    priority: 'so.priority',
    total_amount: 'so.total_amount',
  };
  const sortCol = allowedSorts[sortByRaw] || 'so.order_date';

  const clauses = ['so.deleted_at IS NULL'];
  const params: SQLInputValue[] = [];

  if (status && status !== 'All') {
    clauses.push('so.status = ?');
    params.push(status);
  }
  if (warehouseId && warehouseId !== 'ALL') {
    clauses.push('(so.warehouse_id = ? OR EXISTS (SELECT 1 FROM sales_order_lines sol WHERE sol.sales_order_id = so.id AND sol.warehouse_id = ?))');
    params.push(warehouseId, warehouseId);
  }
  if (customerId) {
    clauses.push('so.customer_id = ?');
    params.push(customerId);
  }
  if (dateFrom) {
    clauses.push('so.order_date >= ?');
    params.push(dateFrom);
  }
  if (dateTo) {
    clauses.push('so.order_date <= ?');
    params.push(dateTo + ' 23:59:59');
  }
  if (search) {
    clauses.push('(so.order_number LIKE ? OR c.name LIKE ? OR c.name_ar LIKE ? OR c.code LIKE ?)');
    const like = `%${search}%`;
    params.push(like, like, like, like);
  }

  const whereSql = 'WHERE ' + clauses.join(' AND ');
  const totalRow = db
    .prepare(`SELECT COUNT(*) AS cnt FROM sales_orders so JOIN customers c ON c.id = so.customer_id ${whereSql}`)
    .get(...params) as { cnt: number };

  const orders = db
    .prepare(
      `SELECT so.*, c.code AS customer_code, c.name AS customer_name, c.name_ar AS customer_name_ar,
              c.is_on_hold AS customer_on_hold, c.hold_reason AS customer_hold_reason,
              c.weekly_holiday AS customer_weekly_holiday, c.delivery_schedule AS customer_delivery_schedule,
              c.special_non_delivery_dates AS customer_special_non_delivery_dates,
              c.delivery_restrictions AS customer_delivery_restrictions, c.holiday_notes AS customer_holiday_notes,
              w.name AS warehouse_name
       FROM sales_orders so
       JOIN customers c ON c.id = so.customer_id
       JOIN warehouses w ON w.id = so.warehouse_id
       ${whereSql}
       ORDER BY ${sortCol} ${sortDir}
       LIMIT ? OFFSET ?`
    )
    .all(...params, pageSize, (page - 1) * pageSize) as Array<Record<string, any>>;

  // Load lines for returned page efficiently (avoid N+1)
  if (orders.length > 0) {
    const ids = orders.map((o) => String(o.id));
    const placeholders = ids.map(() => '?').join(',');
    const allLines = db
      .prepare(`SELECT * FROM sales_order_lines WHERE sales_order_id IN (${placeholders})`)
      .all(...ids) as Array<Record<string, any>>;

    const linesByOrder = new Map<string, Array<Record<string, any>>>();
    for (const l of allLines) {
      const oid = String(l.sales_order_id);
      if (!linesByOrder.has(oid)) linesByOrder.set(oid, []);
      linesByOrder.get(oid)!.push(l);
    }
    for (const o of orders) {
      o.lines = linesByOrder.get(String(o.id)) || [];
    }
  }

  res.json(redactFinancialsForUser({ orders, total: totalRow.cnt, page, pageSize }, req.user!));
});

homeAndSalesRouter.get('/orders/:id', requireAuth, requirePermission('orders.read'), (req: AuthedRequest, res) => {
  const order = db
    .prepare(
      `SELECT so.*, c.code AS customer_code, c.name AS customer_name, c.name_ar AS customer_name_ar,
              c.is_on_hold AS customer_on_hold, c.hold_reason AS customer_hold_reason, c.address AS customer_address, c.phone AS customer_phone,
              c.weekly_holiday AS customer_weekly_holiday, c.delivery_schedule AS customer_delivery_schedule,
              c.special_non_delivery_dates AS customer_special_non_delivery_dates,
              c.delivery_restrictions AS customer_delivery_restrictions, c.holiday_notes AS customer_holiday_notes,
              w.name AS warehouse_name, w.name_ar AS warehouse_name_ar
       FROM sales_orders so
       JOIN customers c ON c.id = so.customer_id
       JOIN warehouses w ON w.id = so.warehouse_id
       WHERE so.id = ? AND so.deleted_at IS NULL`
    )
    .get(req.params.id) as Record<string, any> | undefined;

  if (!order) {
    res.status(404).json({ error: 'Sales order not found' });
    return;
  }

  order.lines = db
    .prepare(
      `SELECT sol.*, w.name AS warehouse_name, w.name_ar AS warehouse_name_ar,
              MAX(0, sol.ordered_qty - sol.picked_qty) AS remaining_pick_qty
       FROM sales_order_lines sol
       LEFT JOIN warehouses w ON w.id = sol.warehouse_id
       WHERE sol.sales_order_id = ?`
    )
    .all(req.params.id);
  order.history = db
    .prepare('SELECT * FROM order_status_history WHERE sales_order_id = ? ORDER BY changed_at ASC')
    .all(req.params.id);
  order.reviews = db
    .prepare('SELECT * FROM operations_reviews WHERE sales_order_id = ? ORDER BY reviewed_at DESC')
    .all(req.params.id);

  const pickingOrders = db
    .prepare(
      `SELECT pk.*, w.name AS warehouse_name, w.name_ar AS warehouse_name_ar
       FROM picking_orders pk JOIN warehouses w ON w.id = pk.warehouse_id
       WHERE pk.sales_order_id = ? ORDER BY pk.created_at DESC`
    )
    .all(req.params.id) as Array<Record<string, any>>;
  for (const pk of pickingOrders) {
    pk.lines = db.prepare('SELECT *, MAX(0, requested_qty - picked_qty) AS remaining_qty FROM picking_lines WHERE picking_order_id = ?').all(pk.id);
  }
  order.pickingOrders = pickingOrders;
  order.pickingSessions = db
    .prepare('SELECT * FROM picking_sessions WHERE sales_order_id = ? ORDER BY started_at DESC')
    .all(req.params.id);
  order.pickingTransactions = db
    .prepare('SELECT * FROM picking_transactions WHERE sales_order_id = ? ORDER BY created_at DESC')
    .all(req.params.id);
  order.pickingAssignmentHistory = db
    .prepare('SELECT * FROM picking_assignment_history WHERE sales_order_id = ? ORDER BY reassigned_at DESC')
    .all(req.params.id);
  order.printHistory = db
    .prepare('SELECT * FROM print_jobs WHERE order_number = ? ORDER BY printed_at DESC')
    .all(order.order_number);
  order.invoices = db
    .prepare('SELECT * FROM invoices WHERE sales_order_id = ? ORDER BY issue_date DESC')
    .all(req.params.id);
  order.shippingOrder = db.prepare('SELECT * FROM shipping_orders WHERE sales_order_id = ?').get(req.params.id) || null;
  order.pod = db.prepare('SELECT * FROM delivery_confirmations WHERE sales_order_id = ? ORDER BY confirmed_at DESC LIMIT 1').get(req.params.id) || null;
  order.calendarMeta = computeDateCalendarMeta(order.confirm_date || order.order_date);

  res.json(redactFinancialsForUser({ order }, req.user!));
});

homeAndSalesRouter.post('/orders', requireAuth, requirePermission('orders.write'), (req: AuthedRequest, res) => {
  const { customerId, requiredDeliveryDate, deliveryMethod, warehouseId, priority, notes, lines, submitForReview } =
    req.body || {};

  if (!customerId || !Array.isArray(lines) || lines.length === 0) {
    res.status(400).json({ error: 'Customer and at least one order line are required.' });
    return;
  }

  const customer = db.prepare('SELECT * FROM customers WHERE id = ? AND deleted_at IS NULL').get(customerId) as
    | Record<string, any>
    | undefined;
  if (!customer) {
    res.status(404).json({ error: 'Customer not found.' });
    return;
  }

  const vatRow = db.prepare("SELECT value FROM system_settings WHERE key = 'vat_rate'").get() as { value: string } | undefined;
  const vatRate = vatRow ? parseFloat(vatRow.value) || 14 : 14;

  const orderId = `SO-${Date.now()}`;
  const now = new Date().toISOString().replace('T', ' ').substring(0, 19);
  const initialStatus = submitForReview === false ? 'Draft' : 'Pending Review';

  const result = withTransaction(() => {
    const orderNumber = nextSequenceCode('sales_orders', 'order_number', 'SO-2026-', 4);

    let subtotal = 0;
    let discountAmount = 0;

    const preparedLines: Array<{
      id: string;
      productId: string;
      itemCode: string;
      searchName: string;
      nameAr: string;
      description: string;
      barcode: string;
      unit: string;
      warehouseId: string;
      requestedLocation: string | null;
      orderedQty: number;
      unitPrice: number;
      discountPct: number;
      taxPct: number;
      lineTotal: number;
    }> = [];

    for (let i = 0; i < lines.length; i++) {
      const l = lines[i];
      const qty = parseInt(String(l.orderedQty || l.quantity || 0), 10);
      if (qty <= 0) throw new Error('Ordered quantity must be greater than 0.');

      const prod = db
        .prepare(
          `SELECT p.*, pb.barcode
           FROM products p
           LEFT JOIN product_barcodes pb ON pb.product_id = p.id AND pb.is_primary = 1
           WHERE p.id = ? AND p.deleted_at IS NULL`
        )
        .get(l.productId || l.itemId) as Record<string, any> | undefined;

      if (!prod) throw new Error(`Product not found: ${l.productId || l.itemId}`);

      const unitPrice = Number(prod.selling_price || 0);
      const discPct = Math.min(50, Math.max(0, Number(l.discountPct || 0)));
      const gross = unitPrice * qty;
      const disc = gross * (discPct / 100);
      const net = gross - disc;
      const lineTotal = net * (1 + vatRate / 100);

      subtotal += net;
      discountAmount += disc;

      preparedLines.push({
        id: `SOL-${Date.now()}-${i}-${crypto.randomBytes(2).toString('hex')}`,
        productId: String(prod.id),
        itemCode: String(prod.code),
        searchName: String(prod.search_name),
        nameAr: String(prod.name_ar),
        description: String(prod.description || ''),
        barcode: String(prod.barcode || ''),
        unit: String(prod.unit_of_measure),
        warehouseId: String(l.warehouseId || warehouseId || 'WH-ANS1'),
        requestedLocation: l.requestedLocation ? String(l.requestedLocation) : String(prod.default_location_code || ''),
        orderedQty: qty,
        unitPrice,
        discountPct: discPct,
        taxPct: vatRate,
        lineTotal: Math.round(lineTotal * 100) / 100,
      });
    }

    const taxAmount = Math.round(subtotal * (vatRate / 100) * 100) / 100;
    const totalAmount = Math.round((subtotal + taxAmount) * 100) / 100;

    db.prepare(
      `INSERT INTO sales_orders (id, order_number, customer_id, order_date, created_at, required_delivery_date, delivery_method, warehouse_id, sales_rep_id, sales_rep_name, assigned_user_id, assigned_user_name, priority, status, picking_status, packing_status, shipping_status, last_action, last_action_at, notes, subtotal, tax_amount, discount_amount, total_amount, created_by, version, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'Not Picked', 'Not Packed', 'Not Shipped', ?, ?, ?, ?, ?, ?, ?, ?, 1, ?)`
    ).run(
      orderId,
      orderNumber,
      customerId,
      now,
      now,
      requiredDeliveryDate || '2026-12-07',
      deliveryMethod || 'Customer Warehouse Delivery',
      warehouseId || 'WH-ANS1',
      req.user!.id,
      req.user!.name,
      req.user!.id,
      req.user!.name,
      priority || 'Normal',
      initialStatus,
      'Sales Order Created',
      now,
      notes || '',
      subtotal,
      taxAmount,
      discountAmount,
      totalAmount,
      req.user!.name,
      now
    );

    const insLine = db.prepare(
      `INSERT INTO sales_order_lines (id, sales_order_id, product_id, item_code, search_name, name_ar, description, barcode, unit, warehouse_id, requested_location, ordered_qty, unit_price, discount_pct, tax_pct, line_total, line_status)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'Pending')`
    );
    for (const pl of preparedLines) {
      insLine.run(
        pl.id,
        orderId,
        pl.productId,
        pl.itemCode,
        pl.searchName,
        pl.nameAr,
        pl.description,
        pl.barcode,
        pl.unit,
        pl.warehouseId,
        pl.requestedLocation,
        pl.orderedQty,
        pl.unitPrice,
        pl.discountPct,
        pl.taxPct,
        pl.lineTotal
      );
    }

    db.prepare(
      `INSERT INTO order_status_history (id, sales_order_id, from_status, to_status, changed_by_id, changed_by_name, changed_at, reason)
       VALUES (?, ?, NULL, ?, ?, ?, ?, ?)`
    ).run(`OSH-${Date.now()}`, orderId, initialStatus, req.user!.id, req.user!.name, now, 'Sales Order created');

    if (initialStatus === 'Pending Review') {
      db.prepare(
        `INSERT INTO notifications (id, department, title, title_ar, message, message_ar, severity, ref_type, ref_id, is_read, created_at)
         VALUES (?, 'Operations', 'New Sales Order for Review', 'أمر بيع جديد للمراجعة', ?, ?, 'info', 'SO', ?, 0, ?)`
      ).run(
        `NOTIF-${Date.now()}`,
        `${orderNumber} submitted for Operations review.`,
        `تم إرسال الطلب ${orderNumber} لمراجعة العمليات.`,
        orderId,
        now
      );
    }

    logAudit(req.user!, 'Sales', 'CREATE_SALES_ORDER', 'SalesOrder', orderId, orderNumber, `Created order with ${preparedLines.length} lines`, req.ip);
    return { orderId, orderNumber };
  });

  res.status(201).json(result);
});

// Edit order lines/details (blocked once in execution unless Admin/Ops override before picking)
homeAndSalesRouter.put('/orders/:id', requireAuth, requirePermission('orders.write'), (req: AuthedRequest, res) => {
  const { deliveryMethod, priority, requiredDeliveryDate, notes, lines, expectedVersion, submitForReview } = req.body || {};

  const order = db.prepare('SELECT * FROM sales_orders WHERE id = ? AND deleted_at IS NULL').get(req.params.id) as
    | Record<string, any>
    | undefined;
  if (!order) {
    res.status(404).json({ error: 'Order not found' });
    return;
  }

  if (expectedVersion !== undefined && Number(order.version) !== Number(expectedVersion)) {
    res.status(409).json({
      error: `Concurrency conflict: Order ${order.order_number} was updated by another user. Please refresh.`,
    });
    return;
  }

  const editableStatuses = ['Draft', 'Pending Review', 'On Hold'];
  if (!editableStatuses.includes(String(order.status))) {
    res.status(422).json({
      error: `Order ${order.order_number} cannot be edited in "${order.status}" stage. Modifications require cancellation or exception reversal.`,
    });
    return;
  }

  const now = new Date().toISOString().replace('T', ' ').substring(0, 19);
  const vatRow = db.prepare("SELECT value FROM system_settings WHERE key = 'vat_rate'").get() as { value: string } | undefined;
  const vatRate = vatRow ? parseFloat(vatRow.value) || 14 : 14;

  withTransaction(() => {
    let subtotal = Number(order.subtotal);
    let discountAmount = Number(order.discount_amount);
    let taxAmount = Number(order.tax_amount);
    let totalAmount = Number(order.total_amount);

    if (Array.isArray(lines) && lines.length > 0) {
      db.prepare('DELETE FROM sales_order_lines WHERE sales_order_id = ?').run(order.id);
      subtotal = 0;
      discountAmount = 0;

      const insLine = db.prepare(
        `INSERT INTO sales_order_lines (id, sales_order_id, product_id, item_code, search_name, name_ar, description, barcode, unit, warehouse_id, requested_location, ordered_qty, unit_price, discount_pct, tax_pct, line_total, line_status)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'Pending')`
      );

      for (let i = 0; i < lines.length; i++) {
        const l = lines[i];
        const qty = parseInt(String(l.orderedQty || l.quantity || 1), 10);
        const prod = db
          .prepare(
            `SELECT p.*, pb.barcode FROM products p LEFT JOIN product_barcodes pb ON pb.product_id = p.id AND pb.is_primary = 1 WHERE p.id = ?`
          )
          .get(l.productId || l.itemId) as Record<string, any>;
        if (!prod) throw new Error(`Product not found: ${l.productId}`);

        const unitPrice = Number(prod.selling_price || 0);
        const discPct = Math.min(50, Math.max(0, Number(l.discountPct || 0)));
        const gross = unitPrice * qty;
        const disc = gross * (discPct / 100);
        const net = gross - disc;
        const lineTotal = Math.round(net * (1 + vatRate / 100) * 100) / 100;

        subtotal += net;
        discountAmount += disc;

        insLine.run(
          `SOL-${Date.now()}-${i}`,
          order.id,
          prod.id,
          prod.code,
          prod.search_name,
          prod.name_ar,
          prod.description || '',
          prod.barcode || '',
          prod.unit_of_measure,
          l.warehouseId || order.warehouse_id,
          l.requestedLocation || prod.default_location_code || '',
          qty,
          unitPrice,
          discPct,
          vatRate,
          lineTotal
        );
      }
      taxAmount = Math.round(subtotal * (vatRate / 100) * 100) / 100;
      totalAmount = Math.round((subtotal + taxAmount) * 100) / 100;
    }

    const nextStatus = submitForReview && order.status === 'Draft' ? 'Pending Review' : String(order.status);
    const newVersion = Number(order.version) + 1;

    db.prepare(
      `UPDATE sales_orders
       SET delivery_method = ?, priority = ?, required_delivery_date = ?, notes = ?,
           subtotal = ?, tax_amount = ?, discount_amount = ?, total_amount = ?,
           status = ?, version = ?, updated_at = ?
       WHERE id = ?`
    ).run(
      deliveryMethod || order.delivery_method,
      priority || order.priority,
      requiredDeliveryDate || order.required_delivery_date,
      notes !== undefined ? notes : order.notes,
      subtotal,
      taxAmount,
      discountAmount,
      totalAmount,
      nextStatus,
      newVersion,
      now,
      order.id
    );

    logAudit(req.user!, 'Sales', 'UPDATE_SALES_ORDER', 'SalesOrder', String(order.id), String(order.order_number), 'Updated sales order details/lines', req.ip);
  });

  res.json({ ok: true });
});

homeAndSalesRouter.post('/orders/:id/cancel', requireAuth, requirePermission('orders.cancel'), (req: AuthedRequest, res) => {
  const reason = String(req.body?.reason || '').trim();
  if (!reason) {
    res.status(400).json({ error: 'Cancellation reason is mandatory.' });
    return;
  }

  const out = withTransaction(() => {
    const tr = validateAndTransitionOrder({
      orderId: String(req.params.id),
      toStatus: 'Cancelled',
      user: req.user!,
      expectedVersion: req.body?.expectedVersion,
      reason,
    });
    if (!tr.ok) return tr;

    // Release any active inventory reservations
    const activeRes = db
      .prepare("SELECT * FROM inventory_reservations WHERE sales_order_id = ? AND status = 'Active'")
      .all(req.params.id) as Array<Record<string, any>>;

    const now = new Date().toISOString().replace('T', ' ').substring(0, 19);
    for (const r of activeRes) {
      db.prepare('UPDATE inventory SET reserved_qty = MAX(0, reserved_qty - ?), last_updated = ? WHERE product_id = ? AND warehouse_id = ? AND location_id = ?')
        .run(r.quantity, now, r.product_id, r.warehouse_id, r.location_id);
      db.prepare("UPDATE inventory_reservations SET status = 'Released' WHERE id = ?").run(r.id);

      const txNum = nextSequenceCode('inventory_transactions', 'tx_number', 'TX-2026-', 4);
      const prod = db.prepare('SELECT code, standard_cost FROM products WHERE id = ?').get(r.product_id) as { code: string; standard_cost: number };
      db.prepare(
        `INSERT INTO inventory_transactions (id, tx_number, timestamp, product_id, product_code, warehouse_id, source_location_id, quantity, unit_cost, tx_type, ref_doc_type, ref_doc_number, user_id, user_name, reason)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'ALLOCATION_RELEASE', 'SO', ?, ?, ?, ?)`
      ).run(
        `TX-${Date.now()}-${crypto.randomBytes(2).toString('hex')}`,
        txNum,
        now,
        r.product_id,
        prod.code,
        r.warehouse_id,
        r.location_id,
        r.quantity,
        prod.standard_cost,
        String(req.params.id),
        req.user!.id,
        req.user!.name,
        `Order cancelled: ${reason}`
      );
    }

    logAudit(req.user!, 'Sales', 'CANCEL_SALES_ORDER', 'SalesOrder', String(req.params.id), String(req.params.id), reason, req.ip);
    return tr;
  });

  if (!out.ok) {
    res.status(out.code).json({ error: out.error });
    return;
  }
  res.json({ ok: true });
});

// --- SAVED FILTERS ---
homeAndSalesRouter.get('/saved-filters', requireAuth, (req: AuthedRequest, res) => {
  const page = String(req.query.page || '');
  const filters = db
    .prepare("SELECT * FROM saved_filters WHERE user_id = ? AND (? = '' OR page = ?) ORDER BY created_at DESC")
    .all(req.user!.id, page, page);
  res.json({ filters });
});

homeAndSalesRouter.post('/saved-filters', requireAuth, (req: AuthedRequest, res) => {
  const { page, name, filterJson } = req.body || {};
  if (!page || !name) {
    res.status(400).json({ error: 'Filter name and page are required.' });
    return;
  }
  const id = `FLT-${Date.now()}`;
  db.prepare('INSERT INTO saved_filters (id, user_id, page, name, filter_json, created_at) VALUES (?, ?, ?, ?, ?, ?)')
    .run(id, req.user!.id, String(page), String(name), JSON.stringify(filterJson || {}), new Date().toISOString());
  res.status(201).json({ id });
});

homeAndSalesRouter.delete('/saved-filters/:id', requireAuth, (req: AuthedRequest, res) => {
  db.prepare('DELETE FROM saved_filters WHERE id = ? AND user_id = ?').run(req.params.id, req.user!.id);
  res.json({ ok: true });
});

// --- CUSTOMERS & HOLIDAY SCHEDULES ---
homeAndSalesRouter.get('/customers', requireAuth, requirePermission('customers.read'), (req: AuthedRequest, res) => {
  const rows = db.prepare('SELECT * FROM customers WHERE deleted_at IS NULL ORDER BY code').all() as Array<Record<string, any>>;
  const customers = rows.map((c) => ({
    ...c,
    weekly_holiday: c.weekly_holiday || 'Friday',
    delivery_schedule_list: safeParseStringArray(c.delivery_schedule),
    special_non_delivery_dates_list: safeParseStringArray(c.special_non_delivery_dates),
  }));
  res.json(redactFinancialsForUser({ customers }, req.user!));
});

homeAndSalesRouter.post('/customers', requireAuth, requirePermission('customers.write'), (req: AuthedRequest, res) => {
  const {
    name,
    nameAr,
    category,
    email,
    phone,
    taxNumber,
    creditLimit,
    paymentTermsDays,
    address,
    city,
    weeklyHoliday,
    deliverySchedule,
    specialNonDeliveryDates,
    deliveryRestrictions,
    holidayNotes,
  } = req.body || {};
  if (!name) {
    res.status(400).json({ error: 'Customer name is required.' });
    return;
  }
  const id = `CUST-${Date.now()}-${crypto.randomBytes(2).toString('hex')}`;
  const code = nextSequenceCode('customers', 'code', 'CUST-', 4);
  const cleanWeeklyHoliday = WEEKDAY_NAMES.includes(String(weeklyHoliday || '')) ? String(weeklyHoliday) : 'Friday';
  const cleanSchedule = safeParseStringArray(deliverySchedule).filter((d) => WEEKDAY_NAMES.includes(d));
  const cleanSpecialDates = safeParseStringArray(specialNonDeliveryDates).filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d));

  db.prepare(
    `INSERT INTO customers (
       id, code, name, name_ar, category, email, phone, tax_number, credit_limit, current_balance,
       payment_terms_days, address, city, status,
       weekly_holiday, delivery_schedule, special_non_delivery_dates, delivery_restrictions, holiday_notes
     )
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?, 'Active', ?, ?, ?, ?, ?)`
  ).run(
    id,
    code,
    String(name),
    String(nameAr || name),
    category || 'Corporate',
    email || '',
    phone || '',
    taxNumber || '',
    Number(creditLimit || 100000),
    Number(paymentTermsDays || 30),
    address || '',
    city || 'Cairo',
    cleanWeeklyHoliday,
    JSON.stringify(cleanSchedule.length > 0 ? cleanSchedule : WEEKDAY_NAMES.filter((d) => d !== cleanWeeklyHoliday)),
    JSON.stringify(cleanSpecialDates),
    String(deliveryRestrictions || ''),
    String(holidayNotes || '')
  );
  logAudit(req.user!, 'CRM', 'CREATE_CUSTOMER', 'Customer', id, code, `Created customer ${name} (Weekly Holiday: ${cleanWeeklyHoliday})`, req.ip);
  res.status(201).json({ id, code });
});

homeAndSalesRouter.patch('/customers/:id', requireAuth, requirePermission('customers.write'), (req: AuthedRequest, res) => {
  const {
    name,
    nameAr,
    category,
    email,
    phone,
    address,
    city,
    isOnHold,
    holdReason,
    status,
    creditLimit,
    notes,
    weeklyHoliday,
    deliverySchedule,
    specialNonDeliveryDates,
    deliveryRestrictions,
    holidayNotes,
  } = req.body || {};
  const existing = db.prepare('SELECT * FROM customers WHERE id = ?').get(req.params.id) as Record<string, any> | undefined;
  if (!existing) {
    res.status(404).json({ error: 'Customer not found.' });
    return;
  }

  const nextWeeklyHoliday =
    weeklyHoliday !== undefined && WEEKDAY_NAMES.includes(String(weeklyHoliday))
      ? String(weeklyHoliday)
      : existing.weekly_holiday || 'Friday';

  const nextSchedule =
    deliverySchedule !== undefined
      ? JSON.stringify(safeParseStringArray(deliverySchedule).filter((d) => WEEKDAY_NAMES.includes(d)))
      : existing.delivery_schedule || JSON.stringify(WEEKDAY_NAMES.filter((d) => d !== nextWeeklyHoliday));

  const nextSpecialDates =
    specialNonDeliveryDates !== undefined
      ? JSON.stringify(safeParseStringArray(specialNonDeliveryDates).filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d)))
      : existing.special_non_delivery_dates || '[]';

  db.prepare(
    `UPDATE customers
     SET name = ?, name_ar = ?, category = ?, email = ?, phone = ?, address = ?, city = ?,
         is_on_hold = ?, hold_reason = ?, status = ?, credit_limit = ?, notes = ?,
         weekly_holiday = ?, delivery_schedule = ?, special_non_delivery_dates = ?, delivery_restrictions = ?, holiday_notes = ?
     WHERE id = ?`
  ).run(
    name !== undefined ? String(name) : existing.name,
    nameAr !== undefined ? String(nameAr) : existing.name_ar,
    category !== undefined ? String(category) : existing.category,
    email !== undefined ? String(email) : existing.email,
    phone !== undefined ? String(phone) : existing.phone,
    address !== undefined ? String(address) : existing.address,
    city !== undefined ? String(city) : existing.city,
    isOnHold !== undefined ? (isOnHold ? 1 : 0) : existing.is_on_hold,
    holdReason !== undefined ? holdReason : existing.hold_reason,
    status || existing.status,
    creditLimit !== undefined ? Number(creditLimit) : existing.credit_limit,
    notes !== undefined ? notes : existing.notes,
    nextWeeklyHoliday,
    nextSchedule,
    nextSpecialDates,
    deliveryRestrictions !== undefined ? String(deliveryRestrictions) : existing.delivery_restrictions,
    holidayNotes !== undefined ? String(holidayNotes) : existing.holiday_notes,
    req.params.id
  );
  logAudit(req.user!, 'CRM', 'UPDATE_CUSTOMER', 'Customer', String(req.params.id), String(existing.code), `Updated customer profile & holiday schedule for ${existing.name}`, req.ip);
  res.json({ ok: true });
});

// --- GLOBAL SEARCH (Header Command Search) ---
homeAndSalesRouter.get('/search/global', requireAuth, (req: AuthedRequest, res) => {
  const q = String(req.query.q || '').trim();
  if (q.length < 2) {
    res.json({ orders: [], invoices: [], customers: [], products: [] });
    return;
  }
  const like = `%${q}%`;

  const orders = hasPermission(req.user!, 'orders.read')
    ? db
        .prepare(
          `SELECT so.id, so.order_number, so.status, so.order_date, c.name AS customer_name, w.name AS warehouse_name
           FROM sales_orders so
           JOIN customers c ON c.id = so.customer_id
           JOIN warehouses w ON w.id = so.warehouse_id
           WHERE so.deleted_at IS NULL AND (so.order_number LIKE ? OR c.name LIKE ? OR c.name_ar LIKE ?)
           ORDER BY so.order_date DESC LIMIT 6`
        )
        .all(like, like, like)
    : [];

  const invoices = hasPermission(req.user!, 'finance.read')
    ? db
        .prepare(
          `SELECT i.id, i.invoice_number, i.sales_order_id, i.sales_order_number, i.issue_date, i.payment_status, i.total_amount, c.name AS customer_name
           FROM invoices i JOIN customers c ON c.id = i.customer_id
           WHERE i.invoice_number LIKE ? OR i.sales_order_number LIKE ? OR c.name LIKE ?
           ORDER BY i.issue_date DESC LIMIT 6`
        )
        .all(like, like, like)
    : [];

  const customers = hasPermission(req.user!, 'customers.read')
    ? db
        .prepare(
          `SELECT id, code, name, name_ar, city, weekly_holiday, status
           FROM customers WHERE deleted_at IS NULL AND (code LIKE ? OR name LIKE ? OR name_ar LIKE ? OR city LIKE ?)
           ORDER BY code LIMIT 6`
        )
        .all(like, like, like, like)
    : [];

  const products = hasPermission(req.user!, 'products.read')
    ? db
        .prepare(
          `SELECT p.id, p.code, p.search_name, p.name_ar, pb.barcode
           FROM products p LEFT JOIN product_barcodes pb ON pb.product_id = p.id AND pb.is_primary = 1
           WHERE p.deleted_at IS NULL AND (p.code LIKE ? OR p.search_name LIKE ? OR p.name_ar LIKE ? OR pb.barcode LIKE ?)
           ORDER BY p.code LIMIT 6`
        )
        .all(like, like, like, like)
    : [];

  res.json(redactFinancialsForUser({ orders, invoices, customers, products }, req.user!));
});

// --- PRODUCTS & CATEGORIES ---
homeAndSalesRouter.get('/products', requireAuth, requirePermission('products.read'), (req: AuthedRequest, res) => {
  const search = String(req.query.search || '').trim();
  const where = search
    ? "WHERE p.deleted_at IS NULL AND (p.code LIKE ? OR p.search_name LIKE ? OR p.name_ar LIKE ? OR pb.barcode LIKE ?)"
    : 'WHERE p.deleted_at IS NULL';
  const like = `%${search}%`;
  const args = search ? [like, like, like, like] : [];

  const products = db
    .prepare(
      `SELECT p.*, pc.name AS category_name, pc.name_ar AS category_name_ar, pb.barcode
       FROM products p
       JOIN product_categories pc ON pc.id = p.category_id
       LEFT JOIN product_barcodes pb ON pb.product_id = p.id AND pb.is_primary = 1
       ${where}
       ORDER BY p.code`
    )
    .all(...args);
  const categories = db.prepare('SELECT * FROM product_categories ORDER BY name').all();
  res.json(redactFinancialsForUser({ products, categories }, req.user!));
});

homeAndSalesRouter.post('/products', requireAuth, requirePermission('products.write'), (req: AuthedRequest, res) => {
  const { searchName, nameAr, categoryId, unitOfMeasure, standardCost, sellingPrice, barcode, weightKg, defaultLocationCode, reorderPoint, description } =
    req.body || {};
  if (!searchName || !categoryId || !barcode) {
    res.status(400).json({ error: 'Search Name, Category, and Barcode are required.' });
    return;
  }
  const id = `ITEM-${Date.now()}-${crypto.randomBytes(2).toString('hex')}`;
  const code = nextSequenceCode('products', 'code', 'Item', 6);

  try {
    withTransaction(() => {
      db.prepare(
        `INSERT INTO products (id, code, search_name, name_ar, category_id, unit_of_measure, standard_cost, selling_price, min_stock_level, reorder_point, weight_kg, length_cm, width_cm, height_cm, default_location_code, description)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, 10, ?, ?, 20, 20, 15, ?, ?)`
      ).run(id, code, String(searchName), String(nameAr || searchName), categoryId, unitOfMeasure || 'PCS', Number(standardCost || 0), Number(sellingPrice || 0), Number(reorderPoint || 20), Number(weightKg || 1), defaultLocationCode || 'ANS1-Z1-A01-R01-S1-B01', description || '');

      db.prepare('INSERT INTO product_barcodes (id, product_id, barcode, is_primary) VALUES (?, ?, ?, 1)')
        .run(`BC-${Date.now()}`, id, String(barcode).trim());
    });
    logAudit(req.user!, 'Products', 'CREATE_PRODUCT', 'Product', id, code, `Created product ${searchName} (${code})`, req.ip);
    res.status(201).json({ id, code });
  } catch {
    res.status(409).json({ error: 'Barcode already exists on another product.' });
  }
});
