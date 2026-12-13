/**
 * APT ERP + WMS — Operations Review, Multi-Warehouse Allocation,
 * Inventory Ledger, Transfers, Paper Picking & Batch Scanning/Packing Routes
 */

import crypto from 'node:crypto';
import type { SQLInputValue } from 'node:sqlite';
import { Router } from 'express';
import { db, nextSequenceCode, withTransaction } from '../db';
import { AuthedRequest, logAudit, requireAuth, requirePermission } from '../auth';
import { canAccessWarehouse, getViewableWarehouseIds, hasPermission, redactFinancialsForUser } from '../rbac';
import { validateAndTransitionOrder } from '../stateMachine';
import {
  approvePendingLocationMovement,
  executeLocationMove,
  getWarehouseZoneLocation,
  recordLocationMovement,
  rejectOrCancelPendingMovement,
} from '../locationTraceability';

export const operationsAndWmsRouter = Router();

// --- OPERATIONS REVIEW ---
operationsAndWmsRouter.post('/operations/review', requireAuth, requirePermission('operations.review'), (req: AuthedRequest, res) => {
  const { orderId, decision, customerHoldChecked, documentsChecked, rejectionReason, notes, expectedVersion } = req.body || {};
  if (!orderId || !['Approve', 'Hold', 'Reject'].includes(decision)) {
    res.status(400).json({ error: 'orderId and valid decision (Approve, Hold, Reject) are required.' });
    return;
  }
  if ((decision === 'Hold' || decision === 'Reject') && !String(rejectionReason || '').trim()) {
    res.status(400).json({ error: 'A specific rejection/hold reason must be recorded.' });
    return;
  }

  const out = withTransaction(() => {
    const order = db
      .prepare(
        `SELECT so.*, c.is_on_hold, c.hold_reason
         FROM sales_orders so JOIN customers c ON c.id = so.customer_id
         WHERE so.id = ? AND so.deleted_at IS NULL`
      )
      .get(orderId) as Record<string, any> | undefined;

    if (!order) return { ok: false as const, code: 404, error: 'Order not found' };

    if (decision === 'Approve') {
      if (Number(order.is_on_hold) === 1) {
        return {
          ok: false as const,
          code: 422,
          error: `Customer is currently ON HOLD (${order.hold_reason || 'Credit/Compliance hold'}). Resolve hold before approving.`,
        };
      }
      if (!customerHoldChecked || !documentsChecked) {
        return {
          ok: false as const,
          code: 422,
          error: 'Customer Hold check and Document verification must both be confirmed before Approval.',
        };
      }
    }

    const targetStatus = decision === 'Approve' ? 'Approved' : decision === 'Hold' ? 'On Hold' : 'Cancelled';
    const tr = validateAndTransitionOrder({
      orderId,
      toStatus: targetStatus,
      user: req.user!,
      expectedVersion,
      reason: decision === 'Approve' ? notes || 'Operations Review Approved' : String(rejectionReason),
    });
    if (!tr.ok) return tr;

    const now = new Date().toISOString().replace('T', ' ').substring(0, 19);
    if (decision === 'Approve') {
      db.prepare('UPDATE sales_orders SET approved_by = ?, approval_date = ?, confirm_date = ? WHERE id = ?').run(
        req.user!.name,
        now,
        now,
        orderId
      );
    }

    db.prepare(
      `INSERT INTO operations_reviews (id, sales_order_id, reviewed_by, decision, customer_hold_checked, documents_checked, rejection_reason, notes, reviewed_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      `OPR-${Date.now()}`,
      orderId,
      req.user!.name,
      decision,
      customerHoldChecked ? 1 : 0,
      documentsChecked ? 1 : 0,
      rejectionReason || null,
      notes || '',
      now
    );

    logAudit(req.user!, 'Operations', `OPS_REVIEW_${decision.toUpperCase()}`, 'SalesOrder', orderId, String(order.order_number), `${decision}: ${rejectionReason || notes || 'Verified'}`, req.ip);
    return { ok: true as const, newVersion: tr.newVersion, status: targetStatus };
  });

  if (!out.ok) {
    res.status(out.code).json({ error: out.error });
    return;
  }
  res.json(out);
});

// --- MULTI-WAREHOUSE & LOCATION-LEVEL ALLOCATION ---
operationsAndWmsRouter.post('/operations/allocate', requireAuth, requirePermission('allocation.execute'), (req: AuthedRequest, res) => {
  const { orderId, expectedVersion } = req.body || {};
  if (!orderId) {
    res.status(400).json({ error: 'orderId is required.' });
    return;
  }

  const out = withTransaction(() => {
    const order = db.prepare('SELECT * FROM sales_orders WHERE id = ? AND deleted_at IS NULL').get(orderId) as
      | Record<string, any>
      | undefined;
    if (!order) return { ok: false as const, code: 404, error: 'Order not found' };

    if (expectedVersion !== undefined && Number(order.version) !== Number(expectedVersion)) {
      return { ok: false as const, code: 409, error: 'Concurrency conflict: order modified by another user.' };
    }
    if (order.status !== 'Approved' && order.status !== 'On Hold') {
      return { ok: false as const, code: 422, error: `Order must be Approved before Allocation (current: ${order.status}).` };
    }

    const lines = db.prepare('SELECT * FROM sales_order_lines WHERE sales_order_id = ?').all(orderId) as Array<Record<string, any>>;
    const now = new Date().toISOString().replace('T', ' ').substring(0, 19);

    // First verify stock availability across locations in each line's warehouse
    const shortages: string[] = [];
    const allocationPlan: Array<{
      line: Record<string, any>;
      locationId: string;
      locationCode: string;
      qty: number;
      unitCost: number;
    }> = [];

    for (const line of lines) {
      let remaining = Number(line.ordered_qty) - Number(line.allocated_qty);
      if (remaining <= 0) continue;

      const prod = db.prepare('SELECT standard_cost FROM products WHERE id = ?').get(line.product_id) as { standard_cost: number };

      // Query non-blocked locations in requested warehouse, prioritizing requested_location
      const invRows = db
        .prepare(
          `SELECT i.*, wl.code AS loc_code, wl.is_blocked AS loc_blocked
           FROM inventory i
           JOIN warehouse_locations wl ON wl.id = i.location_id
           WHERE i.product_id = ? AND i.warehouse_id = ? AND wl.is_blocked = 0
           ORDER BY CASE WHEN wl.code = ? THEN 0 ELSE 1 END, (i.physical_qty - i.reserved_qty - i.blocked_qty - i.damaged_qty) DESC`
        )
        .all(line.product_id, line.warehouse_id, line.requested_location || '') as Array<Record<string, any>>;

      for (const inv of invRows) {
        if (remaining <= 0) break;
        const available = Number(inv.physical_qty) - Number(inv.reserved_qty) - Number(inv.blocked_qty) - Number(inv.damaged_qty);
        if (available <= 0) continue;

        const take = Math.min(remaining, available);
        allocationPlan.push({
          line,
          locationId: String(inv.location_id),
          locationCode: String(inv.loc_code),
          qty: take,
          unitCost: prod?.standard_cost || 0,
        });
        remaining -= take;
      }

      if (remaining > 0) {
        const otherStock = db
          .prepare(
            `SELECT w.id AS warehouse_id, w.name AS warehouse_name,
                    COALESCE(SUM(i.physical_qty - i.reserved_qty - i.blocked_qty - i.damaged_qty), 0) AS available_qty
             FROM warehouses w
             LEFT JOIN inventory i ON i.warehouse_id = w.id AND i.product_id = ?
             LEFT JOIN warehouse_locations wl ON wl.id = i.location_id AND wl.is_blocked = 0
             WHERE w.id != ? AND w.is_active = 1
             GROUP BY w.id
             HAVING available_qty > 0`
          )
          .all(line.product_id, line.warehouse_id) as Array<{ warehouse_id: string; warehouse_name: string; available_qty: number }>;

        const altStr =
          otherStock.length > 0
            ? ` [Available in other Anshas warehouses (transfer required): ${otherStock.map((o) => `${o.warehouse_name}: ${o.available_qty}`).join(', ')}]`
            : '';
        shortages.push(`${line.item_code} (${line.search_name}) in ${line.warehouse_id}: short ${remaining} units${altStr}`);
      }
    }

    if (shortages.length > 0) {
      return {
        ok: false as const,
        code: 422,
        error: `Insufficient available stock for allocation: ${shortages.join('; ')}`,
      };
    }

    // Commit reservations, allocations, and ledger entries atomically
    for (const step of allocationPlan) {
      db.prepare('UPDATE inventory SET reserved_qty = reserved_qty + ?, last_updated = ? WHERE product_id = ? AND warehouse_id = ? AND location_id = ?')
        .run(step.qty, now, step.line.product_id, step.line.warehouse_id, step.locationId);

      db.prepare(
        `INSERT INTO inventory_reservations (id, sales_order_id, sales_order_line_id, product_id, warehouse_id, location_id, quantity, status, created_at, created_by)
         VALUES (?, ?, ?, ?, ?, ?, ?, 'Active', ?, ?)`
      ).run(
        `RES-${Date.now()}-${crypto.randomBytes(2).toString('hex')}`,
        orderId,
        step.line.id,
        step.line.product_id,
        step.line.warehouse_id,
        step.locationId,
        step.qty,
        now,
        req.user!.name
      );

      db.prepare(
        `INSERT INTO allocations (id, sales_order_id, sales_order_line_id, product_id, warehouse_id, location_id, allocated_qty, shortage_qty, status, allocated_by, allocated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, 0, 'Allocated', ?, ?)`
      ).run(
        `ALC-${Date.now()}-${crypto.randomBytes(2).toString('hex')}`,
        orderId,
        step.line.id,
        step.line.product_id,
        step.line.warehouse_id,
        step.locationId,
        step.qty,
        req.user!.name,
        now
      );

      const txNum = nextSequenceCode('inventory_transactions', 'tx_number', 'TX-2026-', 4);
      db.prepare(
        `INSERT INTO inventory_transactions (id, tx_number, timestamp, product_id, product_code, warehouse_id, source_location_id, destination_location_id, quantity, unit_cost, tx_type, ref_doc_type, ref_doc_number, user_id, user_name, reason)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'ALLOCATION_RESERVE', 'SO', ?, ?, ?, ?)`
      ).run(
        `TX-${Date.now()}-${crypto.randomBytes(2).toString('hex')}`,
        txNum,
        now,
        step.line.product_id,
        step.line.item_code,
        step.line.warehouse_id,
        step.locationId,
        step.locationId,
        step.qty,
        step.unitCost,
        String(order.order_number),
        req.user!.id,
        req.user!.name,
        `Reserved at location ${step.locationCode} for ${order.order_number}`
      );

      db.prepare("UPDATE sales_order_lines SET allocated_qty = allocated_qty + ?, line_status = 'Allocated' WHERE id = ?")
        .run(step.qty, step.line.id);
    }

    const tr = validateAndTransitionOrder({
      orderId,
      toStatus: 'Allocated',
      user: req.user!,
      expectedVersion,
      reason: 'Location-level inventory allocated across assigned warehouses',
    });
    if (!tr.ok) return tr;

    logAudit(req.user!, 'Operations', 'ALLOCATE_STOCK', 'SalesOrder', orderId, String(order.order_number), 'Allocated stock across locations', req.ip);
    return { ok: true as const, newVersion: tr.newVersion };
  });

  if (!out.ok) {
    res.status(out.code).json({ error: out.error });
    return;
  }
  res.json(out);
});

// Cross-warehouse stock shortage preview (strictly read-only, never auto-transfers)
operationsAndWmsRouter.get('/operations/shortages/:orderId', requireAuth, requirePermission('orders.read'), (req, res) => {
  const lines = db.prepare('SELECT * FROM sales_order_lines WHERE sales_order_id = ?').all(req.params.orderId) as Array<Record<string, any>>;
  const details = lines.map((l) => {
    const needed = Math.max(0, Number(l.ordered_qty) - Number(l.allocated_qty));
    const stockByWarehouse = db
      .prepare(
        `SELECT w.id AS warehouse_id, w.name AS warehouse_name,
                COALESCE(SUM(CASE WHEN wl.is_blocked = 0 THEN i.physical_qty - i.reserved_qty - i.blocked_qty - i.damaged_qty ELSE 0 END), 0) AS available_qty
         FROM warehouses w
         LEFT JOIN inventory i ON i.warehouse_id = w.id AND i.product_id = ?
         LEFT JOIN warehouse_locations wl ON wl.id = i.location_id
         WHERE w.is_active = 1
         GROUP BY w.id ORDER BY w.code`
      )
      .all(l.product_id) as Array<{ warehouse_id: string; warehouse_name: string; available_qty: number }>;
    const targetAvail = stockByWarehouse.find((s) => s.warehouse_id === l.warehouse_id)?.available_qty || 0;
    return {
      lineId: l.id,
      itemCode: l.item_code,
      searchName: l.search_name,
      targetWarehouseId: l.warehouse_id,
      neededQty: needed,
      targetAvailableQty: targetAvail,
      shortageQty: Math.max(0, needed - targetAvail),
      allWarehousesStock: stockByWarehouse,
    };
  });
  res.json({ orderId: req.params.orderId, details });
});

// --- INVENTORY & LOCATIONS ---
operationsAndWmsRouter.get('/inventory', requireAuth, requirePermission('warehouse.read'), (req: AuthedRequest, res) => {
  const warehouseId = String(req.query.warehouseId || '');
  const search = String(req.query.search || '').trim();
  const clauses: string[] = ['p.deleted_at IS NULL'];
  const args: SQLInputValue[] = [];

  if (warehouseId && warehouseId !== 'ALL') {
    if (!canAccessWarehouse(req.user!, warehouseId, 'view')) {
      res.status(403).json({ error: `Access denied to view inventory for warehouse ${warehouseId}.` });
      return;
    }
    clauses.push('i.warehouse_id = ?');
    args.push(warehouseId);
  }
  if (search) {
    clauses.push('(p.code LIKE ? OR p.search_name LIKE ? OR pb.barcode LIKE ? OR wl.code LIKE ?)');
    const like = `%${search}%`;
    args.push(like, like, like, like);
  }

  const rows = db
    .prepare(
      `SELECT i.*, p.code AS item_code, p.search_name, p.name_ar, p.unit_of_measure, p.standard_cost, p.reorder_point,
              p.tracking_mode, p.inventory_account_code, p.cogs_account_code,
              pb.barcode, w.name AS warehouse_name, wl.code AS location_code, wl.zone,
              wl.location_type, wl.velocity_class, wl.is_frozen, wl.is_blocked AS location_blocked,
              ib.batch_code, ib.expiry_date,
              i.physical_qty AS on_hand_qty,
              i.reserved_qty AS allocated_qty,
              (i.blocked_qty + i.damaged_qty) AS quarantine_qty,
              (i.physical_qty - i.reserved_qty - i.blocked_qty - i.damaged_qty) AS available_qty,
              (i.physical_qty - i.reserved_qty - i.blocked_qty - i.damaged_qty) AS atp_qty,
              (i.physical_qty * p.standard_cost) AS stock_valuation
       FROM inventory i
       JOIN products p ON p.id = i.product_id
       LEFT JOIN product_barcodes pb ON pb.product_id = p.id AND pb.is_primary = 1
       JOIN warehouses w ON w.id = i.warehouse_id
       JOIN warehouse_locations wl ON wl.id = i.location_id
       LEFT JOIN item_batches ib ON ib.id = i.batch_id
       WHERE ${clauses.join(' AND ')}
       ORDER BY p.code, CASE WHEN ib.expiry_date IS NULL THEN 1 ELSE 0 END, ib.expiry_date ASC, w.id`
    )
    .all(...args);

  res.json(redactFinancialsForUser({ inventory: rows }, req.user!));
});

operationsAndWmsRouter.get('/inventory/:productId/ledger', requireAuth, requirePermission('warehouse.read'), (req: AuthedRequest, res) => {
  const productId = String(req.params.productId);
  const warehouseId = String(req.query.warehouseId || '');
  const product = db
    .prepare(
      `SELECT p.*, pb.barcode
       FROM products p
       LEFT JOIN product_barcodes pb ON pb.product_id = p.id AND pb.is_primary = 1
       WHERE p.id = ? OR p.code = ? LIMIT 1`
    )
    .get(productId, productId) as Record<string, any> | undefined;
  if (!product) {
    res.status(404).json({ error: 'Product not found.' });
    return;
  }

  const clauses = ['it.product_id = ?'];
  const args: SQLInputValue[] = [String(product.id)];
  if (warehouseId && warehouseId !== 'ALL') {
    if (!canAccessWarehouse(req.user!, warehouseId, 'view')) {
      res.status(403).json({ error: `Access denied for warehouse ${warehouseId}.` });
      return;
    }
    clauses.push('it.warehouse_id = ?');
    args.push(warehouseId);
  }

  const ledger = db
    .prepare(
      `SELECT it.*, wl_src.code AS source_bin_code, wl_dst.code AS dest_bin_code, ib.batch_code, ib.expiry_date
       FROM inventory_transactions it
       LEFT JOIN warehouse_locations wl_src ON wl_src.id = it.source_location_id
       LEFT JOIN warehouse_locations wl_dst ON wl_dst.id = it.destination_location_id
       LEFT JOIN item_batches ib ON ib.id = it.batch_id
       WHERE ${clauses.join(' AND ')}
       ORDER BY it.timestamp DESC, it.id DESC LIMIT 60`
    )
    .all(...args) as Array<Record<string, any>>;

  const refs = Array.from(new Set(ledger.map((l) => String(l.ref_doc_number || '')).filter(Boolean)));
  let journalEntries: Array<Record<string, any>> = [];
  if (refs.length > 0) {
    journalEntries = db
      .prepare(
        `SELECT * FROM journal_entries WHERE ref_number IN (${refs.map(() => '?').join(',')}) ORDER BY date DESC, id DESC LIMIT 30`
      )
      .all(...refs) as Array<Record<string, any>>;
    for (const je of journalEntries) {
      je.lines = db.prepare('SELECT * FROM journal_entry_lines WHERE journal_entry_id = ?').all(je.id);
    }
  }

  const batches = db
    .prepare(
      `SELECT ib.*, i.warehouse_id, wl.code AS location_code, wl.location_type, wl.is_frozen,
              i.physical_qty AS on_hand_qty, i.reserved_qty AS allocated_qty,
              (i.blocked_qty + i.damaged_qty) AS quarantine_qty,
              (i.physical_qty - i.reserved_qty - i.blocked_qty - i.damaged_qty) AS atp_qty
       FROM item_batches ib
       LEFT JOIN inventory i ON i.batch_id = ib.id
       LEFT JOIN warehouse_locations wl ON wl.id = i.location_id
       WHERE ib.product_id = ?
       ORDER BY CASE WHEN ib.expiry_date IS NULL THEN 1 ELSE 0 END, ib.expiry_date ASC`
    )
    .all(product.id);

  const locationHistory = db
    .prepare(
      `SELECT * FROM location_movements
       WHERE product_id = ?
       ORDER BY created_at DESC, id DESC
       LIMIT 150`
    )
    .all(product.id);

  res.json(redactFinancialsForUser({ product, ledger, journalEntries, batches, locationHistory }, req.user!));
});

operationsAndWmsRouter.get('/inventory/transactions', requireAuth, requirePermission('warehouse.read'), (req: AuthedRequest, res) => {
  const page = Math.max(1, parseInt(String(req.query.page || '1'), 10));
  const pageSize = Math.min(100, Math.max(1, parseInt(String(req.query.pageSize || '25'), 10)));
  const total = (db.prepare('SELECT COUNT(*) AS cnt FROM inventory_transactions').get() as { cnt: number }).cnt;
  const transactions = db
    .prepare('SELECT * FROM inventory_transactions ORDER BY timestamp DESC LIMIT ? OFFSET ?')
    .all(pageSize, (page - 1) * pageSize);
  res.json(redactFinancialsForUser({ transactions, total, page, pageSize }, req.user!));
});

operationsAndWmsRouter.post('/inventory/adjust', requireAuth, requirePermission('warehouse.write'), (req: AuthedRequest, res) => {
  const { productId, warehouseId, locationId, quantityDelta, reason, idempotencyKey } = req.body || {};
  const delta = parseInt(String(quantityDelta || 0), 10);
  if (!productId || !warehouseId || !locationId || delta === 0 || !String(reason || '').trim()) {
    res.status(400).json({ error: 'Product, warehouse, location, non-zero delta, and reason are required.' });
    return;
  }
  if (!canAccessWarehouse(req.user!, String(warehouseId), 'stock')) {
    res.status(403).json({ error: `Permission denied to modify stock inside warehouse ${warehouseId}.` });
    return;
  }

  if (idempotencyKey) {
    const existing = db
      .prepare('SELECT tx_number FROM inventory_transactions WHERE idempotency_key = ? LIMIT 1')
      .get(String(idempotencyKey)) as { tx_number: string } | undefined;
    if (existing) {
      res.json({ ok: true, txNumber: existing.tx_number, idempotentReplay: true });
      return;
    }
  }

  const out = withTransaction(() => {
    const prod = db.prepare('SELECT id, code, standard_cost, inventory_account_code FROM products WHERE id = ?').get(productId) as
      | { id: string; code: string; standard_cost: number; inventory_account_code?: string }
      | undefined;
    if (!prod) return { ok: false as const, code: 404, error: 'Product not found' };

    const inv = db
      .prepare('SELECT * FROM inventory WHERE product_id = ? AND warehouse_id = ? AND location_id = ?')
      .get(productId, warehouseId, locationId) as Record<string, any> | undefined;

    const now = new Date().toISOString().replace('T', ' ').substring(0, 19);
    const txGroupId = `TXG-${Date.now()}-${crypto.randomBytes(2).toString('hex')}`;
    if (!inv) {
      if (delta < 0) return { ok: false as const, code: 422, error: 'Negative stock is not permitted.' };
      db.prepare(
        `INSERT INTO inventory (id, product_id, warehouse_id, location_id, physical_qty, reserved_qty, blocked_qty, damaged_qty, last_updated, batch_id)
         VALUES (?, ?, ?, ?, ?, 0, 0, 0, ?, ?)`
      ).run(`BAL-${Date.now()}`, productId, warehouseId, locationId, delta, now, `BAT-${prod.id}-A`);
    } else {
      const nextPhys = Number(inv.physical_qty) + delta;
      if (nextPhys < Number(inv.reserved_qty) + Number(inv.blocked_qty)) {
        return { ok: false as const, code: 422, error: 'Adjustment would drop physical stock below reserved/blocked stock.' };
      }
      db.prepare('UPDATE inventory SET physical_qty = ?, last_updated = ? WHERE id = ?').run(nextPhys, now, inv.id);
    }

    const adjRef = `ADJ-${Date.now().toString().slice(-4)}`;
    const txNum = nextSequenceCode('inventory_transactions', 'tx_number', 'TX-2026-', 4);
    db.prepare(
      `INSERT INTO inventory_transactions (id, tx_number, timestamp, product_id, product_code, warehouse_id, source_location_id, destination_location_id, quantity, unit_cost, tx_type, ref_doc_type, ref_doc_number, user_id, user_name, reason, tx_group_id, idempotency_key, direction, batch_id)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'STOCK_ADJUSTMENT', 'ADJUSTMENT', ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      `TX-${Date.now()}-${crypto.randomBytes(2).toString('hex')}`,
      txNum,
      now,
      prod.id,
      prod.code,
      warehouseId,
      locationId,
      locationId,
      delta,
      prod.standard_cost,
      adjRef,
      req.user!.id,
      req.user!.name,
      String(reason).trim(),
      txGroupId,
      idempotencyKey ? String(idempotencyKey) : null,
      delta > 0 ? 'IN' : 'OUT',
      inv?.batch_id || `BAT-${prod.id}-A`
    );

    const amt = Math.round(Math.abs(delta) * Number(prod.standard_cost || 0) * 100) / 100;
    if (amt > 0) {
      const jeId = `JE-${Date.now()}-${crypto.randomBytes(2).toString('hex')}`;
      const jeNum = nextSequenceCode('journal_entries', 'entry_number', 'JE-2026-', 4);
      const invAcct = prod.inventory_account_code || '1300';
      db.prepare(
        `INSERT INTO journal_entries (id, entry_number, date, ref_type, ref_number, status, description, total_debit, total_credit, posted_by)
         VALUES (?, ?, ?, 'InventoryAdjustment', ?, 'POSTED', ?, ?, ?, ?)`
      ).run(jeId, jeNum, now.slice(0, 10), adjRef, `Stock adjustment (${delta} ${prod.code}): ${String(reason).trim()}`, amt, amt, req.user!.name);

      const insJEL = db.prepare('INSERT INTO journal_entry_lines (id, journal_entry_id, account_code, account_name, debit, credit, memo) VALUES (?, ?, ?, ?, ?, ?, ?)');
      if (delta > 0) {
        insJEL.run(`JEL-${Date.now()}-1`, jeId, invAcct, 'Inventory Asset Ledger', amt, 0, txNum);
        insJEL.run(`JEL-${Date.now()}-2`, jeId, '5020', 'Inventory Shrinkage & Cycle Variance', 0, amt, txNum);
        db.prepare(`UPDATE accounts SET balance = balance + ? WHERE code = ?`).run(amt, invAcct);
        db.prepare(`UPDATE accounts SET balance = balance - ? WHERE code = '5020'`).run(amt);
      } else {
        insJEL.run(`JEL-${Date.now()}-1`, jeId, '5020', 'Inventory Shrinkage & Cycle Variance', amt, 0, txNum);
        insJEL.run(`JEL-${Date.now()}-2`, jeId, invAcct, 'Inventory Asset Ledger', 0, amt, txNum);
        db.prepare(`UPDATE accounts SET balance = balance + ? WHERE code = '5020'`).run(amt);
        db.prepare(`UPDATE accounts SET balance = balance - ? WHERE code = ?`).run(amt, invAcct);
      }
    }

    const locRow = db.prepare('SELECT id, code FROM warehouse_locations WHERE id = ?').get(locationId) as { id: string; code: string } | undefined;
    recordLocationMovement({
      productId: prod.id,
      quantity: Math.abs(delta),
      sourceWarehouseId: delta < 0 ? String(warehouseId) : null,
      sourceLocationId: delta < 0 ? String(locationId) : null,
      sourceLocationCode: delta < 0 ? locRow?.code || String(locationId) : 'ADJUSTMENT-IN',
      destWarehouseId: delta > 0 ? String(warehouseId) : null,
      destLocationId: delta > 0 ? String(locationId) : null,
      destLocationCode: delta > 0 ? locRow?.code || String(locationId) : 'ADJUSTMENT-OUT',
      movementType: 'ADJUSTMENT',
      referenceType: 'ADJUSTMENT',
      referenceNumber: adjRef,
      employee: { id: req.user!.id, name: req.user!.name },
      supervisor: { id: req.user!.id, name: req.user!.name },
      approvalStatus: 'Approved',
      movementStatus: 'Posted',
      comments: `Stock adjustment (${delta > 0 ? '+' : ''}${delta}): ${String(reason).trim()}`,
      timestampIso: now,
    });

    logAudit(req.user!, 'Inventory', 'STOCK_ADJUSTMENT', 'Inventory', prod.id, txNum, `Adjusted ${delta} units: ${reason}`, req.ip);
    return { ok: true as const, txNumber: txNum, adjustmentRef: adjRef };
  });

  if (!out.ok) {
    res.status(out.code).json({ error: out.error });
    return;
  }
  res.json(out);
});

operationsAndWmsRouter.post('/inventory/block', requireAuth, requirePermission('warehouse.write'), (req: AuthedRequest, res) => {
  const { productId, warehouseId, locationId, quantity, reason } = req.body || {};
  const qty = parseInt(String(quantity || 0), 10);
  if (!productId || !warehouseId || !locationId || qty <= 0 || !String(reason || '').trim()) {
    res.status(400).json({ error: 'Valid product, warehouse, location, quantity > 0, and reason required.' });
    return;
  }
  if (!canAccessWarehouse(req.user!, String(warehouseId), 'stock')) {
    res.status(403).json({ error: `Permission denied to block stock inside warehouse ${warehouseId}.` });
    return;
  }

  const out = withTransaction(() => {
    const inv = db
      .prepare('SELECT * FROM inventory WHERE product_id = ? AND warehouse_id = ? AND location_id = ?')
      .get(productId, warehouseId, locationId) as Record<string, any> | undefined;
    if (!inv) return { ok: false as const, code: 404, error: 'Inventory balance not found.' };

    const avail = Number(inv.physical_qty) - Number(inv.reserved_qty) - Number(inv.blocked_qty) - Number(inv.damaged_qty);
    if (avail < qty) {
      return { ok: false as const, code: 422, error: `Only ${avail} available units can be blocked.` };
    }

    const now = new Date().toISOString().replace('T', ' ').substring(0, 19);
    db.prepare('UPDATE inventory SET blocked_qty = blocked_qty + ?, last_updated = ? WHERE id = ?').run(qty, now, inv.id);
    const blkId = `BLK-${Date.now()}`;
    db.prepare(
      `INSERT INTO inventory_blocks (id, product_id, warehouse_id, location_id, quantity, reason, blocked_by, blocked_at, status)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'Active')`
    ).run(blkId, productId, warehouseId, locationId, qty, String(reason), req.user!.name, now);

    const prod = db.prepare('SELECT code, standard_cost FROM products WHERE id = ?').get(productId) as { code: string; standard_cost: number };
    const txNum = nextSequenceCode('inventory_transactions', 'tx_number', 'TX-2026-', 4);
    db.prepare(
      `INSERT INTO inventory_transactions (id, tx_number, timestamp, product_id, product_code, warehouse_id, source_location_id, destination_location_id, quantity, unit_cost, tx_type, ref_doc_type, ref_doc_number, user_id, user_name, reason, tx_group_id, direction, batch_id)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'QUARANTINE_BLOCK', 'QUARANTINE', ?, ?, ?, ?, ?, 'QUARANTINE', ?)`
    ).run(
      `TX-${Date.now()}-${crypto.randomBytes(2).toString('hex')}`,
      txNum,
      now,
      productId,
      prod?.code || String(productId),
      warehouseId,
      locationId,
      locationId,
      qty,
      prod?.standard_cost || 0,
      blkId,
      req.user!.id,
      req.user!.name,
      String(reason),
      `TXG-${Date.now()}`,
      inv.batch_id || null
    );

    logAudit(req.user!, 'Inventory', 'BLOCK_STOCK', 'Inventory', String(inv.id), String(productId), `Blocked ${qty} units: ${reason}`, req.ip);
    return { ok: true as const };
  });

  if (!out.ok) {
    res.status(out.code).json({ error: out.error });
    return;
  }
  res.json(out);
});

operationsAndWmsRouter.get('/warehouses', requireAuth, (_req, res) => {
  const warehouses = db.prepare('SELECT * FROM warehouses WHERE is_active = 1 ORDER BY code').all();
  const locations = db.prepare('SELECT * FROM warehouse_locations ORDER BY warehouse_id, code').all();
  res.json({ warehouses, locations });
});

// --- CONSOLIDATED ANSHAS 1..4 COMPARISON & INDIVIDUAL WORKSPACE ENDPOINTS ---
operationsAndWmsRouter.get('/warehouses/workspaces/comparison', requireAuth, (req: AuthedRequest, res) => {
  const warehouses = db.prepare('SELECT * FROM warehouses WHERE is_active = 1 ORDER BY code').all() as Array<Record<string, any>>;
  const viewableIds = new Set(getViewableWarehouseIds(req.user!));

  const comparison = warehouses.map((w) => {
    const wid = String(w.id);
    const assignedOrders = (
      db
        .prepare(
          `SELECT COUNT(DISTINCT so.id) AS cnt
           FROM sales_orders so
           LEFT JOIN sales_order_lines sol ON sol.sales_order_id = so.id
           WHERE so.deleted_at IS NULL AND (so.warehouse_id = ? OR sol.warehouse_id = ?)`
        )
        .get(wid, wid) as { cnt: number }
    ).cnt;

    const pendingPick = (
      db
        .prepare("SELECT COUNT(*) AS cnt FROM picking_orders WHERE warehouse_id = ? AND status IN ('Picking List Created', 'Picking Reversed')")
        .get(wid) as { cnt: number }
    ).cnt;
    const inProgressPick = (
      db.prepare("SELECT COUNT(*) AS cnt FROM picking_orders WHERE warehouse_id = ? AND status = 'Picking Started'").get(wid) as { cnt: number }
    ).cnt;
    const partialPick = (
      db.prepare("SELECT COUNT(*) AS cnt FROM picking_orders WHERE warehouse_id = ? AND status = 'Partially Picked'").get(wid) as { cnt: number }
    ).cnt;
    const completedPick = (
      db.prepare("SELECT COUNT(*) AS cnt FROM picking_orders WHERE warehouse_id = ? AND status = 'Actual Picking Completed'").get(wid) as { cnt: number }
    ).cnt;
    const packingQueue = (
      db
        .prepare(
          `SELECT COUNT(DISTINCT so.id) AS cnt
           FROM sales_orders so
           LEFT JOIN sales_order_lines sol ON sol.sales_order_id = so.id
           WHERE so.deleted_at IS NULL AND (so.warehouse_id = ? OR sol.warehouse_id = ?)
             AND so.status IN ('Picked', 'Partially Picked', 'Packing In Progress', 'Packing Exception')`
        )
        .get(wid, wid) as { cnt: number }
    ).cnt;

    const activePickers = (
      db
        .prepare(
          `SELECT COUNT(DISTINCT COALESCE(assigned_picker_id, picker_name)) AS cnt
           FROM picking_orders WHERE warehouse_id = ? AND status IN ('Picking List Created', 'Picking Started', 'Partially Picked')`
        )
        .get(wid) as { cnt: number }
    ).cnt;

    const avgMinutesRow = db
      .prepare(
        `SELECT AVG((julianday(completed_at) - julianday(COALESCE(started_at, created_at))) * 1440.0) AS avg_min
         FROM picking_orders WHERE warehouse_id = ? AND completed_at IS NOT NULL`
      )
      .get(wid) as { avg_min: number | null };

    const totalUnitsPicked = (
      db
        .prepare("SELECT COALESCE(SUM(qty_delta), 0) AS qty FROM picking_transactions WHERE warehouse_id = ?")
        .get(wid) as { qty: number }
    ).qty;

    const stockStats = db
      .prepare(
        `SELECT COUNT(DISTINCT product_id) AS sku_count,
                COALESCE(SUM(physical_qty - reserved_qty - blocked_qty - damaged_qty), 0) AS available_units
         FROM inventory WHERE warehouse_id = ?`
      )
      .get(wid) as { sku_count: number; available_units: number };

    return {
      warehouseId: wid,
      code: w.code,
      name: w.name,
      nameAr: w.name_ar,
      managerName: w.manager_name,
      canView: viewableIds.has(wid),
      canPick: canAccessWarehouse(req.user!, wid, 'pick'),
      canPack: canAccessWarehouse(req.user!, wid, 'pack'),
      canManageStock: canAccessWarehouse(req.user!, wid, 'stock'),
      canSupervise: canAccessWarehouse(req.user!, wid, 'supervise'),
      assignedOrders,
      pendingPick,
      inProgressPick,
      partialPick,
      completedPick,
      packingQueue,
      activePickers,
      avgPickMinutes: avgMinutesRow?.avg_min ? Math.round(avgMinutesRow.avg_min) : 0,
      totalUnitsPicked,
      skuCount: stockStats.sku_count,
      availableUnits: stockStats.available_units,
    };
  });

  res.json({ comparison });
});

operationsAndWmsRouter.get('/warehouses/:warehouseId/workspace', requireAuth, (req: AuthedRequest, res) => {
  const warehouseId = String(req.params.warehouseId);
  if (!canAccessWarehouse(req.user!, warehouseId, 'view')) {
    res.status(403).json({ error: `Access denied to warehouse workspace ${warehouseId}.` });
    return;
  }

  const warehouse = db.prepare('SELECT * FROM warehouses WHERE id = ?').get(warehouseId) as Record<string, any> | undefined;
  if (!warehouse) {
    res.status(404).json({ error: 'Warehouse not found.' });
    return;
  }

  const pickingQueue = db
    .prepare(
      `SELECT pk.*, so.status AS order_status, so.priority, so.delivery_method, c.name AS customer_name, c.name_ar AS customer_name_ar
       FROM picking_orders pk
       JOIN sales_orders so ON so.id = pk.sales_order_id
       JOIN customers c ON c.id = so.customer_id
       WHERE pk.warehouse_id = ?
       ORDER BY pk.created_at DESC`
    )
    .all(warehouseId) as Array<Record<string, any>>;

  for (const pk of pickingQueue) {
    pk.lines = db
      .prepare('SELECT *, MAX(0, requested_qty - picked_qty) AS remaining_qty FROM picking_lines WHERE picking_order_id = ?')
      .all(pk.id);
    pk.transactions = db
      .prepare('SELECT * FROM picking_transactions WHERE picking_order_id = ? ORDER BY created_at DESC')
      .all(pk.id);
    pk.assignmentHistory = db
      .prepare('SELECT * FROM picking_assignment_history WHERE picking_order_id = ? ORDER BY reassigned_at DESC')
      .all(pk.id);
  }

  const assignedOrders = db
    .prepare(
      `SELECT DISTINCT so.id, so.order_number, so.status, so.picking_status, so.packing_status, so.shipping_status,
              so.priority, so.order_date, so.delivery_method,
              c.name AS customer_name, c.name_ar AS customer_name_ar,
              (SELECT COALESCE(SUM(sol.ordered_qty), 0) FROM sales_order_lines sol WHERE sol.sales_order_id = so.id AND sol.warehouse_id = ?) AS wh_ordered_qty,
              (SELECT COALESCE(SUM(sol.picked_qty), 0) FROM sales_order_lines sol WHERE sol.sales_order_id = so.id AND sol.warehouse_id = ?) AS wh_picked_qty
       FROM sales_orders so
       JOIN customers c ON c.id = so.customer_id
       LEFT JOIN sales_order_lines sol2 ON sol2.sales_order_id = so.id
       WHERE so.deleted_at IS NULL AND (so.warehouse_id = ? OR sol2.warehouse_id = ?)
       ORDER BY so.order_date DESC`
    )
    .all(warehouseId, warehouseId, warehouseId, warehouseId);

  const pickerActivity = db
    .prepare(
      `SELECT user_id, user_name,
              COUNT(*) AS tx_count,
              SUM(CASE WHEN qty_delta > 0 THEN qty_delta ELSE 0 END) AS units_picked,
              SUM(CASE WHEN qty_delta < 0 THEN ABS(qty_delta) ELSE 0 END) AS units_reversed,
              MAX(created_at) AS last_activity_at
       FROM picking_transactions
       WHERE warehouse_id = ?
       GROUP BY user_id, user_name
       ORDER BY last_activity_at DESC`
    )
    .all(warehouseId);

  const stockAvailability = db
    .prepare(
      `SELECT i.id, i.product_id, p.code AS item_code, p.search_name, p.name_ar, pb.barcode,
              wl.code AS location_code, wl.zone, wl.is_blocked AS location_blocked,
              i.physical_qty, i.reserved_qty, i.blocked_qty, i.damaged_qty,
              (i.physical_qty - i.reserved_qty - i.blocked_qty - i.damaged_qty) AS available_qty
       FROM inventory i
       JOIN products p ON p.id = i.product_id
       LEFT JOIN product_barcodes pb ON pb.product_id = p.id AND pb.is_primary = 1
       JOIN warehouse_locations wl ON wl.id = i.location_id
       WHERE i.warehouse_id = ? AND p.deleted_at IS NULL
       ORDER BY p.code`
    )
    .all(warehouseId);

  const crossWarehouseLookup = db
    .prepare(
      `SELECT p.code AS item_code, p.search_name, w.id AS warehouse_id, w.name AS warehouse_name,
              COALESCE(SUM(CASE WHEN wl.is_blocked = 0 THEN i.physical_qty - i.reserved_qty - i.blocked_qty - i.damaged_qty ELSE 0 END), 0) AS available_qty
       FROM inventory i
       JOIN products p ON p.id = i.product_id
       JOIN warehouses w ON w.id = i.warehouse_id
       JOIN warehouse_locations wl ON wl.id = i.location_id
       WHERE w.is_active = 1 AND p.deleted_at IS NULL
       GROUP BY p.id, w.id
       ORDER BY p.code, w.code`
    )
    .all();

  const pickingHistory = db
    .prepare(
      `SELECT pt.*, pk.picking_number, so.order_number
       FROM picking_transactions pt
       JOIN picking_orders pk ON pk.id = pt.picking_order_id
       JOIN sales_orders so ON so.id = pt.sales_order_id
       WHERE pt.warehouse_id = ?
       ORDER BY pt.created_at DESC
       LIMIT 60`
    )
    .all(warehouseId);

  const packingQueue = db
    .prepare(
      `SELECT DISTINCT so.id, so.order_number, so.status, so.picking_status, so.packing_status, c.name AS customer_name, c.name_ar AS customer_name_ar
       FROM sales_orders so
       JOIN customers c ON c.id = so.customer_id
       LEFT JOIN sales_order_lines sol ON sol.sales_order_id = so.id
       WHERE so.deleted_at IS NULL AND (so.warehouse_id = ? OR sol.warehouse_id = ?)
         AND so.status IN ('Picked', 'Partially Picked', 'Packing In Progress', 'Packing Exception', 'Packed', 'Ready to Ship')
       ORDER BY so.updated_at DESC`
    )
    .all(warehouseId, warehouseId);

  const eligiblePickers = db
    .prepare(
      `SELECT u.id, u.name, u.name_ar, u.role_id
       FROM users u
       JOIN warehouse_users wu ON wu.user_id = u.id
       WHERE u.is_active = 1 AND wu.warehouse_id = ? AND wu.can_pick = 1
       ORDER BY u.name`
    )
    .all(warehouseId);

  res.json(
    redactFinancialsForUser(
      {
        warehouse,
        permissions: {
          canView: canAccessWarehouse(req.user!, warehouseId, 'view'),
          canPick: canAccessWarehouse(req.user!, warehouseId, 'pick'),
          canPack: canAccessWarehouse(req.user!, warehouseId, 'pack'),
          canManageStock: canAccessWarehouse(req.user!, warehouseId, 'stock'),
          canSupervise: canAccessWarehouse(req.user!, warehouseId, 'supervise'),
        },
        pickingQueue,
        assignedOrders,
        pickerActivity,
        stockAvailability,
        crossWarehouseLookup,
        pickingHistory,
        packingQueue,
        eligiblePickers,
      },
      req.user!
    )
  );
});

operationsAndWmsRouter.post('/locations', requireAuth, requirePermission('warehouse.write'), (req: AuthedRequest, res) => {
  const { warehouseId, zone, aisle, rack, shelf, bin, maxWeightKg } = req.body || {};
  if (!warehouseId || !zone || !aisle || !rack || !shelf || !bin) {
    res.status(400).json({ error: 'All spatial location hierarchy fields are required.' });
    return;
  }
  if (!canAccessWarehouse(req.user!, String(warehouseId), 'stock')) {
    res.status(403).json({ error: `Permission denied to create locations inside ${warehouseId}.` });
    return;
  }
  const whShort = String(warehouseId).replace('WH-', '');
  const code = `${whShort}-${String(zone).slice(0, 2).toUpperCase()}-${aisle}-${rack}-${shelf}-${bin}`.toUpperCase();
  const id = `LOC-${Date.now()}`;
  try {
    db.prepare(
      `INSERT INTO warehouse_locations (id, warehouse_id, zone, aisle, rack, shelf, bin, code, max_weight_kg, is_blocked)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0)`
    ).run(id, warehouseId, zone, aisle, rack, shelf, bin, code, Number(maxWeightKg || 1000));
    logAudit(req.user!, 'WMS', 'CREATE_LOCATION', 'WarehouseLocation', id, code, `Created bin ${code}`, req.ip);
    res.status(201).json({ id, code });
  } catch {
    res.status(409).json({ error: 'Location code already exists.' });
  }
});

operationsAndWmsRouter.patch('/locations/:id/block', requireAuth, requirePermission('warehouse.write'), (req: AuthedRequest, res) => {
  const loc = db.prepare('SELECT id, warehouse_id FROM warehouse_locations WHERE id = ?').get(req.params.id) as
    | { id: string; warehouse_id: string }
    | undefined;
  if (!loc) {
    res.status(404).json({ error: 'Location not found.' });
    return;
  }
  if (!canAccessWarehouse(req.user!, loc.warehouse_id, 'stock')) {
    res.status(403).json({ error: `Permission denied to modify location in ${loc.warehouse_id}.` });
    return;
  }
  const { isBlocked, isFrozen, blockReason } = req.body || {};
  const locked = Boolean(isBlocked !== undefined ? isBlocked : isFrozen);
  db.prepare('UPDATE warehouse_locations SET is_blocked = ?, is_frozen = ?, block_reason = ? WHERE id = ?').run(
    locked ? 1 : 0,
    locked ? 1 : 0,
    locked ? String(blockReason || 'Maintenance / Cycle Hold') : null,
    req.params.id
  );
  logAudit(req.user!, 'WMS', locked ? 'FREEZE_LOCATION' : 'UNFREEZE_LOCATION', 'WarehouseLocation', String(req.params.id), String(req.params.id), String(blockReason || 'Updated bin lock'), req.ip);
  res.json({ ok: true, isBlocked: locked, isFrozen: locked });
});

operationsAndWmsRouter.patch('/locations/:id/capacity', requireAuth, requirePermission('warehouse.write'), (req: AuthedRequest, res) => {
  const loc = db.prepare('SELECT id, warehouse_id, code FROM warehouse_locations WHERE id = ?').get(req.params.id) as
    | { id: string; warehouse_id: string; code: string }
    | undefined;
  if (!loc) {
    res.status(404).json({ error: 'Location not found.' });
    return;
  }
  if (!canAccessWarehouse(req.user!, loc.warehouse_id, 'stock')) {
    res.status(403).json({ error: `Permission denied inside ${loc.warehouse_id}.` });
    return;
  }
  const { maxCapacity, isActive } = req.body || {};
  if (maxCapacity !== undefined) {
    db.prepare('UPDATE warehouse_locations SET max_capacity = ? WHERE id = ?').run(Math.max(1, Number(maxCapacity)), loc.id);
  }
  if (isActive !== undefined) {
    db.prepare('UPDATE warehouse_locations SET is_active = ? WHERE id = ?').run(isActive ? 1 : 0, loc.id);
  }
  res.json({ ok: true, id: loc.id });
});

// --- LOCATION TRACEABILITY BALANCES & MOVEMENT HISTORY ---
operationsAndWmsRouter.get('/locations/balances', requireAuth, requirePermission('warehouse.read'), (req: AuthedRequest, res) => {
  const warehouseId = String(req.query.warehouseId || '');
  const productId = String(req.query.productId || '');
  const locationCode = String(req.query.locationCode || '').trim();
  const viewableIds = getViewableWarehouseIds(req.user!);

  if (warehouseId && warehouseId !== 'ALL' && !canAccessWarehouse(req.user!, warehouseId, 'view')) {
    res.status(403).json({ error: `Access denied to view location balances for ${warehouseId}.` });
    return;
  }

  const clauses = ['p.deleted_at IS NULL'];
  const args: SQLInputValue[] = [];
  if (warehouseId && warehouseId !== 'ALL') {
    clauses.push('i.warehouse_id = ?');
    args.push(warehouseId);
  } else if (viewableIds.length > 0 && req.user!.roleId !== 'ROLE-ADMIN' && req.user!.roleId !== 'ROLE-GM') {
    clauses.push(`i.warehouse_id IN (${viewableIds.map(() => '?').join(',')})`);
    args.push(...viewableIds);
  }
  if (productId) {
    clauses.push('(i.product_id = ? OR p.code = ?)');
    args.push(productId, productId);
  }
  if (locationCode) {
    clauses.push('wl.code LIKE ?');
    args.push(`%${locationCode}%`);
  }

  const balances = db
    .prepare(
      `SELECT i.id, i.product_id, p.code AS item_code, p.search_name, p.name_ar, pb.barcode, p.unit_of_measure,
              i.warehouse_id, w.name AS warehouse_name, w.name_ar AS warehouse_name_ar,
              i.location_id, wl.code AS location_code, wl.zone, wl.location_type, wl.max_capacity,
              wl.is_active, wl.is_blocked, wl.is_frozen,
              i.physical_qty, i.physical_qty AS on_hand_qty, i.reserved_qty, i.blocked_qty, i.damaged_qty,
              (i.physical_qty - i.reserved_qty - i.blocked_qty - i.damaged_qty) AS available_qty,
              i.last_updated
       FROM inventory i
       JOIN products p ON p.id = i.product_id
       LEFT JOIN product_barcodes pb ON pb.product_id = p.id AND pb.is_primary = 1
       JOIN warehouses w ON w.id = i.warehouse_id
       JOIN warehouse_locations wl ON wl.id = i.location_id
       WHERE ${clauses.join(' AND ')}
       ORDER BY p.code, w.code, wl.code`
    )
    .all(...args);

  res.json({ balances });
});

operationsAndWmsRouter.get('/locations/movements', requireAuth, requirePermission('locations.history.read'), (req: AuthedRequest, res) => {
  const warehouseId = String(req.query.warehouseId || '');
  const productId = String(req.query.productId || '');
  const locationCode = String(req.query.locationCode || '').trim();
  const movementType = String(req.query.movementType || '').trim();
  const status = String(req.query.status || '').trim();
  const search = String(req.query.search || '').trim();
  const viewableIds = getViewableWarehouseIds(req.user!);

  if (warehouseId && warehouseId !== 'ALL' && !canAccessWarehouse(req.user!, warehouseId, 'view')) {
    res.status(403).json({ error: `Access denied to view location movements for ${warehouseId}.` });
    return;
  }

  const clauses = ['1=1'];
  const args: SQLInputValue[] = [];
  if (warehouseId && warehouseId !== 'ALL') {
    clauses.push('(source_warehouse_id = ? OR dest_warehouse_id = ?)');
    args.push(warehouseId, warehouseId);
  } else if (viewableIds.length > 0 && req.user!.roleId !== 'ROLE-ADMIN' && req.user!.roleId !== 'ROLE-GM') {
    const placeholders = viewableIds.map(() => '?').join(',');
    clauses.push(`(source_warehouse_id IN (${placeholders}) OR dest_warehouse_id IN (${placeholders}))`);
    args.push(...viewableIds, ...viewableIds);
  }
  if (productId) {
    clauses.push('(product_id = ? OR item_code = ?)');
    args.push(productId, productId);
  }
  if (locationCode) {
    clauses.push('(source_location_code LIKE ? OR dest_location_code LIKE ?)');
    args.push(`%${locationCode}%`, `%${locationCode}%`);
  }
  if (movementType) {
    clauses.push('movement_type = ?');
    args.push(movementType);
  }
  if (status) {
    clauses.push('movement_status = ?');
    args.push(status);
  }
  if (search) {
    clauses.push('(movement_number LIKE ? OR item_code LIKE ? OR item_description LIKE ? OR barcode LIKE ? OR reference_number LIKE ? OR source_location_code LIKE ? OR dest_location_code LIKE ?)');
    const like = `%${search}%`;
    args.push(like, like, like, like, like, like, like);
  }

  const movements = db
    .prepare(`SELECT * FROM location_movements WHERE ${clauses.join(' AND ')} ORDER BY created_at DESC, id DESC LIMIT 300`)
    .all(...args);

  res.json({ movements });
});

operationsAndWmsRouter.post('/locations/movements', requireAuth, requirePermission('locations.move'), (req: AuthedRequest, res) => {
  const { productId, sourceLocationId, destLocationId, quantity, comments, referenceType, referenceNumber, requireApproval, idempotencyKey } =
    req.body || {};
  const result = executeLocationMove({
    productId: String(productId || ''),
    sourceLocationId: String(sourceLocationId || ''),
    destLocationId: String(destLocationId || ''),
    quantity: Number(quantity || 0),
    comments: comments ? String(comments) : undefined,
    referenceType: referenceType ? String(referenceType) : undefined,
    referenceNumber: referenceNumber ? String(referenceNumber) : undefined,
    requireApproval: Boolean(requireApproval),
    idempotencyKey: idempotencyKey || (req.headers['x-idempotency-key'] as string | undefined) || null,
    user: req.user!,
    ip: req.ip,
  });

  if (!result.ok) {
    res.status(result.code).json({ error: result.error });
    return;
  }
  res.status(result.idempotentReplay ? 200 : 201).json({
    ...result,
    movementId: result.id,
    movementStatus: result.status,
  });
});

operationsAndWmsRouter.post('/locations/movements/:id/approve', requireAuth, requirePermission('transfers.approve'), (req: AuthedRequest, res) => {
  const result = approvePendingLocationMovement(String(req.params.id), req.user!, req.body?.comments, req.ip);
  if (!result.ok) {
    res.status(result.code).json({ error: result.error });
    return;
  }
  res.json(result);
});

operationsAndWmsRouter.post('/locations/movements/:id/reject', requireAuth, requirePermission('transfers.approve'), (req: AuthedRequest, res) => {
  const result = rejectOrCancelPendingMovement(String(req.params.id), req.user!, 'Rejected', String(req.body?.reason || 'Rejected by supervisor'), req.ip);
  if (!result.ok) {
    res.status(result.code).json({ error: result.error });
    return;
  }
  res.json(result);
});

operationsAndWmsRouter.post('/locations/movements/:id/cancel', requireAuth, requirePermission('locations.move'), (req: AuthedRequest, res) => {
  const result = rejectOrCancelPendingMovement(String(req.params.id), req.user!, 'Cancelled', String(req.body?.reason || 'Cancelled before posting'), req.ip);
  if (!result.ok) {
    res.status(result.code).json({ error: result.error });
    return;
  }
  res.json(result);
});

// --- TRANSFERS ---
operationsAndWmsRouter.get('/transfers', requireAuth, requirePermission('warehouse.read'), (_req, res) => {
  const transfers = db.prepare('SELECT * FROM transfers ORDER BY id DESC').all() as Array<Record<string, any>>;
  for (const t of transfers) {
    t.lines = db.prepare('SELECT * FROM transfer_lines WHERE transfer_id = ?').all(t.id);
  }
  res.json({ transfers });
});

operationsAndWmsRouter.post('/transfers', requireAuth, requirePermission('transfers.execute'), (req: AuthedRequest, res) => {
  const { fromWarehouseId, toWarehouseId, notes, lines } = req.body || {};
  if (!fromWarehouseId || !toWarehouseId || fromWarehouseId === toWarehouseId || !Array.isArray(lines) || lines.length === 0) {
    res.status(400).json({ error: 'Valid source warehouse, distinct destination warehouse, and lines are required.' });
    return;
  }

  const id = `TRF-${Date.now()}-${crypto.randomBytes(2).toString('hex')}`;
  const transferNumber = nextSequenceCode('transfers', 'transfer_number', 'TRF-2026-', 4);

  withTransaction(() => {
    db.prepare(
      `INSERT INTO transfers (id, transfer_number, from_warehouse_id, to_warehouse_id, status, requested_by, notes)
       VALUES (?, ?, ?, ?, 'Pending Approval', ?, ?)`
    ).run(id, transferNumber, fromWarehouseId, toWarehouseId, req.user!.name, notes || '');

    const insLine = db.prepare(
      `INSERT INTO transfer_lines (id, transfer_id, product_id, item_code, item_name, quantity, received_qty, source_location_id, source_location_code, dest_location_id, dest_location_code)
       VALUES (?, ?, ?, ?, ?, ?, 0, ?, ?, ?, ?)`
    );
    for (let i = 0; i < lines.length; i++) {
      const l = lines[i];
      const prod = db.prepare('SELECT id, code, search_name FROM products WHERE id = ?').get(l.productId) as
        | { id: string; code: string; search_name: string }
        | undefined;
      if (!prod) throw new Error('Product not found');
      const srcLoc = l.sourceLocationId
        ? (db.prepare('SELECT id, code FROM warehouse_locations WHERE id = ? OR code = ?').get(l.sourceLocationId, l.sourceLocationId) as { id: string; code: string } | undefined)
        : (db
            .prepare(
              `SELECT wl.id, wl.code FROM inventory inv JOIN warehouse_locations wl ON wl.id = inv.location_id
               WHERE inv.product_id = ? AND inv.warehouse_id = ? AND wl.is_blocked = 0 AND wl.is_frozen = 0
               ORDER BY (inv.physical_qty - inv.reserved_qty - inv.blocked_qty - inv.damaged_qty) DESC LIMIT 1`
            )
            .get(prod.id, fromWarehouseId) as { id: string; code: string } | undefined);
      const dstLoc = l.destLocationId
        ? (db.prepare('SELECT id, code FROM warehouse_locations WHERE id = ? OR code = ?').get(l.destLocationId, l.destLocationId) as { id: string; code: string } | undefined)
        : (db
            .prepare('SELECT id, code FROM warehouse_locations WHERE warehouse_id = ? AND is_blocked = 0 AND is_frozen = 0 AND is_active = 1 ORDER BY code LIMIT 1')
            .get(toWarehouseId) as { id: string; code: string } | undefined);

      insLine.run(
        `TRFL-${Date.now()}-${i}`,
        id,
        prod.id,
        prod.code,
        prod.search_name,
        parseInt(String(l.quantity), 10),
        srcLoc?.id || null,
        srcLoc?.code || null,
        dstLoc?.id || null,
        dstLoc?.code || null
      );
    }
    logAudit(req.user!, 'Transfers', 'CREATE_TRANSFER', 'Transfer', id, transferNumber, `${fromWarehouseId} -> ${toWarehouseId}`, req.ip);
  });

  res.status(201).json({ id, transferNumber });
});

operationsAndWmsRouter.post('/transfers/:id/dispatch', requireAuth, requirePermission('transfers.approve'), (req: AuthedRequest, res) => {
  const out = withTransaction(() => {
    const trf = db.prepare('SELECT * FROM transfers WHERE id = ?').get(req.params.id) as Record<string, any> | undefined;
    if (!trf || trf.status !== 'Pending Approval') {
      return { ok: false as const, code: 422, error: 'Transfer not ready for dispatch.' };
    }
    const lines = db.prepare('SELECT * FROM transfer_lines WHERE transfer_id = ?').all(trf.id) as Array<Record<string, any>>;
    const now = new Date().toISOString().replace('T', ' ').substring(0, 19);

    for (const l of lines) {
      const inv = l.source_location_id
        ? (db
            .prepare('SELECT * FROM inventory WHERE product_id = ? AND warehouse_id = ? AND location_id = ?')
            .get(l.product_id, trf.from_warehouse_id, l.source_location_id) as Record<string, any> | undefined)
        : (db
            .prepare(
              `SELECT inv.* FROM inventory inv JOIN warehouse_locations wl ON wl.id = inv.location_id
               WHERE inv.product_id = ? AND inv.warehouse_id = ? AND wl.is_blocked = 0 AND wl.is_frozen = 0
               ORDER BY (inv.physical_qty - inv.reserved_qty - inv.blocked_qty - inv.damaged_qty) DESC LIMIT 1`
            )
            .get(l.product_id, trf.from_warehouse_id) as Record<string, any> | undefined);
      const avail = inv ? Number(inv.physical_qty) - Number(inv.reserved_qty) - Number(inv.blocked_qty) - Number(inv.damaged_qty) : 0;
      if (!inv || avail < Number(l.quantity)) {
        return { ok: false as const, code: 422, error: `Insufficient available stock for ${l.item_code} in ${trf.from_warehouse_id}` };
      }

      const srcLoc = db.prepare('SELECT id, code FROM warehouse_locations WHERE id = ?').get(inv.location_id) as { id: string; code: string } | undefined;
      db.prepare('UPDATE transfer_lines SET source_location_id = ?, source_location_code = ? WHERE id = ?').run(
        inv.location_id,
        srcLoc?.code || String(inv.location_id),
        l.id
      );

      db.prepare('UPDATE inventory SET physical_qty = physical_qty - ?, last_updated = ? WHERE id = ?').run(l.quantity, now, inv.id);
      const txNum = nextSequenceCode('inventory_transactions', 'tx_number', 'TX-2026-', 4);
      const prod = db.prepare('SELECT standard_cost FROM products WHERE id = ?').get(l.product_id) as { standard_cost: number };
      db.prepare(
        `INSERT INTO inventory_transactions (id, tx_number, timestamp, product_id, product_code, warehouse_id, source_location_id, quantity, unit_cost, tx_type, ref_doc_type, ref_doc_number, user_id, user_name, reason, direction)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'STOCK_TRANSFER', 'TRANSFER', ?, ?, ?, ?, 'OUT')`
      ).run(
        `TX-${Date.now()}-${crypto.randomBytes(2).toString('hex')}`,
        txNum,
        now,
        l.product_id,
        l.item_code,
        trf.from_warehouse_id,
        inv.location_id,
        -Number(l.quantity),
        prod.standard_cost,
        String(trf.transfer_number),
        req.user!.id,
        req.user!.name,
        `Dispatched transfer from ${srcLoc?.code || inv.location_id} to ${trf.to_warehouse_id}`
      );

      recordLocationMovement({
        productId: String(l.product_id),
        quantity: Number(l.quantity),
        sourceWarehouseId: String(trf.from_warehouse_id),
        sourceLocationId: String(inv.location_id),
        sourceLocationCode: srcLoc?.code || String(inv.location_id),
        destWarehouseId: String(trf.to_warehouse_id),
        destLocationId: l.dest_location_id ? String(l.dest_location_id) : null,
        destLocationCode: l.dest_location_code ? String(l.dest_location_code) : 'IN-TRANSIT',
        movementType: 'TRANSFER_OUT',
        referenceType: 'TRANSFER',
        referenceNumber: String(trf.transfer_number),
        employee: { id: req.user!.id, name: req.user!.name },
        supervisor: { id: req.user!.id, name: req.user!.name },
        approvalStatus: 'Approved',
        movementStatus: 'Posted',
        comments: `Inter-warehouse transfer dispatch ${trf.from_warehouse_id} -> ${trf.to_warehouse_id}`,
        timestampIso: now,
      });
    }

    db.prepare("UPDATE transfers SET status = 'In-Transit', approved_by = ?, dispatched_at = ? WHERE id = ?").run(
      req.user!.name,
      now,
      trf.id
    );
    logAudit(req.user!, 'Transfers', 'DISPATCH_TRANSFER', 'Transfer', String(trf.id), String(trf.transfer_number), `Dispatched from ${trf.from_warehouse_id}`, req.ip);
    return { ok: true as const };
  });

  if (!out.ok) {
    res.status(out.code).json({ error: out.error });
    return;
  }
  res.json(out);
});

operationsAndWmsRouter.post('/transfers/:id/receive', requireAuth, requirePermission('transfers.execute'), (req: AuthedRequest, res) => {
  const requestedDestLocId = req.body?.destLocationId ? String(req.body.destLocationId) : null;
  const out = withTransaction(() => {
    const trf = db.prepare('SELECT * FROM transfers WHERE id = ?').get(req.params.id) as Record<string, any> | undefined;
    if (!trf || trf.status !== 'In-Transit') {
      return { ok: false as const, code: 422, error: 'Transfer must be In-Transit to receive.' };
    }
    const lines = db.prepare('SELECT * FROM transfer_lines WHERE transfer_id = ?').all(trf.id) as Array<Record<string, any>>;
    const defaultDestLoc = requestedDestLocId
      ? (db
          .prepare('SELECT id, code, warehouse_id, is_blocked, is_frozen, is_active FROM warehouse_locations WHERE (id = ? OR code = ?) AND warehouse_id = ? LIMIT 1')
          .get(requestedDestLocId, requestedDestLocId, trf.to_warehouse_id) as Record<string, any> | undefined)
      : (db
          .prepare('SELECT id, code, warehouse_id, is_blocked, is_frozen, is_active FROM warehouse_locations WHERE warehouse_id = ? AND is_blocked = 0 AND is_frozen = 0 AND is_active = 1 ORDER BY code LIMIT 1')
          .get(trf.to_warehouse_id) as Record<string, any> | undefined);
    if (!defaultDestLoc || Number(defaultDestLoc.is_blocked) === 1 || Number(defaultDestLoc.is_frozen) === 1 || Number(defaultDestLoc.is_active) === 0) {
      return { ok: false as const, code: 422, error: 'No active non-frozen bin location found in destination warehouse.' };
    }

    const now = new Date().toISOString().replace('T', ' ').substring(0, 19);
    for (const l of lines) {
      const lineDestLoc = l.dest_location_id && !requestedDestLocId
        ? ((db
            .prepare('SELECT id, code FROM warehouse_locations WHERE id = ? AND warehouse_id = ? AND is_blocked = 0 AND is_frozen = 0 AND is_active = 1')
            .get(l.dest_location_id, trf.to_warehouse_id) as { id: string; code: string } | undefined) || { id: String(defaultDestLoc.id), code: String(defaultDestLoc.code) })
        : { id: String(defaultDestLoc.id), code: String(defaultDestLoc.code) };

      const existing = db
        .prepare('SELECT id FROM inventory WHERE product_id = ? AND warehouse_id = ? AND location_id = ?')
        .get(l.product_id, trf.to_warehouse_id, lineDestLoc.id) as { id: string } | undefined;
      if (existing) {
        db.prepare('UPDATE inventory SET physical_qty = physical_qty + ?, last_updated = ? WHERE id = ?').run(l.quantity, now, existing.id);
      } else {
        db.prepare(
          `INSERT INTO inventory (id, product_id, warehouse_id, location_id, physical_qty, reserved_qty, blocked_qty, damaged_qty, last_updated)
           VALUES (?, ?, ?, ?, ?, 0, 0, 0, ?)`
        ).run(`BAL-${Date.now()}-${crypto.randomBytes(2).toString('hex')}`, l.product_id, trf.to_warehouse_id, lineDestLoc.id, l.quantity, now);
      }
      db.prepare('UPDATE transfer_lines SET received_qty = quantity, dest_location_id = ?, dest_location_code = ? WHERE id = ?').run(
        lineDestLoc.id,
        lineDestLoc.code,
        l.id
      );

      const txNum = nextSequenceCode('inventory_transactions', 'tx_number', 'TX-2026-', 4);
      const prod = db.prepare('SELECT standard_cost FROM products WHERE id = ?').get(l.product_id) as { standard_cost: number };
      db.prepare(
        `INSERT INTO inventory_transactions (id, tx_number, timestamp, product_id, product_code, warehouse_id, destination_location_id, quantity, unit_cost, tx_type, ref_doc_type, ref_doc_number, user_id, user_name, reason, direction)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'STOCK_TRANSFER', 'TRANSFER', ?, ?, ?, ?, 'IN')`
      ).run(
        `TX-${Date.now()}-${crypto.randomBytes(2).toString('hex')}`,
        txNum,
        now,
        l.product_id,
        l.item_code,
        trf.to_warehouse_id,
        lineDestLoc.id,
        Number(l.quantity),
        prod.standard_cost,
        String(trf.transfer_number),
        req.user!.id,
        req.user!.name,
        `Received transfer into ${lineDestLoc.code} from ${trf.from_warehouse_id}`
      );

      recordLocationMovement({
        productId: String(l.product_id),
        quantity: Number(l.quantity),
        sourceWarehouseId: String(trf.from_warehouse_id),
        sourceLocationId: l.source_location_id ? String(l.source_location_id) : null,
        sourceLocationCode: l.source_location_code ? String(l.source_location_code) : 'IN-TRANSIT',
        destWarehouseId: String(trf.to_warehouse_id),
        destLocationId: lineDestLoc.id,
        destLocationCode: lineDestLoc.code,
        movementType: 'TRANSFER_IN',
        referenceType: 'TRANSFER',
        referenceNumber: String(trf.transfer_number),
        employee: { id: req.user!.id, name: req.user!.name },
        supervisor: { id: req.user!.id, name: String(trf.approved_by || req.user!.name) },
        approvalStatus: 'Approved',
        movementStatus: 'Posted',
        comments: `Received inter-warehouse transfer into ${lineDestLoc.code}`,
        timestampIso: now,
      });
    }

    db.prepare("UPDATE transfers SET status = 'Received', received_at = ? WHERE id = ?").run(now, trf.id);
    logAudit(req.user!, 'Transfers', 'RECEIVE_TRANSFER', 'Transfer', String(trf.id), String(trf.transfer_number), `Received at ${trf.to_warehouse_id}`, req.ip);
    return { ok: true as const };
  });

  if (!out.ok) {
    res.status(out.code).json({ error: out.error });
    return;
  }
  res.json(out);
});

// --- ADVANCED PAPER & CUMULATIVE PICKING ENGINE (ZERO DUPLICATE-PICK, ATOMIC, MULTI-PICKER) ---
operationsAndWmsRouter.get('/picking', requireAuth, requirePermission('warehouse.read'), (req: AuthedRequest, res) => {
  const warehouseId = String(req.query.warehouseId || '');
  const viewableIds = getViewableWarehouseIds(req.user!);

  if (warehouseId && warehouseId !== 'ALL' && !canAccessWarehouse(req.user!, warehouseId, 'view')) {
    res.status(403).json({ error: `Access denied to view picking tasks in warehouse ${warehouseId}.` });
    return;
  }

  let where = 'WHERE 1=1';
  const args: SQLInputValue[] = [];
  if (warehouseId && warehouseId !== 'ALL') {
    where += ' AND pk.warehouse_id = ?';
    args.push(warehouseId);
  } else if (viewableIds.length > 0 && req.user!.roleId !== 'ROLE-ADMIN' && req.user!.roleId !== 'ROLE-GM') {
    where += ` AND pk.warehouse_id IN (${viewableIds.map(() => '?').join(',')})`;
    args.push(...viewableIds);
  }

  const pickingOrders = db
    .prepare(
      `SELECT pk.*, so.status AS order_status, so.priority, c.name AS customer_name, c.name_ar AS customer_name_ar,
              w.name AS warehouse_name, w.name_ar AS warehouse_name_ar
       FROM picking_orders pk
       JOIN sales_orders so ON so.id = pk.sales_order_id
       JOIN customers c ON c.id = so.customer_id
       JOIN warehouses w ON w.id = pk.warehouse_id
       ${where}
       ORDER BY pk.created_at DESC`
    )
    .all(...args) as Array<Record<string, any>>;

  for (const pk of pickingOrders) {
    pk.lines = db
      .prepare('SELECT *, MAX(0, requested_qty - picked_qty) AS remaining_qty FROM picking_lines WHERE picking_order_id = ?')
      .all(pk.id);
    pk.transactions = db
      .prepare('SELECT * FROM picking_transactions WHERE picking_order_id = ? ORDER BY created_at DESC')
      .all(pk.id);
    pk.sessions = db
      .prepare('SELECT * FROM picking_sessions WHERE picking_order_id = ? ORDER BY started_at DESC')
      .all(pk.id);
    pk.assignmentHistory = db
      .prepare('SELECT * FROM picking_assignment_history WHERE picking_order_id = ? ORDER BY reassigned_at DESC')
      .all(pk.id);
  }

  const eligiblePickers = db
    .prepare(
      `SELECT DISTINCT u.id, u.name, u.name_ar, u.default_warehouse_id, wu.warehouse_id
       FROM users u
       JOIN warehouse_users wu ON wu.user_id = u.id AND wu.can_pick = 1
       WHERE u.is_active = 1
       ORDER BY u.name`
    )
    .all();

  res.json({ pickingOrders, eligiblePickers });
});

operationsAndWmsRouter.post('/picking/create', requireAuth, requirePermission('picking.execute'), (req: AuthedRequest, res) => {
  const { orderId, warehouseId, assignedPickerId, idempotencyKey } = req.body || {};
  if (!orderId || !warehouseId) {
    res.status(400).json({ error: 'orderId and warehouseId are required.' });
    return;
  }

  // Enforce warehouse-scoped picking permission
  if (!canAccessWarehouse(req.user!, String(warehouseId), 'pick')) {
    res.status(403).json({ error: `Access Denied: You are not authorized to pick in warehouse ${warehouseId}.` });
    return;
  }

  if (idempotencyKey) {
    const existingKey = db.prepare('SELECT id, picking_number FROM picking_orders WHERE idempotency_key = ?').get(String(idempotencyKey)) as
      | { id: string; picking_number: string }
      | undefined;
    if (existingKey) {
      res.status(200).json({ ok: true, id: existingKey.id, pickingNumber: existingKey.picking_number, idempotentReplay: true });
      return;
    }
  }

  const out = withTransaction(() => {
    const order = db.prepare('SELECT * FROM sales_orders WHERE id = ? AND deleted_at IS NULL').get(orderId) as
      | Record<string, any>
      | undefined;
    if (!order) return { ok: false as const, code: 404, error: 'Sales order not found' };

    const existingActive = db
      .prepare("SELECT id, picking_number FROM picking_orders WHERE sales_order_id = ? AND warehouse_id = ? AND status != 'Picking Reversed'")
      .get(orderId, warehouseId) as { id: string; picking_number: string } | undefined;
    if (existingActive) {
      return {
        ok: false as const,
        code: 409,
        error: `Picking list ${existingActive.picking_number} already exists for ${order.order_number} in ${warehouseId}.`,
      };
    }

    const lines = db
      .prepare('SELECT * FROM sales_order_lines WHERE sales_order_id = ? AND warehouse_id = ? AND allocated_qty > 0')
      .all(orderId, warehouseId) as Array<Record<string, any>>;
    if (lines.length === 0) {
      return { ok: false as const, code: 422, error: `No allocated lines found for ${order.order_number} in ${warehouseId}.` };
    }

    // Authenticated picker attribution (supervisor may assign authorized picker in same warehouse)
    let targetPickerId = req.user!.id;
    let targetPickerName = req.user!.name;
    if (assignedPickerId && assignedPickerId !== req.user!.id && hasPermission(req.user!, 'picking.supervise')) {
      const targetUser = db
        .prepare(
          `SELECT u.id, u.name FROM users u
           JOIN warehouse_users wu ON wu.user_id = u.id
           WHERE u.id = ? AND u.is_active = 1 AND wu.warehouse_id = ? AND wu.can_pick = 1`
        )
        .get(String(assignedPickerId), String(warehouseId)) as { id: string; name: string } | undefined;
      if (!targetUser) {
        return { ok: false as const, code: 422, error: `Assigned user is not authorized to pick inside ${warehouseId}.` };
      }
      targetPickerId = targetUser.id;
      targetPickerName = targetUser.name;
    }

    const plId = `PL-${Date.now()}-${crypto.randomBytes(2).toString('hex')}`;
    const plNum = nextSequenceCode('picking_orders', 'picking_number', 'PL-2026-', 4);
    const sessId = `PKS-${Date.now()}-${crypto.randomBytes(2).toString('hex')}`;
    const sessNum = nextSequenceCode('picking_sessions', 'session_number', 'SESS-2026-', 4);
    const now = new Date().toISOString().replace('T', ' ').substring(0, 19);

    db.prepare(
      `INSERT INTO picking_orders (id, picking_number, sales_order_id, sales_order_number, warehouse_id, status, picker_name, assigned_picker_id, assigned_picker_name, supervisor_name, warehouse_responsible_id, warehouse_responsible_name, session_id, idempotency_key, created_at, printed_count, notes, version)
       VALUES (?, ?, ?, ?, ?, 'Picking List Created', ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 'Created. Physical floor picking NOT yet completed.', 1)`
    ).run(
      plId,
      plNum,
      orderId,
      order.order_number,
      warehouseId,
      targetPickerName,
      targetPickerId,
      targetPickerName,
      req.user!.name,
      req.user!.id,
      req.user!.name,
      sessId,
      idempotencyKey ? String(idempotencyKey) : null,
      now
    );

    db.prepare(
      `INSERT INTO picking_sessions (id, session_number, picking_order_id, sales_order_id, warehouse_id, assigned_picker_id, assigned_picker_name, status, started_at, device_info, notes)
       VALUES (?, ?, ?, ?, ?, ?, ?, 'Created', ?, ?, 'Session initialized on pick list creation')`
    ).run(sessId, sessNum, plId, orderId, warehouseId, targetPickerId, targetPickerName, now, req.headers['user-agent']?.slice(0, 80) || 'Web');

    const insLine = db.prepare(
      `INSERT INTO picking_lines (id, picking_order_id, sales_order_line_id, product_id, item_code, search_name, barcode, location_code, requested_qty, picked_qty, line_status, picking_session_id)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 'Not Picked', ?)`
    );
    for (let i = 0; i < lines.length; i++) {
      const l = lines[i];
      const alloc = db
        .prepare(
          `SELECT wl.code FROM allocations a JOIN warehouse_locations wl ON wl.id = a.location_id WHERE a.sales_order_line_id = ? LIMIT 1`
        )
        .get(l.id) as { code: string } | undefined;
      insLine.run(
        `PT-${Date.now()}-${i}-${crypto.randomBytes(2).toString('hex')}`,
        plId,
        l.id,
        l.product_id,
        l.item_code,
        l.search_name,
        l.barcode,
        alloc?.code || l.requested_location || 'FAST-PICK-A01',
        l.allocated_qty,
        sessId
      );
    }

    if (order.status === 'Allocated') {
      validateAndTransitionOrder({
        orderId,
        toStatus: 'Picking Pending',
        user: req.user!,
        reason: `Picking list ${plNum} created for ${warehouseId}`,
      });
    } else {
      db.prepare("UPDATE sales_orders SET warehouse_responsible_id = ?, warehouse_responsible_name = ?, last_action = ?, last_action_at = ? WHERE id = ?")
        .run(req.user!.id, req.user!.name, `Pick List ${plNum} created`, now, orderId);
    }

    logAudit(req.user!, 'Picking', 'CREATE_PICK_LIST', 'PickingOrder', plId, plNum, `Created single-warehouse (${warehouseId}) pick list for ${order.order_number}`, req.ip);
    return { ok: true as const, id: plId, pickingNumber: plNum, sessionNumber: sessNum };
  });

  if (!out.ok) {
    res.status(out.code).json({ error: out.error });
    return;
  }
  res.status(201).json(out);
});

operationsAndWmsRouter.post('/picking/:id/claim', requireAuth, requirePermission('picking.execute'), (req: AuthedRequest, res) => {
  const pk = db.prepare('SELECT * FROM picking_orders WHERE id = ?').get(req.params.id) as Record<string, any> | undefined;
  if (!pk) {
    res.status(404).json({ error: 'Picking list not found' });
    return;
  }
  if (!canAccessWarehouse(req.user!, String(pk.warehouse_id), 'pick')) {
    res.status(403).json({ error: `Access Denied: You cannot claim picking tasks in ${pk.warehouse_id}.` });
    return;
  }
  const now = new Date().toISOString().replace('T', ' ').substring(0, 19);
  withTransaction(() => {
    db.prepare(
      `INSERT INTO picking_assignment_history (id, picking_order_id, sales_order_id, warehouse_id, from_user_id, from_user_name, to_user_id, to_user_name, reassigned_by_id, reassigned_by_name, reason, reassigned_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      `PAH-${Date.now()}-${crypto.randomBytes(2).toString('hex')}`,
      pk.id,
      pk.sales_order_id,
      pk.warehouse_id,
      pk.assigned_picker_id || null,
      pk.assigned_picker_name || pk.picker_name || 'Unassigned',
      req.user!.id,
      req.user!.name,
      req.user!.id,
      req.user!.name,
      'Self-claimed picking session by authenticated operator',
      now
    );

    db.prepare('UPDATE picking_orders SET assigned_picker_id = ?, assigned_picker_name = ?, picker_name = ? WHERE id = ?')
      .run(req.user!.id, req.user!.name, req.user!.name, pk.id);

    if (pk.session_id) {
      db.prepare('UPDATE picking_sessions SET assigned_picker_id = ?, assigned_picker_name = ? WHERE id = ?')
        .run(req.user!.id, req.user!.name, pk.session_id);
    }
    logAudit(req.user!, 'Picking', 'CLAIM_PICK_TASK', 'PickingOrder', String(pk.id), String(pk.picking_number), `Claimed by ${req.user!.name}`, req.ip);
  });
  res.json({ ok: true, assignedPickerName: req.user!.name });
});

operationsAndWmsRouter.post('/picking/:id/reassign', requireAuth, requirePermission('picking.supervise'), (req: AuthedRequest, res) => {
  const { toUserId, reason } = req.body || {};
  if (!toUserId || !String(reason || '').trim()) {
    res.status(400).json({ error: 'Target picker (toUserId) and mandatory reassignment reason are required.' });
    return;
  }
  const pk = db.prepare('SELECT * FROM picking_orders WHERE id = ?').get(req.params.id) as Record<string, any> | undefined;
  if (!pk) {
    res.status(404).json({ error: 'Picking list not found' });
    return;
  }
  if (!canAccessWarehouse(req.user!, String(pk.warehouse_id), 'supervise')) {
    res.status(403).json({ error: `Supervisor access denied for warehouse ${pk.warehouse_id}.` });
    return;
  }

  const target = db
    .prepare(
      `SELECT u.id, u.name FROM users u
       JOIN warehouse_users wu ON wu.user_id = u.id
       WHERE u.id = ? AND u.is_active = 1 AND wu.warehouse_id = ? AND wu.can_pick = 1`
    )
    .get(String(toUserId), String(pk.warehouse_id)) as { id: string; name: string } | undefined;
  if (!target) {
    res.status(422).json({ error: `Target user is not authorized to pick in ${pk.warehouse_id}.` });
    return;
  }

  const now = new Date().toISOString().replace('T', ' ').substring(0, 19);
  withTransaction(() => {
    db.prepare(
      `INSERT INTO picking_assignment_history (id, picking_order_id, sales_order_id, warehouse_id, from_user_id, from_user_name, to_user_id, to_user_name, reassigned_by_id, reassigned_by_name, reason, reassigned_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      `PAH-${Date.now()}-${crypto.randomBytes(2).toString('hex')}`,
      pk.id,
      pk.sales_order_id,
      pk.warehouse_id,
      pk.assigned_picker_id || null,
      pk.assigned_picker_name || pk.picker_name || 'Unassigned',
      target.id,
      target.name,
      req.user!.id,
      req.user!.name,
      String(reason).trim(),
      now
    );

    db.prepare('UPDATE picking_orders SET assigned_picker_id = ?, assigned_picker_name = ?, picker_name = ?, supervisor_name = ? WHERE id = ?')
      .run(target.id, target.name, target.name, req.user!.name, pk.id);
    if (pk.session_id) {
      db.prepare('UPDATE picking_sessions SET assigned_picker_id = ?, assigned_picker_name = ? WHERE id = ?')
        .run(target.id, target.name, pk.session_id);
    }
    logAudit(req.user!, 'Picking', 'REASSIGN_PICKER', 'PickingOrder', String(pk.id), String(pk.picking_number), `Reassigned from ${pk.assigned_picker_name || pk.picker_name} to ${target.name}: ${reason}`, req.ip);
  });

  res.json({ ok: true, assignedPickerName: target.name });
});

operationsAndWmsRouter.post('/picking/:id/start', requireAuth, requirePermission('picking.execute'), (req: AuthedRequest, res) => {
  const { markPrinted } = req.body || {};
  const pk = db.prepare('SELECT * FROM picking_orders WHERE id = ?').get(req.params.id) as Record<string, any> | undefined;
  if (!pk) {
    res.status(404).json({ error: 'Picking list not found' });
    return;
  }
  if (!canAccessWarehouse(req.user!, String(pk.warehouse_id), 'pick')) {
    res.status(403).json({ error: `Access Denied: Cannot start picking inside ${pk.warehouse_id}.` });
    return;
  }

  const now = new Date().toISOString().replace('T', ' ').substring(0, 19);
  withTransaction(() => {
    db.prepare(
      `UPDATE picking_orders
       SET status = CASE WHEN status = 'Actual Picking Completed' THEN status ELSE 'Picking Started' END,
           assigned_picker_id = COALESCE(assigned_picker_id, ?),
           assigned_picker_name = COALESCE(assigned_picker_name, ?),
           picker_name = COALESCE(NULLIF(picker_name, 'Unassigned Picker'), ?),
           started_at = COALESCE(started_at, ?),
           printed_count = printed_count + ?
       WHERE id = ?`
    ).run(req.user!.id, req.user!.name, req.user!.name, now, markPrinted ? 1 : 0, pk.id);

    if (pk.session_id) {
      db.prepare("UPDATE picking_sessions SET status = 'In Progress', started_at = COALESCE(started_at, ?) WHERE id = ? AND status = 'Created'")
        .run(now, pk.session_id);
    }

    const so = db.prepare('SELECT status FROM sales_orders WHERE id = ?').get(pk.sales_order_id) as { status: string };
    if (so.status === 'Allocated' || so.status === 'Picking Pending') {
      validateAndTransitionOrder({
        orderId: String(pk.sales_order_id),
        toStatus: 'Picking In Progress',
        user: req.user!,
        reason: `Picking list ${pk.picking_number} ${markPrinted ? 'printed & ' : ''}started on floor by ${req.user!.name} (NOT yet picked)`,
      });
    }
    logAudit(req.user!, 'Picking', 'START_PICKING', 'PickingOrder', String(pk.id), String(pk.picking_number), 'Picking started (paper printed / dispatched — floor confirmation still required)', req.ip);
  });

  res.json({ ok: true });
});

operationsAndWmsRouter.post('/picking/:id/confirm', requireAuth, requirePermission('picking.execute'), (req: AuthedRequest, res) => {
  const { pickDeltaQuantities, lineQuantities, exceptionReasons, allowPartial, idempotencyKey, deviceSession } = req.body || {};

  // Idempotency guard against double-clicks & network retries
  if (idempotencyKey) {
    const existingTx = db
      .prepare('SELECT picking_order_id, new_picked_qty FROM picking_transactions WHERE idempotency_key = ? LIMIT 1')
      .get(String(idempotencyKey)) as { picking_order_id: string; new_picked_qty: number } | undefined;
    if (existingTx) {
      res.json({ ok: true, idempotentReplay: true, status: 'Idempotent Replay' });
      return;
    }
  }

  const out = withTransaction(() => {
    const pk = db.prepare('SELECT * FROM picking_orders WHERE id = ?').get(req.params.id) as Record<string, any> | undefined;
    if (!pk) return { ok: false as const, code: 404, error: 'Picking list not found' };

    if (!canAccessWarehouse(req.user!, String(pk.warehouse_id), 'pick')) {
      return {
        ok: false as const,
        code: 403,
        error: `Access Denied: You do not have picking execution permission in warehouse ${pk.warehouse_id}.`,
      };
    }

    const lines = db.prepare('SELECT * FROM picking_lines WHERE picking_order_id = ?').all(pk.id) as Array<Record<string, any>>;
    const now = new Date().toISOString().replace('T', ' ').substring(0, 19);

    const hasDeltaInput = pickDeltaQuantities && typeof pickDeltaQuantities === 'object';
    const hasLegacyInput = !hasDeltaInput && lineQuantities && typeof lineQuantities === 'object';

    let confirmedThisTx = 0;
    const txPlan: Array<{
      line: Record<string, any>;
      prevPicked: number;
      pickNow: number;
      newPicked: number;
      remainingAfter: number;
      reason: string;
    }> = [];

    for (const line of lines) {
      const requested = Number(line.requested_qty);
      const prevPicked = Number(line.picked_qty || 0);
      const remainingBefore = requested - prevPicked;

      let pickNow = 0;
      if (hasDeltaInput) {
        if (pickDeltaQuantities[String(line.id)] === undefined) {
          pickNow = 0;
        } else {
          pickNow = parseInt(String(pickDeltaQuantities[String(line.id)]), 10);
        }
      } else if (hasLegacyInput) {
        if (lineQuantities[String(line.id)] === undefined) {
          pickNow = 0;
        } else {
          const desiredTotal = parseInt(String(lineQuantities[String(line.id)]), 10);
          if (Number.isNaN(desiredTotal) || desiredTotal < prevPicked) {
            return {
              ok: false as const,
              code: 422,
              error: `Invalid cumulative picked quantity for ${line.item_code}: already picked ${prevPicked}, cannot reduce without Supervisor Reversal.`,
            };
          }
          pickNow = desiredTotal - prevPicked;
        }
      } else {
        // Quick full remaining pick
        pickNow = Math.max(0, remainingBefore);
      }

      if (Number.isNaN(pickNow) || pickNow < 0) {
        return { ok: false as const, code: 422, error: `Pick quantity for ${line.item_code} cannot be negative.` };
      }

      if (pickNow > 0) {
        if (remainingBefore <= 0) {
          return {
            ok: false as const,
            code: 422,
            error: `Duplicate pick blocked: ${line.item_code} already has 0 remaining pickable quantity (Ordered ${requested}, Picked ${prevPicked}).`,
          };
        }
        if (pickNow > remainingBefore) {
          return {
            ok: false as const,
            code: 422,
            error: `Over-pick blocked for ${line.item_code}: attempted ${pickNow} but only ${remainingBefore} remaining (Ordered ${requested}, Previously Picked ${prevPicked}).`,
          };
        }
      }

      const newPicked = prevPicked + pickNow;
      const remainingAfter = requested - newPicked;
      const reason = String(exceptionReasons?.[String(line.id)] || '').trim();
      if (remainingAfter > 0 && pickNow > 0 && !allowPartial && !hasDeltaInput && !hasLegacyInput) {
        // unreachable unless partial
      }
      if (pickNow > 0 && remainingAfter > 0 && allowPartial && !reason) {
        return {
          ok: false as const,
          code: 422,
          error: `Exception/partial pick note required for short-picked item ${line.item_code}.`,
        };
      }

      confirmedThisTx += pickNow;
      txPlan.push({
        line,
        prevPicked,
        pickNow,
        newPicked,
        remainingAfter,
        reason,
      });
    }

    if (confirmedThisTx <= 0) {
      return {
        ok: false as const,
        code: 422,
        error: 'Duplicate or zero pick rejected: at least 1 unpicked unit (> 0 and <= remaining) must be confirmed.',
      };
    }

    const totalRemainingAfter = txPlan.reduce((s, p) => s + p.remainingAfter, 0);
    if (totalRemainingAfter > 0 && !allowPartial) {
      return {
        ok: false as const,
        code: 422,
        error: 'Partial pick detected. Confirm partial pick mode with reason or pick full remaining quantities.',
      };
    }

    const sessId = pk.session_id || `PKS-${Date.now()}`;
    const devSession = String(deviceSession || req.headers['user-agent']?.slice(0, 60) || 'Workstation');

    for (let i = 0; i < txPlan.length; i++) {
      const p = txPlan[i];
      if (p.pickNow <= 0) continue;

      const lineStatus = p.remainingAfter === 0 ? 'Actual Picking Completed' : 'Partially Picked';
      db.prepare(
        `UPDATE picking_lines
         SET picked_qty = ?, exception_qty = ?, exception_reason = COALESCE(NULLIF(?, ''), exception_reason),
             line_status = ?, picked_by_id = ?, picked_by_name = ?, picked_at = ?, picking_session_id = ?
         WHERE id = ?`
      ).run(p.newPicked, p.remainingAfter, p.reason, lineStatus, req.user!.id, req.user!.name, now, sessId, p.line.id);

      const txNum = nextSequenceCode('picking_transactions', 'tx_number', 'PKTX-2026-', 5);
      db.prepare(
        `INSERT INTO picking_transactions (id, tx_number, idempotency_key, picking_order_id, picking_session_id, picking_line_id, sales_order_id, sales_order_line_id, warehouse_id, product_id, item_code, qty_delta, prev_picked_qty, new_picked_qty, remaining_after_qty, tx_type, reason, user_id, user_name, device_session, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'PICK_CONFIRM', ?, ?, ?, ?, ?)`
      ).run(
        `PKT-${Date.now()}-${i}-${crypto.randomBytes(2).toString('hex')}`,
        txNum,
        i === 0 && idempotencyKey ? String(idempotencyKey) : null,
        pk.id,
        sessId,
        p.line.id,
        pk.sales_order_id,
        p.line.sales_order_line_id,
        pk.warehouse_id,
        p.line.product_id,
        p.line.item_code,
        p.pickNow,
        p.prevPicked,
        p.newPicked,
        p.remainingAfter,
        p.reason || `Confirmed +${p.pickNow} units by ${req.user!.name}`,
        req.user!.id,
        req.user!.name,
        devSession,
        now
      );

      // Aggregate across all picking lines referencing this sales_order_line_id
      const sumSOL = db
        .prepare('SELECT COALESCE(SUM(picked_qty), 0) AS total_picked FROM picking_lines WHERE sales_order_line_id = ?')
        .get(p.line.sales_order_line_id) as { total_picked: number };
      const solRow = db.prepare('SELECT ordered_qty FROM sales_order_lines WHERE id = ?').get(p.line.sales_order_line_id) as { ordered_qty: number };
      const solPicked = Number(sumSOL.total_picked);
      db.prepare('UPDATE sales_order_lines SET picked_qty = ?, line_status = ? WHERE id = ?').run(
        solPicked,
        solPicked >= Number(solRow.ordered_qty) ? 'Picked' : 'Partially Picked',
        p.line.sales_order_line_id
      );

      // Automatic location traceability movement: Source Picking Bin -> Warehouse Picking Zone
      const pickZone = getWarehouseZoneLocation(String(pk.warehouse_id), 'PICKING_ZONE');
      const srcBin = db.prepare('SELECT id, code FROM warehouse_locations WHERE code = ? LIMIT 1').get(p.line.location_code) as
        | { id: string; code: string }
        | undefined;
      recordLocationMovement({
        productId: String(p.line.product_id),
        quantity: p.pickNow,
        sourceWarehouseId: String(pk.warehouse_id),
        sourceLocationId: srcBin?.id || null,
        sourceLocationCode: String(p.line.location_code),
        destWarehouseId: String(pk.warehouse_id),
        destLocationId: pickZone?.id || null,
        destLocationCode: pickZone?.code || `${String(pk.warehouse_id).replace('WH-', '')}-PICK-ZONE-01`,
        movementType: 'PICKING',
        referenceType: 'PICK',
        referenceNumber: String(pk.picking_number),
        employee: { id: req.user!.id, name: req.user!.name },
        supervisor: pk.supervisor_name ? { name: String(pk.supervisor_name) } : null,
        approvalStatus: 'Approved',
        movementStatus: 'Posted',
        comments: p.reason || `Picked ${p.pickNow} units for ${pk.sales_order_number}`,
        timestampIso: now,
      });
    }

    const pkAllDone = totalRemainingAfter === 0;
    const pkStatus = pkAllDone ? 'Actual Picking Completed' : 'Partially Picked';
    db.prepare(
      `UPDATE picking_orders
       SET status = ?, picker_name = ?, assigned_picker_id = COALESCE(assigned_picker_id, ?),
           assigned_picker_name = COALESCE(assigned_picker_name, ?),
           warehouse_responsible_id = ?, warehouse_responsible_name = ?,
           completed_at = CASE WHEN ? THEN ? ELSE completed_at END, version = version + 1
       WHERE id = ?`
    ).run(pkStatus, req.user!.name, req.user!.id, req.user!.name, req.user!.id, req.user!.name, pkAllDone ? 1 : 0, now, pk.id);

    if (pk.session_id) {
      db.prepare('UPDATE picking_sessions SET status = ?, completed_at = CASE WHEN ? THEN ? ELSE completed_at END WHERE id = ?')
        .run(pkAllDone ? 'Completed' : 'In Progress', pkAllDone ? 1 : 0, now, pk.session_id);
    }

    // Ensure order transitions cleanly through Picking In Progress if still in Allocated / Picking Pending
    const so = db.prepare('SELECT status FROM sales_orders WHERE id = ?').get(pk.sales_order_id) as { status: string };
    if (so.status === 'Allocated' || so.status === 'Picking Pending') {
      validateAndTransitionOrder({
        orderId: String(pk.sales_order_id),
        toStatus: 'Picking In Progress',
        user: req.user!,
        reason: `Floor picking started by ${req.user!.name} in ${pk.warehouse_id}`,
      });
    }

    // Consolidate across ALL warehouse lines for the parent Sales Order
    const allSOLines = db.prepare('SELECT ordered_qty, picked_qty FROM sales_order_lines WHERE sales_order_id = ?').all(pk.sales_order_id) as Array<{
      ordered_qty: number;
      picked_qty: number;
    }>;
    const soFullyPicked = allSOLines.every((l) => Number(l.picked_qty) >= Number(l.ordered_qty));
    const targetSOStatus = soFullyPicked ? 'Picked' : 'Partially Picked';

    const tr = validateAndTransitionOrder({
      orderId: String(pk.sales_order_id),
      toStatus: targetSOStatus,
      user: req.user!,
      reason: `Pick confirmed +${confirmedThisTx} units in ${pk.warehouse_id} (${pkStatus}) by ${req.user!.name}`,
    });
    if (!tr.ok) return tr;

    db.prepare('UPDATE sales_orders SET warehouse_responsible_id = ?, warehouse_responsible_name = ? WHERE id = ?')
      .run(req.user!.id, req.user!.name, pk.sales_order_id);

    logAudit(req.user!, 'Picking', 'CONFIRM_ACTUAL_PICK', 'PickingOrder', String(pk.id), String(pk.picking_number), `Confirmed +${confirmedThisTx} units (${pkStatus}) in ${pk.warehouse_id}`, req.ip);
    return { ok: true as const, status: pkStatus, confirmedQty: confirmedThisTx, remainingQty: totalRemainingAfter, attributedUser: req.user!.name };
  });

  if (!out.ok) {
    res.status(out.code).json({ error: out.error });
    return;
  }
  res.json(out);
});

operationsAndWmsRouter.post('/picking/:id/reverse', requireAuth, requirePermission('picking.supervise'), (req: AuthedRequest, res) => {
  const { reason, lineReversalQuantities } = req.body || {};
  if (!String(reason || '').trim()) {
    res.status(400).json({ error: 'A mandatory reversal reason is required for picking audit integrity.' });
    return;
  }

  const out = withTransaction(() => {
    const pk = db.prepare('SELECT * FROM picking_orders WHERE id = ?').get(req.params.id) as Record<string, any> | undefined;
    if (!pk) return { ok: false as const, code: 404, error: 'Picking order not found.' };
    if (!canAccessWarehouse(req.user!, String(pk.warehouse_id), 'supervise')) {
      return { ok: false as const, code: 403, error: `Supervisor access denied for warehouse ${pk.warehouse_id}.` };
    }

    const order = db.prepare('SELECT * FROM sales_orders WHERE id = ?').get(pk.sales_order_id) as Record<string, any>;
    if (!['Picked', 'Partially Picked', 'Picking In Progress'].includes(String(order.status))) {
      return { ok: false as const, code: 422, error: `Cannot reverse picking once order entered "${order.status}".` };
    }

    const lines = db.prepare('SELECT * FROM picking_lines WHERE picking_order_id = ?').all(pk.id) as Array<Record<string, any>>;
    const now = new Date().toISOString().replace('T', ' ').substring(0, 19);
    let reversedTotal = 0;

    for (let i = 0; i < lines.length; i++) {
      const l = lines[i];
      const prevPicked = Number(l.picked_qty || 0);
      if (prevPicked <= 0) continue;

      const sol = db.prepare('SELECT packed_qty, ordered_qty FROM sales_order_lines WHERE id = ?').get(l.sales_order_line_id) as {
        packed_qty: number;
        ordered_qty: number;
      };
      const maxReversible = Math.max(0, prevPicked - Number(sol.packed_qty || 0));

      const revQty =
        lineReversalQuantities && lineReversalQuantities[String(l.id)] !== undefined
          ? parseInt(String(lineReversalQuantities[String(l.id)]), 10)
          : maxReversible;

      if (revQty <= 0) continue;
      if (revQty > maxReversible) {
        return { ok: false as const, code: 422, error: `Cannot reverse ${revQty} units of ${l.item_code}; max reversible is ${maxReversible}.` };
      }

      const newPicked = prevPicked - revQty;
      const remainingAfter = Number(l.requested_qty) - newPicked;
      reversedTotal += revQty;

      db.prepare('UPDATE picking_lines SET picked_qty = ?, exception_qty = ?, line_status = ? WHERE id = ?').run(
        newPicked,
        remainingAfter,
        newPicked === 0 ? 'Picking Reversed' : 'Partially Picked',
        l.id
      );

      const txNum = nextSequenceCode('picking_transactions', 'tx_number', 'PKTX-2026-', 5);
      db.prepare(
        `INSERT INTO picking_transactions (id, tx_number, picking_order_id, picking_session_id, picking_line_id, sales_order_id, sales_order_line_id, warehouse_id, product_id, item_code, qty_delta, prev_picked_qty, new_picked_qty, remaining_after_qty, tx_type, reason, user_id, user_name, device_session, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'PICK_REVERSAL', ?, ?, ?, ?, ?)`
      ).run(
        `PKT-${Date.now()}-${i}-${crypto.randomBytes(2).toString('hex')}`,
        txNum,
        pk.id,
        pk.session_id || null,
        l.id,
        pk.sales_order_id,
        l.sales_order_line_id,
        pk.warehouse_id,
        l.product_id,
        l.item_code,
        -revQty,
        prevPicked,
        newPicked,
        remainingAfter,
        String(reason).trim(),
        req.user!.id,
        req.user!.name,
        req.headers['user-agent']?.slice(0, 60) || 'Supervisor',
        now
      );

      const sumSOL = db
        .prepare('SELECT COALESCE(SUM(picked_qty), 0) AS total_picked FROM picking_lines WHERE sales_order_line_id = ?')
        .get(l.sales_order_line_id) as { total_picked: number };
      const solPicked = Number(sumSOL.total_picked);
      db.prepare('UPDATE sales_order_lines SET picked_qty = ?, line_status = ? WHERE id = ?').run(
        solPicked,
        solPicked === 0 ? 'Allocated' : 'Partially Picked',
        l.sales_order_line_id
      );
    }

    if (reversedTotal === 0) {
      return { ok: false as const, code: 422, error: 'No picked units available to reverse.' };
    }

    const remainingPickedOnPk = (
      db.prepare('SELECT COALESCE(SUM(picked_qty), 0) AS cnt FROM picking_lines WHERE picking_order_id = ?').get(pk.id) as { cnt: number }
    ).cnt;
    const pkNextStatus = remainingPickedOnPk === 0 ? 'Picking Reversed' : 'Partially Picked';
    db.prepare('UPDATE picking_orders SET status = ?, version = version + 1, notes = ? WHERE id = ?')
      .run(pkNextStatus, `Reversed ${reversedTotal} units by ${req.user!.name}: ${reason}`, pk.id);

    if (pk.session_id && remainingPickedOnPk === 0) {
      db.prepare("UPDATE picking_sessions SET status = 'Reversed', reversed_at = ? WHERE id = ?").run(now, pk.session_id);
    }

    const allSOLines = db.prepare('SELECT ordered_qty, picked_qty FROM sales_order_lines WHERE sales_order_id = ?').all(pk.sales_order_id) as Array<{
      ordered_qty: number;
      picked_qty: number;
    }>;
    const anyPickedOnSO = allSOLines.some((l) => Number(l.picked_qty) > 0);
    const nextSOStatus = anyPickedOnSO ? 'Partially Picked' : 'Picking Pending';

    const tr = validateAndTransitionOrder({
      orderId: String(pk.sales_order_id),
      toStatus: nextSOStatus,
      user: req.user!,
      reason: `Picking reversed (-${reversedTotal} units): ${reason}`,
      isReversal: true,
    });
    if (!tr.ok) return tr;

    logAudit(req.user!, 'Picking', 'REVERSE_PICKING', 'PickingOrder', String(pk.id), String(pk.picking_number), `Reversed ${reversedTotal} units: ${reason}`, req.ip);
    return { ok: true as const, reversedTotal, status: pkNextStatus };
  });

  if (!out.ok) {
    res.status(out.code).json({ error: out.error });
    return;
  }
  res.json(out);
});

// --- PACKING & BATCH SCANNING STATION ---
operationsAndWmsRouter.get('/packing', requireAuth, requirePermission('packing.execute'), (req: AuthedRequest, res) => {
  const warehouseId = String(req.query.warehouseId || '');
  const readyOrders = db
    .prepare(
      `SELECT so.id, so.order_number, so.status, so.version, so.delivery_method, so.priority, so.warehouse_id, c.name AS customer_name, c.name_ar AS customer_name_ar
       FROM sales_orders so
       JOIN customers c ON c.id = so.customer_id
       WHERE so.deleted_at IS NULL AND so.status IN ('Picked', 'Partially Picked', 'Packing In Progress', 'Packing Exception', 'Packed', 'Ready to Ship')
       ${warehouseId && warehouseId !== 'ALL' ? 'AND so.warehouse_id = ?' : ''}
       ORDER BY so.order_date DESC`
    )
    .all(...(warehouseId && warehouseId !== 'ALL' ? [warehouseId] : [])) as Array<Record<string, any>>;

  for (const o of readyOrders) {
    o.lines = db
      .prepare('SELECT id, sales_order_id, product_id, item_code, search_name, name_ar, barcode, unit, ordered_qty, picked_qty, packed_qty, line_status FROM sales_order_lines WHERE sales_order_id = ?')
      .all(o.id);
    o.cartons = db.prepare('SELECT * FROM cartons WHERE sales_order_id = ? ORDER BY created_at DESC').all(o.id);
    for (const c of o.cartons as Array<Record<string, any>>) {
      c.items = db.prepare('SELECT * FROM carton_items WHERE carton_id = ?').all(c.id);
    }
    o.packingOrder = db.prepare('SELECT * FROM packing_orders WHERE sales_order_id = ?').get(o.id) || null;
  }

  const recentScans = db.prepare('SELECT * FROM scan_events ORDER BY timestamp DESC LIMIT 50').all();
  res.json({ orders: readyOrders, recentScans });
});

operationsAndWmsRouter.post('/packing/scan', requireAuth, requirePermission('packing.execute'), (req: AuthedRequest, res) => {
  const { orderId, barcode, stationId, idempotencyKey, pendingCounts } = req.body || {};
  const cleanBarcode = String(barcode || '').trim();
  if (!orderId || !cleanBarcode) {
    res.status(400).json({ error: 'orderId and barcode are required.' });
    return;
  }

  // Idempotency guard for network retries
  if (idempotencyKey) {
    const existing = db.prepare('SELECT * FROM scan_events WHERE idempotency_key = ?').get(String(idempotencyKey)) as
      | Record<string, any>
      | undefined;
    if (existing) {
      res.json({
        success: existing.result === 'VALID',
        result: existing.result,
        message: existing.message,
        idempotentReplay: true,
      });
      return;
    }
  }

  const nowIso = new Date().toISOString().replace('T', ' ').substring(0, 19);
  const nowMs = Date.now();
  const sessionId = `SCAN-${new Date().toISOString().slice(0, 10)}`;
  const stId = String(stationId || 'PACK-STN-01');

  const out = withTransaction(() => {
    const order = db.prepare('SELECT * FROM sales_orders WHERE id = ? AND deleted_at IS NULL').get(orderId) as
      | Record<string, any>
      | undefined;
    if (!order) return { ok: false as const, code: 404, error: 'Sales order not found' };
    if (!canAccessWarehouse(req.user!, String(order.warehouse_id), 'pack')) {
      return { ok: false as const, code: 403, error: `Packing access denied for warehouse ${order.warehouse_id}.` };
    }

    // Ensure order has actually been picked (cannot pack unpicked order!)
    if (!['Picked', 'Partially Picked', 'Packing In Progress', 'Packing Exception'].includes(String(order.status))) {
      return {
        ok: false as const,
        code: 422,
        error: `Order ${order.order_number} cannot be scanned at Packing Station in status "${order.status}". Physical picking must be confirmed first.`,
      };
    }

    // 1. Hardware Debounce Duplicate Check (within 800ms on same station & barcode)
    const lastScan = db
      .prepare('SELECT id, timestamp FROM scan_events WHERE station_id = ? AND barcode = ? AND sales_order_id = ? ORDER BY id DESC LIMIT 1')
      .get(stId, cleanBarcode, orderId) as { id: string; timestamp: string } | undefined;

    if (lastScan) {
      const lastTsPart = lastScan.id.split('-')[1];
      if (lastTsPart && nowMs - parseInt(lastTsPart, 10) < 800) {
        const msg = 'DUPLICATE SCAN REJECTED: Barcode scanned twice within 800ms window.';
        db.prepare(
          `INSERT INTO scan_events (id, idempotency_key, timestamp, session_id, station_id, sales_order_id, sales_order_number, barcode, result, message, user_id, user_name)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'DUPLICATE', ?, ?, ?)`
        ).run(`EV-${nowMs}`, idempotencyKey || null, nowIso, sessionId, stId, orderId, order.order_number, cleanBarcode, msg, req.user!.id, req.user!.name);
        return { ok: true as const, success: false, result: 'DUPLICATE', message: msg };
      }
    }

    // 2. Match barcode or internal Item code
    const prod = db
      .prepare(
        `SELECT p.*, pb.barcode AS primary_barcode
         FROM products p LEFT JOIN product_barcodes pb ON pb.product_id = p.id
         WHERE pb.barcode = ? OR LOWER(p.code) = LOWER(?) LIMIT 1`
      )
      .get(cleanBarcode, cleanBarcode) as Record<string, any> | undefined;

    if (!prod) {
      const msg = `UNRECOGNIZED BARCODE: "${cleanBarcode}" does not exist in Item Master.`;
      db.prepare(
        `INSERT INTO scan_events (id, idempotency_key, timestamp, session_id, station_id, sales_order_id, sales_order_number, barcode, result, message, user_id, user_name)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'WRONG_ITEM', ?, ?, ?)`
      ).run(`EV-${nowMs}`, idempotencyKey || null, nowIso, sessionId, stId, orderId, order.order_number, cleanBarcode, msg, req.user!.id, req.user!.name);
      return { ok: true as const, success: false, result: 'WRONG_ITEM', message: msg };
    }

    // 3. Match product to Sales Order Line
    const line = db
      .prepare('SELECT * FROM sales_order_lines WHERE sales_order_id = ? AND product_id = ?')
      .get(orderId, prod.id) as Record<string, any> | undefined;

    if (!line) {
      const msg = `WRONG ITEM: ${prod.code} (${prod.search_name}) is NOT part of order ${order.order_number}.`;
      db.prepare(
        `INSERT INTO scan_events (id, idempotency_key, timestamp, session_id, station_id, sales_order_id, sales_order_number, barcode, matched_product_id, matched_item_name, result, message, user_id, user_name)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'WRONG_ITEM', ?, ?, ?)`
      ).run(`EV-${nowMs}`, idempotencyKey || null, nowIso, sessionId, stId, orderId, order.order_number, cleanBarcode, prod.id, prod.search_name, msg, req.user!.id, req.user!.name);
      return { ok: true as const, success: false, result: 'WRONG_ITEM', message: msg, item: prod };
    }

    // 4. Quantity cap check (cannot exceed picked_qty or ordered_qty)
    const draftCount = pendingCounts && pendingCounts[String(prod.id)] ? parseInt(String(pendingCounts[String(prod.id)]), 10) : 0;
    const totalPacked = Number(line.packed_qty) + draftCount;
    const maxAllowed = Math.min(Number(line.ordered_qty), Number(line.picked_qty));

    if (totalPacked >= maxAllowed) {
      const msg = `EXCESS QUANTITY: Already scanned ${totalPacked} / ${maxAllowed} picked units for ${prod.code}.`;
      db.prepare(
        `INSERT INTO scan_events (id, idempotency_key, timestamp, session_id, station_id, sales_order_id, sales_order_number, barcode, matched_product_id, matched_item_name, result, message, user_id, user_name)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'EXCESS_QUANTITY', ?, ?, ?)`
      ).run(`EV-${nowMs}`, idempotencyKey || null, nowIso, sessionId, stId, orderId, order.order_number, cleanBarcode, prod.id, prod.search_name, msg, req.user!.id, req.user!.name);
      return { ok: true as const, success: false, result: 'EXCESS_QUANTITY', message: msg, item: prod };
    }

    // Valid Scan: ensure PackingOrder exists & SO in Packing In Progress
    if (order.status === 'Picked' || order.status === 'Partially Picked') {
      validateAndTransitionOrder({
        orderId,
        toStatus: 'Packing In Progress',
        user: req.user!,
        reason: `Batch scanning started at ${stId}`,
      });
    }

    const existingPack = db.prepare('SELECT id FROM packing_orders WHERE sales_order_id = ?').get(orderId);
    if (!existingPack) {
      db.prepare(
        `INSERT INTO packing_orders (id, sales_order_id, sales_order_number, status, station_id, packer_id, packer_name, started_at)
         VALUES (?, ?, ?, 'Packing In Progress', ?, ?, ?, ?)`
      ).run(`PCK-${Date.now()}`, orderId, order.order_number, stId, req.user!.id, req.user!.name, nowIso);
    }

    const msg = `VALID: Verified ${prod.code} (${prod.search_name}) [${totalPacked + 1}/${maxAllowed}]`;
    db.prepare(
      `INSERT INTO scan_events (id, idempotency_key, timestamp, session_id, station_id, sales_order_id, sales_order_number, barcode, matched_product_id, matched_item_name, result, message, user_id, user_name)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'VALID', ?, ?, ?)`
    ).run(`EV-${nowMs}`, idempotencyKey || null, nowIso, sessionId, stId, orderId, order.order_number, cleanBarcode, prod.id, prod.search_name, msg, req.user!.id, req.user!.name);

    return { ok: true as const, success: true, result: 'VALID', message: msg, item: redactFinancialsForUser(prod, req.user!) };
  });

  if (!out.ok) {
    res.status(out.code).json({ error: out.error });
    return;
  }
  res.json(out);
});

operationsAndWmsRouter.post('/packing/cartons', requireAuth, requirePermission('packing.execute'), (req: AuthedRequest, res) => {
  const { orderId, items, weightKg, dimensionsCm, stationId, notes } = req.body || {};
  if (!orderId || !Array.isArray(items) || items.length === 0 || !weightKg || Number(weightKg) <= 0) {
    res.status(400).json({ error: 'orderId, items, and valid carton weight > 0 kg are required.' });
    return;
  }

  const out = withTransaction(() => {
    const order = db.prepare('SELECT * FROM sales_orders WHERE id = ? AND deleted_at IS NULL').get(orderId) as
      | Record<string, any>
      | undefined;
    if (!order) return { ok: false as const, code: 404, error: 'Sales order not found' };
    if (!canAccessWarehouse(req.user!, String(order.warehouse_id), 'pack')) {
      return { ok: false as const, code: 403, error: `Packing access denied for warehouse ${order.warehouse_id}.` };
    }

    const now = new Date().toISOString().replace('T', ' ').substring(0, 19);
    let packOrder = db.prepare('SELECT * FROM packing_orders WHERE sales_order_id = ?').get(orderId) as Record<string, any> | undefined;
    if (!packOrder) {
      const pckId = `PCK-${Date.now()}`;
      db.prepare(
        `INSERT INTO packing_orders (id, sales_order_id, sales_order_number, status, station_id, packer_id, packer_name, started_at, notes)
         VALUES (?, ?, ?, 'Packing In Progress', ?, ?, ?, ?, ?)`
      ).run(pckId, orderId, order.order_number, stationId || 'PACK-STN-01', req.user!.id, req.user!.name, now, notes || '');
      packOrder = { id: pckId };

      if (order.status === 'Picked' || order.status === 'Partially Picked') {
        validateAndTransitionOrder({
          orderId,
          toStatus: 'Packing In Progress',
          user: req.user!,
          reason: 'Packing cartonization started',
        });
      }
    }

    // Validate item quantities against picked_qty
    for (const ci of items) {
      const qty = parseInt(String(ci.quantity), 10);
      if (qty <= 0) return { ok: false as const, code: 400, error: 'Carton item quantity must be > 0' };
      const line = db
        .prepare('SELECT * FROM sales_order_lines WHERE sales_order_id = ? AND product_id = ?')
        .get(orderId, ci.productId) as Record<string, any> | undefined;
      if (!line) return { ok: false as const, code: 422, error: `Product ${ci.productId} does not belong to order.` };
      if (Number(line.packed_qty) + qty > Number(line.picked_qty)) {
        return {
          ok: false as const,
          code: 422,
          error: `Cannot pack ${Number(line.packed_qty) + qty} units of ${line.item_code}; only ${line.picked_qty} units were physically picked.`,
        };
      }
    }

    const ctnId = `CTN-${Date.now()}-${crypto.randomBytes(2).toString('hex')}`;
    const ctnNum = nextSequenceCode('cartons', 'carton_number', 'CTN-2026-', 4);

    db.prepare(
      `INSERT INTO cartons (id, carton_number, packing_order_id, sales_order_id, sales_order_number, weight_kg, length_cm, width_cm, height_cm, packed_by, created_at, is_sealed)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1)`
    ).run(
      ctnId,
      ctnNum,
      packOrder.id,
      orderId,
      order.order_number,
      Number(weightKg),
      Number(dimensionsCm?.l || 40),
      Number(dimensionsCm?.w || 30),
      Number(dimensionsCm?.h || 25),
      req.user!.name,
      now
    );

    const insCI = db.prepare(
      `INSERT INTO carton_items (id, carton_id, sales_order_line_id, product_id, item_code, item_name, quantity, unit_weight_kg)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
    );

    for (let i = 0; i < items.length; i++) {
      const ci = items[i];
      const qty = parseInt(String(ci.quantity), 10);
      const line = db
        .prepare('SELECT * FROM sales_order_lines WHERE sales_order_id = ? AND product_id = ?')
        .get(orderId, ci.productId) as Record<string, any>;
      const prod = db.prepare('SELECT weight_kg FROM products WHERE id = ?').get(ci.productId) as { weight_kg: number };

      insCI.run(
        `CI-${Date.now()}-${i}`,
        ctnId,
        line.id,
        ci.productId,
        line.item_code,
        line.search_name,
        qty,
        prod?.weight_kg || 1
      );

      const newPacked = Number(line.packed_qty) + qty;
      db.prepare('UPDATE sales_order_lines SET packed_qty = ?, line_status = ? WHERE id = ?').run(
        newPacked,
        newPacked >= Number(line.ordered_qty) ? 'Packed' : 'Packing',
        line.id
      );
    }

    db.prepare('UPDATE sales_orders SET carton_count = carton_count + 1 WHERE id = ?').run(orderId);
    logAudit(req.user!, 'Packing', 'CREATE_CARTON', 'Carton', ctnId, ctnNum, `Sealed carton (${weightKg} kg) for ${order.order_number}`, req.ip);
    return { ok: true as const, cartonId: ctnId, cartonNumber: ctnNum };
  });

  if (!out.ok) {
    res.status(out.code).json({ error: out.error });
    return;
  }
  res.status(201).json(out);
});

operationsAndWmsRouter.post('/packing/:orderId/complete', requireAuth, requirePermission('packing.execute'), (req: AuthedRequest, res) => {
  const { overrideReason, notes } = req.body || {};

  const out = withTransaction(() => {
    const order = db.prepare('SELECT * FROM sales_orders WHERE id = ? AND deleted_at IS NULL').get(req.params.orderId) as
      | Record<string, any>
      | undefined;
    if (!order) return { ok: false as const, code: 404, error: 'Order not found' };
    if (!canAccessWarehouse(req.user!, String(order.warehouse_id), 'pack')) {
      return { ok: false as const, code: 403, error: `Packing access denied for warehouse ${order.warehouse_id}.` };
    }

    const lines = db.prepare('SELECT * FROM sales_order_lines WHERE sales_order_id = ?').all(order.id) as Array<Record<string, any>>;
    const mismatches = lines.filter((l) => Number(l.packed_qty) !== Number(l.ordered_qty));

    if (mismatches.length > 0) {
      if (!hasPermission(req.user!, 'packing.override') || !String(overrideReason || '').trim()) {
        const detail = mismatches.map((m) => `${m.item_code}: packed ${m.packed_qty} vs ordered ${m.ordered_qty}`).join('; ');
        return {
          ok: false as const,
          code: 422,
          error: `Packing mismatch detected (${detail}). Closing packing is blocked without authorized Supervisor Override + reason.`,
        };
      }
    }

    const now = new Date().toISOString().replace('T', ' ').substring(0, 19);
    const packZone = getWarehouseZoneLocation(String(order.warehouse_id), 'PACKING');
    const packZoneCode = packZone?.code || `${String(order.warehouse_id).replace('WH-', '')}-PACK-ZONE-01`;
    const pickZone = getWarehouseZoneLocation(String(order.warehouse_id), 'PICKING_ZONE');
    const pickZoneCode = pickZone?.code || `${String(order.warehouse_id).replace('WH-', '')}-PICK-ZONE-01`;

    db.prepare(
      `UPDATE packing_orders SET status = 'Completed', supervisor_override = ?, override_reason = ?, packing_location_code = ?, notes = COALESCE(?, notes), completed_at = ?, version = version + 1 WHERE sales_order_id = ?`
    ).run(mismatches.length > 0 ? 1 : 0, overrideReason || null, packZoneCode, notes || null, now, order.id);

    for (const l of lines) {
      const pQty = Number(l.packed_qty || 0);
      if (pQty <= 0) continue;
      recordLocationMovement({
        productId: String(l.product_id),
        quantity: pQty,
        sourceWarehouseId: String(l.warehouse_id || order.warehouse_id),
        sourceLocationId: pickZone?.id || null,
        sourceLocationCode: pickZoneCode,
        destWarehouseId: String(order.warehouse_id),
        destLocationId: packZone?.id || null,
        destLocationCode: packZoneCode,
        movementType: 'PACKING',
        referenceType: 'PACK',
        referenceNumber: String(order.order_number),
        employee: { id: req.user!.id, name: req.user!.name },
        supervisor: { id: req.user!.id, name: req.user!.name },
        approvalStatus: 'Approved',
        movementStatus: 'Posted',
        comments: `Packed & sealed ${pQty} units at ${packZoneCode} for ${order.order_number}`,
        timestampIso: now,
      });
    }

    const tr1 = validateAndTransitionOrder({
      orderId: String(order.id),
      toStatus: 'Packed',
      user: req.user!,
      reason: mismatches.length > 0 ? `Packed with authorized exception override: ${overrideReason}` : 'All cartons verified and sealed',
    });
    if (!tr1.ok) return tr1;

    const tr2 = validateAndTransitionOrder({
      orderId: String(order.id),
      toStatus: 'Ready to Ship',
      user: req.user!,
      reason: 'Staged for carrier/fleet loading',
    });
    if (!tr2.ok) return tr2;

    logAudit(req.user!, 'Packing', 'COMPLETE_PACKING', 'SalesOrder', String(order.id), String(order.order_number), `Completed packing (${mismatches.length > 0 ? 'With Override' : 'Exact Match'})`, req.ip);
    return { ok: true as const };
  });

  if (!out.ok) {
    res.status(out.code).json({ error: out.error });
    return;
  }
  res.json(out);
});

// --- FEFO ALLOCATION ENGINE (SKIP FROZEN / BLOCKED BINS) ---
operationsAndWmsRouter.post('/wms/allocate-fefo', requireAuth, requirePermission('allocation.execute'), (req: AuthedRequest, res) => {
  const { orderId, expectedVersion } = req.body || {};
  if (!orderId) {
    res.status(400).json({ error: 'orderId is required.' });
    return;
  }

  const out = withTransaction(() => {
    const order = db.prepare('SELECT * FROM sales_orders WHERE id = ? AND deleted_at IS NULL').get(orderId) as
      | Record<string, any>
      | undefined;
    if (!order) return { ok: false as const, code: 404, error: 'Order not found' };
    if (expectedVersion !== undefined && Number(order.version) !== Number(expectedVersion)) {
      return { ok: false as const, code: 409, error: 'Concurrency conflict: order modified by another user.' };
    }
    if (!['Approved', 'On Hold', 'Allocated'].includes(String(order.status))) {
      return { ok: false as const, code: 422, error: `Order must be Approved before FEFO Allocation (current: ${order.status}).` };
    }

    const lines = db.prepare('SELECT * FROM sales_order_lines WHERE sales_order_id = ?').all(orderId) as Array<Record<string, any>>;
    const now = new Date().toISOString().replace('T', ' ').substring(0, 19);
    const shortages: string[] = [];
    const plan: Array<{
      line: Record<string, any>;
      locationId: string;
      locationCode: string;
      batchId: string | null;
      batchCode: string | null;
      expiryDate: string | null;
      qty: number;
      unitCost: number;
    }> = [];

    for (const line of lines) {
      let remaining = Number(line.ordered_qty) - Number(line.allocated_qty);
      if (remaining <= 0) continue;

      const prod = db.prepare('SELECT standard_cost FROM products WHERE id = ?').get(line.product_id) as { standard_cost: number };
      const invRows = db
        .prepare(
          `SELECT i.*, wl.code AS loc_code, wl.location_type, ib.batch_code, ib.expiry_date
           FROM inventory i
           JOIN warehouse_locations wl ON wl.id = i.location_id
           LEFT JOIN item_batches ib ON ib.id = i.batch_id
           WHERE i.product_id = ? AND i.warehouse_id = ? AND wl.is_blocked = 0 AND wl.is_frozen = 0
           ORDER BY CASE WHEN ib.expiry_date IS NULL THEN 1 ELSE 0 END ASC,
                    ib.expiry_date ASC,
                    CASE wl.location_type WHEN 'PICKING' THEN 1 WHEN 'STORAGE' THEN 2 ELSE 3 END ASC,
                    (i.physical_qty - i.reserved_qty - i.blocked_qty - i.damaged_qty) DESC`
        )
        .all(line.product_id, line.warehouse_id) as Array<Record<string, any>>;

      for (const inv of invRows) {
        if (remaining <= 0) break;
        const atp = Number(inv.physical_qty) - Number(inv.reserved_qty) - Number(inv.blocked_qty) - Number(inv.damaged_qty);
        if (atp <= 0) continue;
        const take = Math.min(remaining, atp);
        plan.push({
          line,
          locationId: String(inv.location_id),
          locationCode: String(inv.loc_code),
          batchId: inv.batch_id ? String(inv.batch_id) : null,
          batchCode: inv.batch_code ? String(inv.batch_code) : null,
          expiryDate: inv.expiry_date ? String(inv.expiry_date) : null,
          qty: take,
          unitCost: prod?.standard_cost || 0,
        });
        remaining -= take;
      }

      if (remaining > 0) {
        shortages.push(`${line.item_code} in ${line.warehouse_id}: short ${remaining} ATP units`);
      }
    }

    if (shortages.length > 0) {
      return { ok: false as const, code: 422, error: `Insufficient non-frozen ATP stock for FEFO allocation: ${shortages.join('; ')}` };
    }

    const txGroupId = `TXG-${Date.now()}-${crypto.randomBytes(2).toString('hex')}`;
    for (const step of plan) {
      db.prepare('UPDATE inventory SET reserved_qty = reserved_qty + ?, last_updated = ? WHERE product_id = ? AND warehouse_id = ? AND location_id = ?')
        .run(step.qty, now, step.line.product_id, step.line.warehouse_id, step.locationId);

      db.prepare(
        `INSERT INTO inventory_reservations (id, sales_order_id, sales_order_line_id, product_id, warehouse_id, location_id, quantity, status, created_at, created_by)
         VALUES (?, ?, ?, ?, ?, ?, ?, 'Active', ?, ?)`
      ).run(`RES-${Date.now()}-${crypto.randomBytes(2).toString('hex')}`, orderId, step.line.id, step.line.product_id, step.line.warehouse_id, step.locationId, step.qty, now, req.user!.name);

      db.prepare(
        `INSERT INTO allocations (id, sales_order_id, sales_order_line_id, product_id, warehouse_id, location_id, allocated_qty, shortage_qty, status, allocated_by, allocated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, 0, 'Allocated', ?, ?)`
      ).run(`ALC-${Date.now()}-${crypto.randomBytes(2).toString('hex')}`, orderId, step.line.id, step.line.product_id, step.line.warehouse_id, step.locationId, step.qty, req.user!.name, now);

      const txNum = nextSequenceCode('inventory_transactions', 'tx_number', 'TX-2026-', 4);
      db.prepare(
        `INSERT INTO inventory_transactions (id, tx_number, timestamp, product_id, product_code, warehouse_id, source_location_id, destination_location_id, quantity, unit_cost, tx_type, ref_doc_type, ref_doc_number, user_id, user_name, reason, tx_group_id, direction, batch_id)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'ALLOCATION_RESERVE', 'SO', ?, ?, ?, ?, ?, 'ALLOCATE', ?)`
      ).run(
        `TX-${Date.now()}-${crypto.randomBytes(2).toString('hex')}`,
        txNum,
        now,
        step.line.product_id,
        step.line.item_code,
        step.line.warehouse_id,
        step.locationId,
        step.locationId,
        step.qty,
        step.unitCost,
        String(order.order_number),
        req.user!.id,
        req.user!.name,
        `FEFO Batch ${step.batchCode || 'DEFAULT'} reserved at ${step.locationCode}`,
        txGroupId,
        step.batchId
      );

      db.prepare("UPDATE sales_order_lines SET allocated_qty = allocated_qty + ?, line_status = 'Allocated' WHERE id = ?")
        .run(step.qty, step.line.id);
    }

    let newVersion = Number(order.version);
    if (order.status !== 'Allocated') {
      const tr = validateAndTransitionOrder({
        orderId,
        toStatus: 'Allocated',
        user: req.user!,
        expectedVersion,
        reason: 'FEFO batch-level inventory allocated across active bins',
      });
      if (!tr.ok) return tr;
      newVersion = tr.newVersion;
    }

    logAudit(req.user!, 'Operations', 'FEFO_ALLOCATE', 'SalesOrder', orderId, String(order.order_number), `FEFO allocated ${plan.length} batch bins`, req.ip);
    return {
      ok: true as const,
      newVersion,
      allocatedSteps: plan.map((s) => ({
        itemCode: s.line.item_code,
        locationCode: s.locationCode,
        batchCode: s.batchCode,
        expiryDate: s.expiryDate,
        qty: s.qty,
      })),
    };
  });

  if (!out.ok) {
    res.status(out.code).json({ error: out.error });
    return;
  }
  res.json(out);
});

// --- IDEMPOTENT 4-STEP FLOOR EXECUTION (SCAN BIN -> SCAN SKU -> QTY -> POST TO GL) ---
operationsAndWmsRouter.post('/wms/floor-post', requireAuth, requirePermission('picking.execute'), (req: AuthedRequest, res) => {
  const { binCode, skuOrBarcode, qty, txType, warehouseId, orderNumber, reason, idempotencyKey } = req.body || {};
  const parsedQty = parseInt(String(qty || 0), 10);
  if (!String(binCode || '').trim() || !String(skuOrBarcode || '').trim() || parsedQty <= 0) {
    res.status(400).json({ error: 'Valid binCode, skuOrBarcode, and qty > 0 are required.' });
    return;
  }

  if (idempotencyKey) {
    const existing = db
      .prepare('SELECT tx_number, ref_doc_number, quantity, warehouse_id FROM inventory_transactions WHERE idempotency_key = ? LIMIT 1')
      .get(String(idempotencyKey)) as Record<string, any> | undefined;
    if (existing) {
      res.json({ ok: true, idempotentReplay: true, txNumber: existing.tx_number, refDocNumber: existing.ref_doc_number });
      return;
    }
  }

  const out = withTransaction(() => {
    const cleanBin = String(binCode).trim();
    const loc = db
      .prepare('SELECT * FROM warehouse_locations WHERE UPPER(code) = UPPER(?) OR id = ? LIMIT 1')
      .get(cleanBin, cleanBin) as Record<string, any> | undefined;
    if (!loc) return { ok: false as const, code: 404, error: `Bin location "${cleanBin}" not found.` };
    if (Number(loc.is_frozen) === 1 || Number(loc.is_blocked) === 1) {
      return { ok: false as const, code: 422, error: `Bin ${loc.code} is currently FROZEN / BLOCKED (${loc.block_reason || 'Hold'}). Cannot transact.` };
    }
    if (warehouseId && String(warehouseId) !== String(loc.warehouse_id)) {
      return { ok: false as const, code: 422, error: `Bin ${loc.code} belongs to ${loc.warehouse_id}, not ${warehouseId}.` };
    }
    if (!canAccessWarehouse(req.user!, String(loc.warehouse_id), 'pick')) {
      return { ok: false as const, code: 403, error: `Access denied for floor execution in ${loc.warehouse_id}.` };
    }

    const cleanSku = String(skuOrBarcode).trim();
    const prod = db
      .prepare(
        `SELECT p.*, pb.barcode
         FROM products p LEFT JOIN product_barcodes pb ON pb.product_id = p.id
         WHERE LOWER(p.code) = LOWER(?) OR LOWER(p.id) = LOWER(?) OR pb.barcode = ? LIMIT 1`
      )
      .get(cleanSku, cleanSku, cleanSku) as Record<string, any> | undefined;
    if (!prod) return { ok: false as const, code: 404, error: `SKU or barcode "${cleanSku}" not found in Item Master.` };

    const inv = db
      .prepare('SELECT * FROM inventory WHERE product_id = ? AND warehouse_id = ? AND location_id = ?')
      .get(prod.id, loc.warehouse_id, loc.id) as Record<string, any> | undefined;

    const mode = String(txType || 'PICK_ISSUE');
    const now = new Date().toISOString().replace('T', ' ').substring(0, 19);
    const txGroupId = `TXG-${Date.now()}-${crypto.randomBytes(2).toString('hex')}`;
    const refDoc = String(orderNumber || `FLR-${Date.now().toString().slice(-5)}`);
    const txNum = nextSequenceCode('inventory_transactions', 'tx_number', 'TX-2026-', 4);

    let signedQty = parsedQty;
    let direction: 'IN' | 'OUT' = 'IN';

    if (mode === 'PUTAWAY' || mode === 'RECEIPT') {
      if (inv) {
        db.prepare('UPDATE inventory SET physical_qty = physical_qty + ?, last_updated = ? WHERE id = ?').run(parsedQty, now, inv.id);
      } else {
        db.prepare(
          `INSERT INTO inventory (id, product_id, warehouse_id, location_id, physical_qty, reserved_qty, blocked_qty, damaged_qty, last_updated, batch_id)
           VALUES (?, ?, ?, ?, ?, 0, 0, 0, ?, ?)`
        ).run(`BAL-${Date.now()}`, prod.id, loc.warehouse_id, loc.id, parsedQty, now, `BAT-${prod.id}-A`);
      }
      signedQty = parsedQty;
      direction = 'IN';
    } else {
      if (!inv || Number(inv.physical_qty) < parsedQty) {
        return { ok: false as const, code: 422, error: `Insufficient physical stock for ${prod.code} in bin ${loc.code} (On-hand: ${inv?.physical_qty || 0}).` };
      }
      const nextPhys = Number(inv.physical_qty) - parsedQty;
      db.prepare('UPDATE inventory SET physical_qty = ?, last_updated = ? WHERE id = ?').run(nextPhys, now, inv.id);
      signedQty = -parsedQty;
      direction = 'OUT';
    }

    db.prepare(
      `INSERT INTO inventory_transactions (id, tx_number, timestamp, product_id, product_code, warehouse_id, source_location_id, destination_location_id, quantity, unit_cost, tx_type, ref_doc_type, ref_doc_number, user_id, user_name, reason, tx_group_id, idempotency_key, direction, batch_id)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'FLOOR_EXECUTION', ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      `TX-${Date.now()}-${crypto.randomBytes(2).toString('hex')}`,
      txNum,
      now,
      prod.id,
      prod.code,
      loc.warehouse_id,
      loc.id,
      loc.id,
      signedQty,
      prod.standard_cost,
      direction === 'IN' ? 'FLOOR_PUTAWAY' : 'FLOOR_PICK',
      refDoc,
      req.user!.id,
      req.user!.name,
      String(reason || `4-Step Floor ${mode} at ${loc.code}`),
      txGroupId,
      idempotencyKey ? String(idempotencyKey) : null,
      direction,
      inv?.batch_id || `BAT-${prod.id}-A`
    );

    const jeId = `JE-${Date.now()}-${crypto.randomBytes(2).toString('hex')}`;
    const jeNum = nextSequenceCode('journal_entries', 'entry_number', 'JE-2026-', 4);
    const glAmount = Math.round(parsedQty * Number(prod.standard_cost || 0) * 100) / 100;
    const invAcct = String(prod.inventory_account_code || '1300');
    const cogsAcct = String(prod.cogs_account_code || '5010');

    if (glAmount > 0) {
      db.prepare(
        `INSERT INTO journal_entries (id, entry_number, date, ref_type, ref_number, status, description, total_debit, total_credit, posted_by)
         VALUES (?, ?, ?, 'FloorExecution', ?, 'POSTED', ?, ?, ?, ?)`
      ).run(jeId, jeNum, now.slice(0, 10), refDoc, `Floor GL post ${mode} (${parsedQty} x ${prod.code}) @ ${loc.code}`, glAmount, glAmount, req.user!.name);

      const insJEL = db.prepare('INSERT INTO journal_entry_lines (id, journal_entry_id, account_code, account_name, debit, credit, memo) VALUES (?, ?, ?, ?, ?, ?, ?)');
      if (direction === 'IN') {
        insJEL.run(`JEL-${Date.now()}-1`, jeId, invAcct, 'Inventory Asset Ledger', glAmount, 0, txNum);
        insJEL.run(`JEL-${Date.now()}-2`, jeId, '2010', 'Accounts Payable (Trade Creditors)', 0, glAmount, txNum);
        db.prepare(`UPDATE accounts SET balance = balance + ? WHERE code = ?`).run(glAmount, invAcct);
        db.prepare(`UPDATE accounts SET balance = balance + ? WHERE code = '2010'`).run(glAmount);
      } else {
        insJEL.run(`JEL-${Date.now()}-1`, jeId, cogsAcct, 'Cost of Goods Sold (COGS)', glAmount, 0, txNum);
        insJEL.run(`JEL-${Date.now()}-2`, jeId, invAcct, 'Inventory Asset Ledger', 0, glAmount, txNum);
        db.prepare(`UPDATE accounts SET balance = balance + ? WHERE code = ?`).run(glAmount, cogsAcct);
        db.prepare(`UPDATE accounts SET balance = balance - ? WHERE code = ?`).run(glAmount, invAcct);
      }
    }

    logAudit(req.user!, 'Warehouse', 'FLOOR_POST', 'InventoryTransaction', txGroupId, txNum, `Floor ${mode} ${parsedQty} ${prod.code} @ ${loc.code}`, req.ip);
    return {
      ok: true as const,
      txNumber: txNum,
      glEntryNumber: glAmount > 0 ? jeNum : null,
      binCode: loc.code,
      itemCode: prod.code,
      direction,
      qty: parsedQty,
    };
  });

  if (!out.ok) {
    res.status(out.code).json({ error: out.error });
    return;
  }
  res.json(redactFinancialsForUser(out, req.user!));
});

// --- SHORT-PICK EXCEPTION HANDLING (FREEZE BIN + RELEASE ALLOCATION + TRIGGER CYCLE COUNT + REROUTE) ---
operationsAndWmsRouter.post('/picking/:id/short-pick', requireAuth, requirePermission('picking.execute'), (req: AuthedRequest, res) => {
  const { pickingLineId, reason } = req.body || {};
  if (!pickingLineId || !String(reason || '').trim()) {
    res.status(400).json({ error: 'pickingLineId and short-pick reason are required.' });
    return;
  }

  const out = withTransaction(() => {
    const pk = db.prepare('SELECT * FROM picking_orders WHERE id = ?').get(req.params.id) as Record<string, any> | undefined;
    if (!pk) return { ok: false as const, code: 404, error: 'Picking order not found.' };
    if (!canAccessWarehouse(req.user!, String(pk.warehouse_id), 'pick')) {
      return { ok: false as const, code: 403, error: `Access denied for picking in ${pk.warehouse_id}.` };
    }

    const line = db
      .prepare('SELECT * FROM picking_lines WHERE id = ? AND picking_order_id = ?')
      .get(pickingLineId, pk.id) as Record<string, any> | undefined;
    if (!line) return { ok: false as const, code: 404, error: 'Picking line not found.' };

    const remainingQty = Math.max(0, Number(line.requested_qty) - Number(line.picked_qty || 0));
    const frozenLoc = db
      .prepare('SELECT * FROM warehouse_locations WHERE code = ? AND warehouse_id = ? LIMIT 1')
      .get(line.location_code, pk.warehouse_id) as Record<string, any> | undefined;

    const now = new Date().toISOString().replace('T', ' ').substring(0, 19);
    const txGroupId = `TXG-${Date.now()}-${crypto.randomBytes(2).toString('hex')}`;
    let cycleCountTaskNumber: string | null = null;

    if (frozenLoc) {
      db.prepare('UPDATE warehouse_locations SET is_frozen = 1, is_blocked = 1, block_reason = ? WHERE id = ?')
        .run(`SHORT-PICK FREEZE (${pk.picking_number}): ${String(reason).trim()}`, frozenLoc.id);

      const activeRes = db
        .prepare("SELECT * FROM inventory_reservations WHERE sales_order_line_id = ? AND location_id = ? AND status = 'Active'")
        .all(line.sales_order_line_id, frozenLoc.id) as Array<Record<string, any>>;
      for (const r of activeRes) {
        db.prepare('UPDATE inventory SET reserved_qty = MAX(0, reserved_qty - ?), last_updated = ? WHERE product_id = ? AND warehouse_id = ? AND location_id = ?')
          .run(r.quantity, now, r.product_id, r.warehouse_id, r.location_id);
        db.prepare("UPDATE inventory_reservations SET status = 'Released' WHERE id = ?").run(r.id);
      }

      const frozenInv = db
        .prepare('SELECT physical_qty, batch_id FROM inventory WHERE product_id = ? AND warehouse_id = ? AND location_id = ?')
        .get(line.product_id, pk.warehouse_id, frozenLoc.id) as { physical_qty: number; batch_id?: string | null } | undefined;
      const prod = db.prepare('SELECT standard_cost FROM products WHERE id = ?').get(line.product_id) as { standard_cost: number };

      const txNum = nextSequenceCode('inventory_transactions', 'tx_number', 'TX-2026-', 4);
      db.prepare(
        `INSERT INTO inventory_transactions (id, tx_number, timestamp, product_id, product_code, warehouse_id, source_location_id, destination_location_id, quantity, unit_cost, tx_type, ref_doc_type, ref_doc_number, user_id, user_name, reason, tx_group_id, direction, batch_id)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'SHORT_PICK_FREEZE', 'PICK', ?, ?, ?, ?, ?, 'FREEZE', ?)`
      ).run(
        `TX-${Date.now()}-${crypto.randomBytes(2).toString('hex')}`,
        txNum,
        now,
        line.product_id,
        line.item_code,
        pk.warehouse_id,
        frozenLoc.id,
        frozenLoc.id,
        remainingQty,
        prod?.standard_cost || 0,
        String(pk.picking_number),
        req.user!.id,
        req.user!.name,
        `Bin ${frozenLoc.code} frozen due to short-pick: ${String(reason).trim()}`,
        txGroupId,
        frozenInv?.batch_id || null
      );

      cycleCountTaskNumber = nextSequenceCode('cycle_count_tasks', 'task_number', 'CC-2026-', 4);
      db.prepare(
        `INSERT INTO cycle_count_tasks (id, task_number, warehouse_id, location_id, product_id, batch_id, book_qty, counted_qty, variance_qty, status, trigger_reason, assigned_to, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, NULL, NULL, 'OPEN', ?, ?, ?)`
      ).run(
        `CC-${Date.now()}-${crypto.randomBytes(2).toString('hex')}`,
        cycleCountTaskNumber,
        pk.warehouse_id,
        frozenLoc.id,
        line.product_id,
        frozenInv?.batch_id || null,
        Number(frozenInv?.physical_qty || 0),
        `SHORT_PICK_FREEZE (${pk.picking_number}): ${String(reason).trim()}`,
        req.user!.name,
        now
      );
    }

    // Reroute remaining qty to alternate valid FEFO bin in same warehouse
    const altBin = db
      .prepare(
        `SELECT i.*, wl.code AS loc_code, ib.batch_code, ib.expiry_date,
                (i.physical_qty - i.reserved_qty - i.blocked_qty - i.damaged_qty) AS atp
         FROM inventory i
         JOIN warehouse_locations wl ON wl.id = i.location_id
         LEFT JOIN item_batches ib ON ib.id = i.batch_id
         WHERE i.product_id = ? AND i.warehouse_id = ?
           AND wl.is_frozen = 0 AND wl.is_blocked = 0
           ${frozenLoc ? 'AND wl.id != ?' : ''}
           AND (i.physical_qty - i.reserved_qty - i.blocked_qty - i.damaged_qty) >= ?
         ORDER BY CASE WHEN ib.expiry_date IS NULL THEN 1 ELSE 0 END ASC, ib.expiry_date ASC, atp DESC
         LIMIT 1`
      )
      .get(...(frozenLoc ? [line.product_id, pk.warehouse_id, frozenLoc.id, Math.max(1, remainingQty)] : [line.product_id, pk.warehouse_id, Math.max(1, remainingQty)])) as
      | Record<string, any>
      | undefined;

    let reroutedToBin: string | null = null;
    let reroutedBatchCode: string | null = null;
    if (altBin && remainingQty > 0) {
      reroutedToBin = String(altBin.loc_code);
      reroutedBatchCode = altBin.batch_code ? String(altBin.batch_code) : null;
      db.prepare('UPDATE inventory SET reserved_qty = reserved_qty + ?, last_updated = ? WHERE id = ?')
        .run(remainingQty, now, altBin.id);
      db.prepare(
        `INSERT INTO inventory_reservations (id, sales_order_id, sales_order_line_id, product_id, warehouse_id, location_id, quantity, status, created_at, created_by)
         VALUES (?, ?, ?, ?, ?, ?, ?, 'Active', ?, ?)`
      ).run(`RES-${Date.now()}-${crypto.randomBytes(2).toString('hex')}`, pk.sales_order_id, line.sales_order_line_id, line.product_id, pk.warehouse_id, altBin.location_id, remainingQty, now, req.user!.name);
      db.prepare('UPDATE picking_lines SET location_code = ?, exception_reason = ? WHERE id = ?')
        .run(reroutedToBin, `Rerouted from frozen bin ${line.location_code} -> ${reroutedToBin}`, line.id);
    } else {
      db.prepare('UPDATE picking_lines SET exception_qty = ?, exception_reason = ? WHERE id = ?')
        .run(remainingQty, `Short-pick freeze on ${line.location_code}; no alternate bin with full ATP`, line.id);
    }

    logAudit(
      req.user!,
      'Picking',
      'SHORT_PICK_FREEZE',
      'PickingOrder',
      String(pk.id),
      String(pk.picking_number),
      `Frozen ${line.location_code}, triggered ${cycleCountTaskNumber || 'audit'}, rerouted=${reroutedToBin || 'NONE'}`,
      req.ip
    );
    return {
      ok: true as const,
      frozenLocationCode: frozenLoc?.code || line.location_code,
      cycleCountTaskNumber,
      reroutedToBin,
      reroutedBatchCode,
      remainingQty,
    };
  });

  if (!out.ok) {
    res.status(out.code).json({ error: out.error });
    return;
  }
  res.json(out);
});

// --- BLIND CYCLE COUNT ENGINE ---
operationsAndWmsRouter.get('/wms/cycle-counts', requireAuth, requirePermission('warehouse.read'), (req: AuthedRequest, res) => {
  const warehouseId = String(req.query.warehouseId || '');
  const clauses: string[] = ['1=1'];
  const args: SQLInputValue[] = [];
  if (warehouseId && warehouseId !== 'ALL') {
    if (!canAccessWarehouse(req.user!, warehouseId, 'view')) {
      res.status(403).json({ error: `Access denied for warehouse ${warehouseId}.` });
      return;
    }
    clauses.push('cc.warehouse_id = ?');
    args.push(warehouseId);
  }

  const rows = db
    .prepare(
      `SELECT cc.*, wl.code AS location_code, wl.location_type, wl.is_frozen,
              p.code AS item_code, p.search_name, p.name_ar, ib.batch_code, ib.expiry_date
       FROM cycle_count_tasks cc
       JOIN warehouse_locations wl ON wl.id = cc.location_id
       JOIN products p ON p.id = cc.product_id
       LEFT JOIN item_batches ib ON ib.id = cc.batch_id
       WHERE ${clauses.join(' AND ')}
       ORDER BY CASE WHEN cc.status = 'OPEN' THEN 0 ELSE 1 END, cc.created_at DESC`
    )
    .all(...args) as Array<Record<string, any>>;

  // Blind Cycle Count enforcement: hide book_qty and variance_qty until counted!
  const tasks = rows.map((r) => ({
    ...r,
    book_qty: r.status === 'OPEN' ? null : r.book_qty,
    variance_qty: r.status === 'OPEN' ? null : r.variance_qty,
    is_blind_masked: r.status === 'OPEN',
  }));
  res.json({ tasks });
});

operationsAndWmsRouter.post('/wms/cycle-counts', requireAuth, requirePermission('warehouse.write'), (req: AuthedRequest, res) => {
  const { warehouseId, locationId, productId, triggerReason, assignedTo } = req.body || {};
  if (!warehouseId || !locationId || !productId) {
    res.status(400).json({ error: 'warehouseId, locationId, and productId are required.' });
    return;
  }
  if (!canAccessWarehouse(req.user!, String(warehouseId), 'stock')) {
    res.status(403).json({ error: `Permission denied inside warehouse ${warehouseId}.` });
    return;
  }

  const inv = db
    .prepare('SELECT physical_qty, batch_id FROM inventory WHERE warehouse_id = ? AND location_id = ? AND product_id = ?')
    .get(warehouseId, locationId, productId) as { physical_qty: number; batch_id?: string | null } | undefined;
  const id = `CC-${Date.now()}-${crypto.randomBytes(2).toString('hex')}`;
  const taskNumber = nextSequenceCode('cycle_count_tasks', 'task_number', 'CC-2026-', 4);
  const now = new Date().toISOString().replace('T', ' ').substring(0, 19);

  db.prepare(
    `INSERT INTO cycle_count_tasks (id, task_number, warehouse_id, location_id, product_id, batch_id, book_qty, counted_qty, variance_qty, status, trigger_reason, assigned_to, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, NULL, NULL, 'OPEN', ?, ?, ?)`
  ).run(
    id,
    taskNumber,
    warehouseId,
    locationId,
    productId,
    inv?.batch_id || null,
    Number(inv?.physical_qty || 0),
    String(triggerReason || 'Supervisor Blind Audit'),
    String(assignedTo || req.user!.name),
    now
  );

  logAudit(req.user!, 'WMS', 'CREATE_CYCLE_COUNT', 'CycleCountTask', id, taskNumber, `Triggered blind cycle count at ${locationId}`, req.ip);
  res.status(201).json({ id, taskNumber, status: 'OPEN' });
});

operationsAndWmsRouter.post('/wms/cycle-counts/:id/submit', requireAuth, requirePermission('warehouse.write'), (req: AuthedRequest, res) => {
  const countedRaw = req.body?.countedQty;
  const countedQty = parseInt(String(countedRaw ?? ''), 10);
  if (Number.isNaN(countedQty) || countedQty < 0) {
    res.status(400).json({ error: 'Valid non-negative countedQty is required.' });
    return;
  }

  const out = withTransaction(() => {
    const task = db.prepare('SELECT * FROM cycle_count_tasks WHERE id = ?').get(req.params.id) as Record<string, any> | undefined;
    if (!task) return { ok: false as const, code: 404, error: 'Cycle count task not found.' };
    if (task.status !== 'OPEN') return { ok: false as const, code: 422, error: `Cycle count ${task.task_number} is already ${task.status}.` };
    if (!canAccessWarehouse(req.user!, String(task.warehouse_id), 'stock')) {
      return { ok: false as const, code: 403, error: `Permission denied inside ${task.warehouse_id}.` };
    }

    const now = new Date().toISOString().replace('T', ' ').substring(0, 19);
    const inv = db
      .prepare('SELECT * FROM inventory WHERE warehouse_id = ? AND location_id = ? AND product_id = ?')
      .get(task.warehouse_id, task.location_id, task.product_id) as Record<string, any> | undefined;
    const bookQty = inv ? Number(inv.physical_qty) : Number(task.book_qty || 0);
    const variance = countedQty - bookQty;

    db.prepare(
      `UPDATE cycle_count_tasks SET book_qty = ?, counted_qty = ?, variance_qty = ?, status = 'COMPLETED', counted_by = ?, counted_at = ? WHERE id = ?`
    ).run(bookQty, countedQty, variance, req.user!.name, now, task.id);

    const prod = db.prepare('SELECT code, standard_cost, inventory_account_code FROM products WHERE id = ?').get(task.product_id) as {
      code: string;
      standard_cost: number;
      inventory_account_code?: string;
    };

    let glEntryNumber: string | null = null;
    if (variance !== 0) {
      if (inv) {
        db.prepare('UPDATE inventory SET physical_qty = ?, last_updated = ? WHERE id = ?').run(countedQty, now, inv.id);
      } else if (countedQty > 0) {
        db.prepare(
          `INSERT INTO inventory (id, product_id, warehouse_id, location_id, physical_qty, reserved_qty, blocked_qty, damaged_qty, last_updated, batch_id)
           VALUES (?, ?, ?, ?, ?, 0, 0, 0, ?, ?)`
        ).run(`BAL-${Date.now()}`, task.product_id, task.warehouse_id, task.location_id, countedQty, now, task.batch_id || null);
      }

      const txNum = nextSequenceCode('inventory_transactions', 'tx_number', 'TX-2026-', 4);
      db.prepare(
        `INSERT INTO inventory_transactions (id, tx_number, timestamp, product_id, product_code, warehouse_id, source_location_id, destination_location_id, quantity, unit_cost, tx_type, ref_doc_type, ref_doc_number, user_id, user_name, reason, tx_group_id, direction, batch_id)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'CYCLE_ADJ', 'CYCLE_COUNT', ?, ?, ?, ?, ?, ?, ?)`
      ).run(
        `TX-${Date.now()}-${crypto.randomBytes(2).toString('hex')}`,
        txNum,
        now,
        task.product_id,
        prod?.code || String(task.product_id),
        task.warehouse_id,
        task.location_id,
        task.location_id,
        variance,
        prod?.standard_cost || 0,
        String(task.task_number),
        req.user!.id,
        req.user!.name,
        `Blind Cycle Count variance (${bookQty} -> ${countedQty})`,
        `TXG-${Date.now()}`,
        variance > 0 ? 'IN' : 'OUT',
        task.batch_id || null
      );

      const amt = Math.round(Math.abs(variance) * Number(prod?.standard_cost || 0) * 100) / 100;
      if (amt > 0) {
        const jeId = `JE-${Date.now()}-${crypto.randomBytes(2).toString('hex')}`;
        glEntryNumber = nextSequenceCode('journal_entries', 'entry_number', 'JE-2026-', 4);
        const invAcct = prod?.inventory_account_code || '1300';
        db.prepare(
          `INSERT INTO journal_entries (id, entry_number, date, ref_type, ref_number, status, description, total_debit, total_credit, posted_by)
           VALUES (?, ?, ?, 'CycleCount', ?, 'POSTED', ?, ?, ?, ?)`
        ).run(jeId, glEntryNumber, now.slice(0, 10), task.task_number, `Cycle count variance for ${task.task_number} (${variance} units)`, amt, amt, req.user!.name);

        const insJEL = db.prepare('INSERT INTO journal_entry_lines (id, journal_entry_id, account_code, account_name, debit, credit, memo) VALUES (?, ?, ?, ?, ?, ?, ?)');
        if (variance > 0) {
          insJEL.run(`JEL-${Date.now()}-1`, jeId, invAcct, 'Inventory Asset Ledger', amt, 0, String(task.task_number));
          insJEL.run(`JEL-${Date.now()}-2`, jeId, '5020', 'Inventory Shrinkage & Cycle Variance', 0, amt, String(task.task_number));
          db.prepare(`UPDATE accounts SET balance = balance + ? WHERE code = ?`).run(amt, invAcct);
          db.prepare(`UPDATE accounts SET balance = balance - ? WHERE code = '5020'`).run(amt);
        } else {
          insJEL.run(`JEL-${Date.now()}-1`, jeId, '5020', 'Inventory Shrinkage & Cycle Variance', amt, 0, String(task.task_number));
          insJEL.run(`JEL-${Date.now()}-2`, jeId, invAcct, 'Inventory Asset Ledger', 0, amt, String(task.task_number));
          db.prepare(`UPDATE accounts SET balance = balance + ? WHERE code = '5020'`).run(amt);
          db.prepare(`UPDATE accounts SET balance = balance - ? WHERE code = ?`).run(amt, invAcct);
        }
      }
    }

    logAudit(req.user!, 'WMS', 'SUBMIT_CYCLE_COUNT', 'CycleCountTask', String(task.id), String(task.task_number), `Counted=${countedQty}, Book=${bookQty}, Var=${variance}`, req.ip);
    return {
      ok: true as const,
      taskNumber: task.task_number,
      bookQty,
      countedQty,
      varianceQty: variance,
      glEntryNumber,
    };
  });

  if (!out.ok) {
    res.status(out.code).json({ error: out.error });
    return;
  }
  res.json(redactFinancialsForUser(out, req.user!));
});
