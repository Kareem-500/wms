/**
 * APT ERP + WMS — Shipping, Proof of Delivery (POD), Returns (RMA), Purchasing (GRN),
 * Finance & Accounting, Print Center (10 Docs), 16 Reports & Notifications Routes
 */

import crypto from 'node:crypto';
import { Router } from 'express';
import { db, nextSequenceCode, withTransaction } from '../db';
import { AuthedRequest, logAudit, requireAuth, requirePermission } from '../auth';
import { canViewFinancialAmounts, canViewFinanceReports, hasPermission, redactFinancialsForUser } from '../rbac';
import { validateAndTransitionOrder } from '../stateMachine';

export const logisticsFinanceRouter = Router();

// --- SHIPPING & DISPATCH ---
logisticsFinanceRouter.get('/shipping', requireAuth, (req: AuthedRequest, res) => {
  const readyOrders = db
    .prepare(
      `SELECT so.id, so.order_number, so.status, so.version, so.delivery_method, so.warehouse_id, so.priority,
              so.carrier_name, so.tracking_number, so.carton_count, so.order_date,
              c.name AS customer_name, c.name_ar AS customer_name_ar, c.city AS customer_city, c.address AS customer_address,
              w.name AS warehouse_name
       FROM sales_orders so
       JOIN customers c ON c.id = so.customer_id
       JOIN warehouses w ON w.id = so.warehouse_id
       WHERE so.deleted_at IS NULL AND so.status IN ('Packed', 'Ready to Ship', 'Shipped', 'Partially Delivered', 'Delivered')
       ORDER BY so.updated_at DESC`
    )
    .all() as Array<Record<string, any>>;

  for (const o of readyOrders) {
    o.cartons = db.prepare('SELECT id, carton_number, weight_kg, length_cm, width_cm, height_cm, packed_by FROM cartons WHERE sales_order_id = ?').all(o.id);
    o.shippingOrder = db.prepare('SELECT * FROM shipping_orders WHERE sales_order_id = ?').get(o.id) || null;
  }

  const shippingOrders = db
    .prepare(
      `SELECT sh.*, so.status AS order_status, c.name AS customer_name, c.name_ar AS customer_name_ar
       FROM shipping_orders sh
       JOIN sales_orders so ON so.id = sh.sales_order_id
       JOIN customers c ON c.id = so.customer_id
       ORDER BY sh.id DESC`
    )
    .all() as Array<Record<string, any>>;

  for (const sh of shippingOrders) {
    sh.events = db.prepare('SELECT * FROM shipment_events WHERE shipping_order_id = ? ORDER BY recorded_at DESC').all(sh.id);
  }

  res.json(redactFinancialsForUser({ readyOrders, shippingOrders }, req.user!));
});

logisticsFinanceRouter.post('/shipping/dispatch', requireAuth, requirePermission('shipping.execute'), (req: AuthedRequest, res) => {
  const { orderId, deliveryType, shippingCompany, driverName, driverPhone, vehiclePlate, trackingNumber, supervisorApprovedBy, notes } = req.body || {};
  if (!orderId) {
    res.status(400).json({ error: 'orderId is required.' });
    return;
  }

  const out = withTransaction(() => {
    const order = db.prepare('SELECT * FROM sales_orders WHERE id = ? AND deleted_at IS NULL').get(orderId) as
      | Record<string, any>
      | undefined;
    if (!order) return { ok: false as const, code: 404, error: 'Sales order not found' };
    if (!['Packed', 'Ready to Ship'].includes(String(order.status))) {
      return { ok: false as const, code: 422, error: `Order must be Packed or Ready to Ship before dispatch (current: ${order.status}).` };
    }

    const cartons = db.prepare('SELECT * FROM cartons WHERE sales_order_id = ?').all(orderId) as Array<Record<string, any>>;
    const totalCartons = cartons.length || Number(order.carton_count || 1);
    const totalWeight = cartons.reduce((s, c) => s + Number(c.weight_kg || 0), 0) || 10;
    const now = new Date().toISOString().replace('T', ' ').substring(0, 19);

    const shId = `SHP-${Date.now()}-${crypto.randomBytes(2).toString('hex')}`;
    const shpNum = nextSequenceCode('shipping_orders', 'shipment_number', 'SHP-2026-', 4);
    const bolNum = nextSequenceCode('shipping_orders', 'bol_number', 'BOL-2026-', 4);
    const dType = String(deliveryType || order.delivery_method || 'Customer Warehouse Delivery');
    const carrier = String(shippingCompany || (dType === 'Shipping Company' ? 'Aramex Express Egypt' : 'APT Internal Fleet'));
    const trk = String(trackingNumber || `TRK-${Date.now().toString().slice(-6)}`);

    db.prepare(
      `INSERT INTO shipping_orders (id, shipment_number, bol_number, sales_order_id, sales_order_number, delivery_type, shipping_company, driver_name, driver_phone, vehicle_plate, tracking_number, total_cartons, total_weight_kg, dispatch_date, status, supervisor_approved_by, notes)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'Dispatched', ?, ?)`
    ).run(
      shId,
      shpNum,
      bolNum,
      orderId,
      order.order_number,
      dType,
      carrier,
      driverName || 'APT Fleet Driver',
      driverPhone || '',
      vehiclePlate || 'CAI-4821',
      trk,
      totalCartons,
      Math.round(totalWeight * 100) / 100,
      now,
      supervisorApprovedBy || req.user!.name,
      notes || ''
    );

    db.prepare(
      `INSERT INTO shipment_events (id, shipping_order_id, event_type, notes, recorded_by, recorded_at)
       VALUES (?, ?, 'DISPATCHED', ?, ?, ?)`
    ).run(`SE-${Date.now()}`, shId, `Dispatched via ${carrier} (${dType}) | BOL ${bolNum}`, req.user!.name, now);

    // Deduct physical inventory & release reservations atomically
    const lines = db.prepare('SELECT * FROM sales_order_lines WHERE sales_order_id = ?').all(orderId) as Array<Record<string, any>>;
    const reservations = db
      .prepare("SELECT * FROM inventory_reservations WHERE sales_order_id = ? AND status = 'Active'")
      .all(orderId) as Array<Record<string, any>>;

    for (const line of lines) {
      const shipQty = Number(line.packed_qty) > 0 ? Number(line.packed_qty) : Number(line.picked_qty) > 0 ? Number(line.picked_qty) : Number(line.ordered_qty);
      db.prepare("UPDATE sales_order_lines SET shipped_qty = ?, line_status = 'Shipped' WHERE id = ?").run(shipQty, line.id);

      const lineRes = reservations.filter((r) => r.sales_order_line_id === line.id);
      const prod = db.prepare('SELECT standard_cost FROM products WHERE id = ?').get(line.product_id) as { standard_cost: number };

      if (lineRes.length > 0) {
        let remainingShip = shipQty;
        for (const r of lineRes) {
          const take = Math.min(remainingShip, Number(r.quantity));
          remainingShip -= take;
          db.prepare(
            `UPDATE inventory SET physical_qty = MAX(0, physical_qty - ?), reserved_qty = MAX(0, reserved_qty - ?), last_updated = ?
             WHERE product_id = ? AND warehouse_id = ? AND location_id = ?`
          ).run(take, Number(r.quantity), now, r.product_id, r.warehouse_id, r.location_id);

          db.prepare("UPDATE inventory_reservations SET status = 'Consumed' WHERE id = ?").run(r.id);

          if (take > 0) {
            const txNum = nextSequenceCode('inventory_transactions', 'tx_number', 'TX-2026-', 4);
            db.prepare(
              `INSERT INTO inventory_transactions (id, tx_number, timestamp, product_id, product_code, warehouse_id, source_location_id, quantity, unit_cost, tx_type, ref_doc_type, ref_doc_number, user_id, user_name, reason)
               VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'SHIPMENT_DISPATCH', 'BOL', ?, ?, ?, ?)`
            ).run(
              `TX-${Date.now()}-${crypto.randomBytes(2).toString('hex')}`,
              txNum,
              now,
              line.product_id,
              line.item_code,
              r.warehouse_id,
              r.location_id,
              -take,
              prod?.standard_cost || 0,
              bolNum,
              req.user!.id,
              req.user!.name,
              `Dispatched ${take} units under ${shpNum}`
            );
          }
        }
      }
    }

    db.prepare('UPDATE sales_orders SET carrier_name = ?, tracking_number = ?, delivery_method = ? WHERE id = ?').run(
      carrier,
      trk,
      dType,
      orderId
    );

    const tr = validateAndTransitionOrder({
      orderId,
      toStatus: 'Shipped',
      user: req.user!,
      reason: `Dispatched under ${shpNum} / ${bolNum} (${carrier})`,
    });
    if (!tr.ok) return tr;

    logAudit(req.user!, 'Shipping', 'DISPATCH_SHIPMENT', 'ShippingOrder', shId, shpNum, `Dispatched ${order.order_number} via ${carrier}`, req.ip);
    return { ok: true as const, shipmentId: shId, shipmentNumber: shpNum, bolNumber: bolNum, trackingNumber: trk };
  });

  if (!out.ok) {
    res.status(out.code).json({ error: out.error });
    return;
  }
  res.status(201).json(out);
});

// --- PROOF OF DELIVERY (POD) ---
logisticsFinanceRouter.get('/delivery', requireAuth, (req: AuthedRequest, res) => {
  const orders = db
    .prepare(
      `SELECT so.id, so.order_number, so.status, so.version, so.delivery_method, so.carrier_name, so.tracking_number, so.order_date,
              c.name AS customer_name, c.name_ar AS customer_name_ar, c.city AS customer_city, c.address AS customer_address,
              c.weekly_holiday AS customer_weekly_holiday,
              sh.id AS shipping_order_id, sh.shipment_number, sh.bol_number, sh.dispatch_date, sh.driver_name, sh.total_cartons, sh.total_weight_kg
       FROM sales_orders so
       JOIN customers c ON c.id = so.customer_id
       LEFT JOIN shipping_orders sh ON sh.sales_order_id = so.id
       WHERE so.deleted_at IS NULL AND so.status IN ('Shipped', 'Partially Delivered', 'Delivered', 'Returned')
       ORDER BY so.updated_at DESC`
    )
    .all() as Array<Record<string, any>>;

  for (const o of orders) {
    o.lines = db
      .prepare('SELECT id, item_code, search_name, name_ar, ordered_qty, shipped_qty, delivered_qty FROM sales_order_lines WHERE sales_order_id = ?')
      .all(o.id);
    o.pod = db.prepare('SELECT * FROM delivery_confirmations WHERE sales_order_id = ? ORDER BY confirmed_at DESC LIMIT 1').get(o.id) || null;
    const podPrintRow = db
      .prepare("SELECT COUNT(*) AS cnt FROM print_jobs WHERE (order_number = ? OR reference_number = ?) AND document_type IN ('pod', 'delivery_note')")
      .get(o.order_number, o.order_number) as { cnt: number };
    o.pod_print_count = Number(podPrintRow?.cnt || 0);
    o.pod_ready_for_print = Boolean(o.pod && ['Delivered', 'Partially Delivered'].includes(String(o.status)));
  }

  res.json(redactFinancialsForUser({ orders }, req.user!));
});

logisticsFinanceRouter.post('/delivery/confirm', requireAuth, requirePermission('delivery.confirm'), (req: AuthedRequest, res) => {
  const { orderId, outcome, receivedBy, deliveryRep, supervisorName, deliveredQty, missingQty, damagedQty, notes } = req.body || {};
  const idempotencyKey = String(req.body?.idempotencyKey || req.headers['x-idempotency-key'] || '').trim() || null;

  if (!orderId || !['Full Delivery', 'Partial Delivery', 'Returned'].includes(outcome) || !String(receivedBy || '').trim()) {
    res.status(400).json({ error: 'orderId, valid outcome, and receivedBy recipient name are required.' });
    return;
  }

  const out = withTransaction(() => {
    if (idempotencyKey) {
      const existingByKey = db
        .prepare('SELECT id, outcome FROM delivery_confirmations WHERE idempotency_key = ?')
        .get(idempotencyKey) as { id: string; outcome: string } | undefined;
      if (existingByKey) {
        return { ok: true as const, podId: existingByKey.id, outcome: existingByKey.outcome, invoiceNumber: null, idempotentReplay: true };
      }
    }

    const order = db.prepare('SELECT * FROM sales_orders WHERE id = ? AND deleted_at IS NULL').get(orderId) as
      | Record<string, any>
      | undefined;
    if (!order) return { ok: false as const, code: 404, error: 'Order not found' };

    if (['Delivered', 'Closed'].includes(String(order.status))) {
      return {
        ok: false as const,
        code: 422,
        error: `Delivery has already been confirmed for ${order.order_number}. Duplicate delivery confirmation is blocked.`,
      };
    }

    if (!['Shipped', 'Partially Delivered'].includes(String(order.status))) {
      return { ok: false as const, code: 422, error: `Order must be Shipped to confirm delivery (current: ${order.status}).` };
    }

    const existingFullPod = db
      .prepare("SELECT id FROM delivery_confirmations WHERE sales_order_id = ? AND outcome = 'Full Delivery' LIMIT 1")
      .get(orderId) as { id: string } | undefined;
    if (existingFullPod) {
      return {
        ok: false as const,
        code: 422,
        error: `Full Proof of Delivery (${existingFullPod.id}) already exists for ${order.order_number}.`,
      };
    }

    const sh = db.prepare('SELECT * FROM shipping_orders WHERE sales_order_id = ?').get(orderId) as Record<string, any> | undefined;
    if (!sh) return { ok: false as const, code: 422, error: 'No shipment record found for this order.' };

    const lines = db.prepare('SELECT * FROM sales_order_lines WHERE sales_order_id = ?').all(orderId) as Array<Record<string, any>>;
    const totalShipped = lines.reduce((s, l) => s + Number(l.shipped_qty || l.ordered_qty), 0);
    const delivNum = deliveredQty !== undefined ? Number(deliveredQty) : outcome === 'Returned' ? 0 : totalShipped;
    const missNum = Number(missingQty || 0);
    const dmgNum = Number(damagedQty || 0);
    const now = new Date().toISOString().replace('T', ' ').substring(0, 19);

    const podId = `POD-${Date.now()}-${crypto.randomBytes(2).toString('hex')}`;
    db.prepare(
      `INSERT INTO delivery_confirmations (id, shipping_order_id, sales_order_id, sales_order_number, delivery_date, received_by, delivery_rep, supervisor_name, delivered_qty, missing_qty, damaged_qty, outcome, notes, confirmed_at, idempotency_key)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      podId,
      sh.id,
      orderId,
      order.order_number,
      now,
      String(receivedBy).trim(),
      deliveryRep || sh.driver_name || req.user!.name,
      supervisorName || req.user!.name,
      delivNum,
      missNum,
      dmgNum,
      outcome,
      notes || '',
      now,
      idempotencyKey
    );

    db.prepare(
      `INSERT INTO shipment_events (id, shipping_order_id, event_type, notes, recorded_by, recorded_at)
       VALUES (?, ?, ?, ?, ?, ?)`
    ).run(
      `SE-${Date.now()}`,
      sh.id,
      outcome === 'Returned' ? 'RETURNED' : 'DELIVERED',
      `POD ${outcome} signed by ${receivedBy}`,
      req.user!.name,
      now
    );

    db.prepare('UPDATE shipping_orders SET status = ? WHERE id = ?').run(outcome === 'Returned' ? 'Returned' : 'Delivered', sh.id);

    for (const l of lines) {
      const lineDeliv = outcome === 'Full Delivery' ? Number(l.shipped_qty || l.ordered_qty) : outcome === 'Returned' ? 0 : Math.max(0, Number(l.shipped_qty || l.ordered_qty) - missNum - dmgNum);
      db.prepare("UPDATE sales_order_lines SET delivered_qty = ?, line_status = ? WHERE id = ?").run(
        lineDeliv,
        outcome === 'Returned' ? 'Returned' : 'Delivered',
        l.id
      );
    }

    const targetStatus = outcome === 'Full Delivery' ? 'Delivered' : outcome === 'Partial Delivery' ? 'Partially Delivered' : 'Returned';
    const tr = validateAndTransitionOrder({
      orderId,
      toStatus: targetStatus,
      user: req.user!,
      reason: `POD ${outcome}: Received by ${receivedBy}`,
    });
    if (!tr.ok) return tr;

    // Auto-issue Sales Invoice & Double-Entry GL posting upon Delivery
    let invoiceNumber: string | null = null;
    if (outcome === 'Full Delivery' || outcome === 'Partial Delivery') {
      const existingInv = db.prepare("SELECT invoice_number FROM invoices WHERE sales_order_id = ? AND invoice_type = 'Sales Invoice'").get(orderId) as
        | { invoice_number: string }
        | undefined;
      if (!existingInv) {
        invoiceNumber = nextSequenceCode('invoices', 'invoice_number', 'INV-2026-', 4);
        const invId = `INV-${Date.now()}-${crypto.randomBytes(2).toString('hex')}`;
        const due = new Date(Date.now() + 30 * 86400000).toISOString().slice(0, 10);
        const subtotal = Number(order.subtotal || 0);
        const tax = Number(order.tax_amount || 0);
        const total = Number(order.total_amount || 0);

        db.prepare(
          `INSERT INTO invoices (id, invoice_number, invoice_type, sales_order_id, sales_order_number, customer_id, issue_date, due_date, subtotal, tax_amount, total_amount, paid_amount, payment_status, status, created_by)
           VALUES (?, ?, 'Sales Invoice', ?, ?, ?, ?, ?, ?, ?, ?, 0, 'Unpaid', 'Issued', ?)`
        ).run(invId, invoiceNumber, orderId, order.order_number, order.customer_id, now.slice(0, 10), due, subtotal, tax, total, req.user!.name);

        db.prepare('UPDATE customers SET current_balance = current_balance + ? WHERE id = ?').run(total, order.customer_id);

        // COGS calculation
        let cogs = 0;
        for (const l of lines) {
          const p = db.prepare('SELECT standard_cost FROM products WHERE id = ?').get(l.product_id) as { standard_cost: number };
          cogs += Number(p?.standard_cost || 0) * Number(l.shipped_qty || l.ordered_qty);
        }

        const jeId = `JE-${Date.now()}-${crypto.randomBytes(2).toString('hex')}`;
        const jeNum = nextSequenceCode('journal_entries', 'entry_number', 'JE-2026-', 4);
        const totalJournal = total + cogs;

        db.prepare(
          `INSERT INTO journal_entries (id, entry_number, date, ref_type, ref_number, status, description, total_debit, total_credit, posted_by)
           VALUES (?, ?, ?, 'SalesInvoice', ?, 'POSTED', ?, ?, ?, ?)`
        ).run(jeId, jeNum, now.slice(0, 10), invoiceNumber, `Revenue & COGS recognition for ${order.order_number}`, totalJournal, totalJournal, req.user!.name);

        const insJEL = db.prepare('INSERT INTO journal_entry_lines (id, journal_entry_id, account_code, account_name, debit, credit, memo) VALUES (?, ?, ?, ?, ?, ?, ?)');
        insJEL.run(`JEL-${Date.now()}-1`, jeId, '1200', 'Accounts Receivable (Trade Debtors)', total, 0, invoiceNumber);
        insJEL.run(`JEL-${Date.now()}-2`, jeId, '4010', 'Commercial Sales Revenue', 0, subtotal, invoiceNumber);
        insJEL.run(`JEL-${Date.now()}-3`, jeId, '2020', 'VAT Output Tax Payable (14%)', 0, tax, invoiceNumber);
        insJEL.run(`JEL-${Date.now()}-4`, jeId, '5010', 'Cost of Goods Sold (COGS)', cogs, 0, order.order_number);
        insJEL.run(`JEL-${Date.now()}-5`, jeId, '1300', 'Inventory Asset Ledger', 0, cogs, order.order_number);

        db.prepare("UPDATE accounts SET balance = balance + ? WHERE code = '1200'").run(total);
        db.prepare("UPDATE accounts SET balance = balance + ? WHERE code = '4010'").run(subtotal);
        db.prepare("UPDATE accounts SET balance = balance + ? WHERE code = '2020'").run(tax);
        db.prepare("UPDATE accounts SET balance = balance + ? WHERE code = '5010'").run(cogs);
        db.prepare("UPDATE accounts SET balance = balance - ? WHERE code = '1300'").run(cogs);
      }
    }

    logAudit(req.user!, 'Delivery', 'CONFIRM_POD', 'DeliveryConfirmation', podId, String(order.order_number), `${outcome} confirmed (received by ${receivedBy})`, req.ip);
    return { ok: true as const, podId, outcome, invoiceNumber };
  });

  if (!out.ok) {
    res.status(out.code).json({ error: out.error });
    return;
  }
  res.status(201).json(out);
});

// --- RETURNS (RMA) & QUARANTINE ---
logisticsFinanceRouter.get('/returns', requireAuth, (req: AuthedRequest, res) => {
  const returns = db
    .prepare(
      `SELECT r.*, c.name AS customer_name, c.name_ar AS customer_name_ar, w.name AS warehouse_name
       FROM returns r
       JOIN customers c ON c.id = r.customer_id
       JOIN warehouses w ON w.id = r.warehouse_id
       ORDER BY r.created_at DESC`
    )
    .all() as Array<Record<string, any>>;

  for (const r of returns) {
    r.lines = db.prepare('SELECT * FROM return_lines WHERE return_id = ?').all(r.id);
  }
  res.json(redactFinancialsForUser({ returns }, req.user!));
});

logisticsFinanceRouter.post('/returns', requireAuth, requirePermission('returns.execute'), (req: AuthedRequest, res) => {
  const { salesOrderId, reasonCategory, notes, lines } = req.body || {};
  if (!salesOrderId || !reasonCategory || !Array.isArray(lines) || lines.length === 0) {
    res.status(400).json({ error: 'salesOrderId, reasonCategory, and return lines are required.' });
    return;
  }

  const out = withTransaction(() => {
    const order = db.prepare('SELECT * FROM sales_orders WHERE id = ? AND deleted_at IS NULL').get(salesOrderId) as
      | Record<string, any>
      | undefined;
    if (!order) return { ok: false as const, code: 404, error: 'Sales order not found' };

    const rmaId = `RMA-${Date.now()}-${crypto.randomBytes(2).toString('hex')}`;
    const rmaNum = nextSequenceCode('returns', 'rma_number', 'RMA-2026-', 4);
    const now = new Date().toISOString().replace('T', ' ').substring(0, 19);

    let creditAmount = 0;
    const quarantineLoc = db.prepare("SELECT id, warehouse_id FROM warehouse_locations WHERE id = 'LOC-C05' OR zone LIKE '%Quarantine%' LIMIT 1").get() as
      | { id: string; warehouse_id: string }
      | undefined;
    const whId = quarantineLoc?.warehouse_id || String(order.warehouse_id);
    const locId = quarantineLoc?.id || 'LOC-C05';

    db.prepare(
      `INSERT INTO returns (id, rma_number, sales_order_id, sales_order_number, customer_id, warehouse_id, reason_category, status, created_by, created_at, notes)
       VALUES (?, ?, ?, ?, ?, ?, ?, 'Received in Quarantine', ?, ?, ?)`
    ).run(rmaId, rmaNum, salesOrderId, order.order_number, order.customer_id, whId, reasonCategory, req.user!.name, now, notes || '');

    const insLine = db.prepare('INSERT INTO return_lines (id, return_id, product_id, item_code, item_name, returned_qty, unit_price) VALUES (?, ?, ?, ?, ?, ?, ?)');

    for (let i = 0; i < lines.length; i++) {
      const l = lines[i];
      const qty = parseInt(String(l.quantity), 10);
      if (qty <= 0) continue;
      const prod = db.prepare('SELECT id, code, search_name, selling_price, standard_cost FROM products WHERE id = ?').get(l.productId) as
        | { id: string; code: string; search_name: string; selling_price: number; standard_cost: number }
        | undefined;
      if (!prod) continue;
      creditAmount += prod.selling_price * qty;
      insLine.run(`RMAL-${Date.now()}-${i}`, rmaId, prod.id, prod.code, prod.search_name, qty, prod.selling_price);

      // Hold stock in Quarantine location (blocked_qty += qty so it CANNOT be allocated to new sales!)
      const inv = db.prepare('SELECT id FROM inventory WHERE product_id = ? AND warehouse_id = ? AND location_id = ?').get(prod.id, whId, locId) as
        | { id: string }
        | undefined;
      if (inv) {
        db.prepare('UPDATE inventory SET physical_qty = physical_qty + ?, blocked_qty = blocked_qty + ?, last_updated = ? WHERE id = ?').run(qty, qty, now, inv.id);
      } else {
        db.prepare(
          `INSERT INTO inventory (id, product_id, warehouse_id, location_id, physical_qty, reserved_qty, blocked_qty, damaged_qty, last_updated)
           VALUES (?, ?, ?, ?, ?, 0, ?, 0, ?)`
        ).run(`BAL-${Date.now()}-${i}`, prod.id, whId, locId, qty, qty, now);
      }

      const txNum = nextSequenceCode('inventory_transactions', 'tx_number', 'TX-2026-', 4);
      db.prepare(
        `INSERT INTO inventory_transactions (id, tx_number, timestamp, product_id, product_code, warehouse_id, destination_location_id, quantity, unit_cost, tx_type, ref_doc_type, ref_doc_number, user_id, user_name, reason)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'RMA_QUARANTINE', 'RMA', ?, ?, ?, ?)`
      ).run(`TX-${Date.now()}-${crypto.randomBytes(2).toString('hex')}-${i}`, txNum, now, prod.id, prod.code, whId, locId, qty, prod.standard_cost, rmaNum, req.user!.id, req.user!.name, `Quarantined under ${rmaNum}`);
    }

    db.prepare('UPDATE returns SET credit_amount = ? WHERE id = ?').run(creditAmount, rmaId);
    logAudit(req.user!, 'Returns', 'CREATE_RMA', 'Return', rmaId, rmaNum, `RMA placed in Quarantine for ${order.order_number}`, req.ip);
    return { ok: true as const, id: rmaId, rmaNumber: rmaNum };
  });

  if (!out.ok) {
    res.status(out.code).json({ error: out.error });
    return;
  }
  res.status(201).json(out);
});

logisticsFinanceRouter.post('/returns/:id/inspect', requireAuth, requirePermission('returns.execute'), (req: AuthedRequest, res) => {
  const { condition, disposition, notes } = req.body || {};
  if (!condition || !['Restock', 'Scrap', 'Supplier Return'].includes(disposition)) {
    res.status(400).json({ error: 'condition and valid disposition (Restock, Scrap, Supplier Return) are required.' });
    return;
  }

  const out = withTransaction(() => {
    const rma = db.prepare('SELECT * FROM returns WHERE id = ?').get(req.params.id) as Record<string, any> | undefined;
    if (!rma) return { ok: false as const, code: 404, error: 'RMA not found' };
    if (rma.status === 'Closed') return { ok: false as const, code: 422, error: 'RMA already inspected and closed.' };

    const lines = db.prepare('SELECT * FROM return_lines WHERE return_id = ?').all(rma.id) as Array<Record<string, any>>;
    const now = new Date().toISOString().replace('T', ' ').substring(0, 19);
    const activeLoc = db.prepare("SELECT id FROM warehouse_locations WHERE warehouse_id = ? AND is_blocked = 0 LIMIT 1").get(rma.warehouse_id) as
      | { id: string }
      | undefined;

    for (const l of lines) {
      const qInv = db.prepare('SELECT * FROM inventory WHERE product_id = ? AND warehouse_id = ? AND blocked_qty >= ? LIMIT 1').get(l.product_id, rma.warehouse_id, l.returned_qty) as
        | Record<string, any>
        | undefined;
      if (qInv) {
        if (disposition === 'Restock' && activeLoc) {
          db.prepare('UPDATE inventory SET physical_qty = MAX(0, physical_qty - ?), blocked_qty = MAX(0, blocked_qty - ?), last_updated = ? WHERE id = ?')
            .run(l.returned_qty, l.returned_qty, now, qInv.id);
          const destInv = db.prepare('SELECT id FROM inventory WHERE product_id = ? AND warehouse_id = ? AND location_id = ?').get(l.product_id, rma.warehouse_id, activeLoc.id) as
            | { id: string }
            | undefined;
          if (destInv) {
            db.prepare('UPDATE inventory SET physical_qty = physical_qty + ?, last_updated = ? WHERE id = ?').run(l.returned_qty, now, destInv.id);
          } else {
            db.prepare('INSERT INTO inventory (id, product_id, warehouse_id, location_id, physical_qty, reserved_qty, blocked_qty, damaged_qty, last_updated) VALUES (?, ?, ?, ?, ?, 0, 0, 0, ?)')
              .run(`BAL-${Date.now()}`, l.product_id, rma.warehouse_id, activeLoc.id, l.returned_qty, now);
          }
        } else if (disposition === 'Scrap') {
          db.prepare('UPDATE inventory SET blocked_qty = MAX(0, blocked_qty - ?), damaged_qty = damaged_qty + ?, last_updated = ? WHERE id = ?')
            .run(l.returned_qty, l.returned_qty, now, qInv.id);
        } else {
          db.prepare('UPDATE inventory SET physical_qty = MAX(0, physical_qty - ?), blocked_qty = MAX(0, blocked_qty - ?), last_updated = ? WHERE id = ?')
            .run(l.returned_qty, l.returned_qty, now, qInv.id);
        }
      }
    }

    db.prepare(
      `UPDATE returns SET status = 'Closed', inspected_by = ?, inspected_at = ?, condition = ?, disposition = ?, notes = COALESCE(?, notes) WHERE id = ?`
    ).run(req.user!.name, now, condition, disposition, notes || null, rma.id);

    logAudit(req.user!, 'Returns', 'INSPECT_RMA', 'Return', String(rma.id), String(rma.rma_number), `Inspection ${condition} -> ${disposition}`, req.ip);
    return { ok: true as const };
  });

  if (!out.ok) {
    res.status(out.code).json({ error: out.error });
    return;
  }
  res.json(out);
});

// --- PURCHASING & GRN ---
logisticsFinanceRouter.get('/purchasing', requireAuth, (req: AuthedRequest, res) => {
  const purchaseOrders = db
    .prepare(
      `SELECT po.*, s.name AS supplier_name, s.name_ar AS supplier_name_ar, w.name AS warehouse_name
       FROM purchase_orders po
       JOIN suppliers s ON s.id = po.supplier_id
       JOIN warehouses w ON w.id = po.warehouse_id
       ORDER BY po.order_date DESC`
    )
    .all() as Array<Record<string, any>>;

  for (const po of purchaseOrders) {
    po.lines = db.prepare('SELECT * FROM purchase_order_lines WHERE purchase_order_id = ?').all(po.id);
  }
  const suppliers = db.prepare('SELECT * FROM suppliers WHERE deleted_at IS NULL ORDER BY code').all();
  res.json(redactFinancialsForUser({ purchaseOrders, suppliers }, req.user!));
});

logisticsFinanceRouter.post('/purchasing', requireAuth, requirePermission('purchasing.execute'), (req: AuthedRequest, res) => {
  const { supplierId, warehouseId, expectedDate, lines } = req.body || {};
  if (!supplierId || !warehouseId || !Array.isArray(lines) || lines.length === 0) {
    res.status(400).json({ error: 'supplierId, warehouseId, and lines are required.' });
    return;
  }

  const poId = `PO-${Date.now()}-${crypto.randomBytes(2).toString('hex')}`;
  const poNum = nextSequenceCode('purchase_orders', 'po_number', 'PO-2026-', 4);
  const now = new Date().toISOString().slice(0, 10);

  withTransaction(() => {
    let total = 0;
    const prepared: Array<{ product: Record<string, any>; qty: number; lineTotal: number }> = [];
    for (const l of lines) {
      const prod = db.prepare('SELECT * FROM products WHERE id = ?').get(l.productId) as Record<string, any> | undefined;
      if (!prod) throw new Error('Product not found');
      const qty = parseInt(String(l.quantity), 10);
      const lineTotal = qty * Number(prod.standard_cost || 0);
      total += lineTotal;
      prepared.push({ product: prod, qty, lineTotal });
    }

    db.prepare(
      `INSERT INTO purchase_orders (id, po_number, supplier_id, order_date, expected_date, warehouse_id, status, total_amount, approved_by)
       VALUES (?, ?, ?, ?, ?, ?, 'Approved', ?, ?)`
    ).run(poId, poNum, supplierId, now, expectedDate || now, warehouseId, total, req.user!.name);

    const insLine = db.prepare('INSERT INTO purchase_order_lines (id, purchase_order_id, product_id, item_code, item_name, ordered_qty, received_qty, unit_cost, line_total) VALUES (?, ?, ?, ?, ?, ?, 0, ?, ?)');
    prepared.forEach((p, idx) => {
      insLine.run(`POL-${Date.now()}-${idx}`, poId, p.product.id, p.product.code, p.product.search_name, p.qty, p.product.standard_cost, p.lineTotal);
    });
    logAudit(req.user!, 'Purchasing', 'CREATE_PO', 'PurchaseOrder', poId, poNum, `Created PO for ${warehouseId}`, req.ip);
  });

  res.status(201).json({ id: poId, poNumber: poNum });
});

logisticsFinanceRouter.post('/purchasing/:id/receive', requireAuth, requirePermission('purchasing.execute'), (req: AuthedRequest, res) => {
  const out = withTransaction(() => {
    const po = db.prepare('SELECT * FROM purchase_orders WHERE id = ?').get(req.params.id) as Record<string, any> | undefined;
    if (!po) return { ok: false as const, code: 404, error: 'PO not found' };
    if (po.status === 'Received') return { ok: false as const, code: 422, error: 'PO already received.' };

    const lines = db.prepare('SELECT * FROM purchase_order_lines WHERE purchase_order_id = ?').all(po.id) as Array<Record<string, any>>;
    const destLoc = db
      .prepare('SELECT id FROM warehouse_locations WHERE warehouse_id = ? AND is_blocked = 0 AND is_frozen = 0 ORDER BY CASE location_type WHEN \'RECEIVING\' THEN 0 ELSE 1 END LIMIT 1')
      .get(po.warehouse_id) as { id: string } | undefined;
    if (!destLoc) return { ok: false as const, code: 422, error: 'No active bin location found in destination warehouse.' };

    const now = new Date().toISOString().replace('T', ' ').substring(0, 19);
    const txGroupId = `TXG-${Date.now()}-${crypto.randomBytes(2).toString('hex')}`;
    const grnRef = `GRN-${String(po.po_number).replace('PO-', '')}`;
    let totalReceivedAmt = 0;

    for (const l of lines) {
      const qtyToReceive = Number(l.ordered_qty) - Number(l.received_qty);
      if (qtyToReceive <= 0) continue;
      totalReceivedAmt += qtyToReceive * Number(l.unit_cost || 0);

      const inv = db.prepare('SELECT id FROM inventory WHERE product_id = ? AND warehouse_id = ? AND location_id = ?').get(l.product_id, po.warehouse_id, destLoc.id) as
        | { id: string }
        | undefined;
      if (inv) {
        db.prepare('UPDATE inventory SET physical_qty = physical_qty + ?, last_updated = ? WHERE id = ?').run(qtyToReceive, now, inv.id);
      } else {
        db.prepare('INSERT INTO inventory (id, product_id, warehouse_id, location_id, physical_qty, reserved_qty, blocked_qty, damaged_qty, last_updated, batch_id) VALUES (?, ?, ?, ?, ?, 0, 0, 0, ?, ?)')
          .run(`BAL-${Date.now()}-${crypto.randomBytes(2).toString('hex')}`, l.product_id, po.warehouse_id, destLoc.id, qtyToReceive, now, `BAT-${l.product_id}-A`);
      }
      db.prepare('UPDATE purchase_order_lines SET received_qty = ordered_qty WHERE id = ?').run(l.id);

      const txNum = nextSequenceCode('inventory_transactions', 'tx_number', 'TX-2026-', 4);
      db.prepare(
        `INSERT INTO inventory_transactions (id, tx_number, timestamp, product_id, product_code, warehouse_id, destination_location_id, quantity, unit_cost, tx_type, ref_doc_type, ref_doc_number, user_id, user_name, reason, tx_group_id, direction, batch_id)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'GOODS_RECEIPT', 'GRN', ?, ?, ?, ?, ?, 'IN', ?)`
      ).run(`TX-${Date.now()}-${crypto.randomBytes(2).toString('hex')}`, txNum, now, l.product_id, l.item_code, po.warehouse_id, destLoc.id, qtyToReceive, l.unit_cost, grnRef, req.user!.id, req.user!.name, `GRN putaway for ${po.po_number}`, txGroupId, `BAT-${l.product_id}-A`);
    }

    db.prepare("UPDATE purchase_orders SET status = 'Received', received_by = ?, received_at = ? WHERE id = ?").run(req.user!.name, now, po.id);

    // Post Double-Entry GL (DR 1300 Inventory Asset / CR 2010 AP Clearing)
    const roundedAmt = Math.round(totalReceivedAmt * 100) / 100;
    if (roundedAmt > 0) {
      const jeId = `JE-${Date.now()}-${crypto.randomBytes(2).toString('hex')}`;
      const jeNum = nextSequenceCode('journal_entries', 'entry_number', 'JE-2026-', 4);
      db.prepare(
        `INSERT INTO journal_entries (id, entry_number, date, ref_type, ref_number, status, description, total_debit, total_credit, posted_by)
         VALUES (?, ?, ?, 'GoodsReceipt', ?, 'POSTED', ?, ?, ?, ?)`
      ).run(jeId, jeNum, now.slice(0, 10), grnRef, `GRN Inventory recognition for ${po.po_number}`, roundedAmt, roundedAmt, req.user!.name);

      const insJEL = db.prepare('INSERT INTO journal_entry_lines (id, journal_entry_id, account_code, account_name, debit, credit, memo) VALUES (?, ?, ?, ?, ?, ?, ?)');
      insJEL.run(`JEL-${Date.now()}-1`, jeId, '1300', 'Inventory Asset Ledger', roundedAmt, 0, grnRef);
      insJEL.run(`JEL-${Date.now()}-2`, jeId, '2010', 'Accounts Payable (Trade Creditors)', 0, roundedAmt, grnRef);
      db.prepare("UPDATE accounts SET balance = balance + ? WHERE code = '1300'").run(roundedAmt);
      db.prepare("UPDATE accounts SET balance = balance + ? WHERE code = '2010'").run(roundedAmt);
    }

    // Reconcile any existing vendor_invoices linked to this PO
    const existingVIs = db.prepare('SELECT * FROM vendor_invoices WHERE purchase_order_id = ?').all(po.id) as Array<Record<string, any>>;
    for (const vi of existingVIs) {
      const newGrnAmt = Number(po.total_amount || roundedAmt);
      const variance = Math.round((Number(vi.invoice_amount) - newGrnAmt) * 100) / 100;
      const absVar = Math.abs(variance);
      const matchStatus = absVar <= 0.01 ? 'MATCHED' : absVar <= Math.max(50, newGrnAmt * 0.02) ? 'WITHIN_TOLERANCE' : 'VARIANCE_HOLD';
      db.prepare('UPDATE vendor_invoices SET grn_ref = ?, grn_amount = ?, variance_amount = ?, match_status = ? WHERE id = ?')
        .run(grnRef, newGrnAmt, variance, matchStatus, vi.id);
    }

    logAudit(req.user!, 'Purchasing', 'RECEIVE_GRN', 'PurchaseOrder', String(po.id), String(po.po_number), `Goods received into ${po.warehouse_id} (${grnRef})`, req.ip);
    return { ok: true as const, grnRef };
  });

  if (!out.ok) {
    res.status(out.code).json({ error: out.error });
    return;
  }
  res.json(out);
});

// --- 3-WAY MATCH (PO / GRN / VENDOR INVOICE) ---
logisticsFinanceRouter.get('/purchasing/three-way-match', requireAuth, (req: AuthedRequest, res) => {
  const matches = db
    .prepare(
      `SELECT vi.*, s.name AS supplier_name, s.name_ar AS supplier_name_ar, po.status AS po_status, po.warehouse_id
       FROM vendor_invoices vi
       JOIN suppliers s ON s.id = vi.supplier_id
       JOIN purchase_orders po ON po.id = vi.purchase_order_id
       ORDER BY vi.created_at DESC`
    )
    .all();
  res.json(redactFinancialsForUser({ matches }, req.user!));
});

logisticsFinanceRouter.post('/purchasing/three-way-match', requireAuth, (req: AuthedRequest, res) => {
  if (!hasPermission(req.user!, 'purchasing.execute') && !hasPermission(req.user!, 'finance.write')) {
    res.status(403).json({ error: 'Permission denied: purchasing.execute or finance.write required.' });
    return;
  }

  const { purchaseOrderId, invoiceNumber, invoiceAmount, approveWithinTolerance } = req.body || {};
  const invAmt = Number(invoiceAmount);
  if (!purchaseOrderId || Number.isNaN(invAmt) || invAmt <= 0) {
    res.status(400).json({ error: 'purchaseOrderId and positive invoiceAmount are required.' });
    return;
  }

  const out = withTransaction(() => {
    const po = db.prepare('SELECT * FROM purchase_orders WHERE id = ?').get(purchaseOrderId) as Record<string, any> | undefined;
    if (!po) return { ok: false as const, code: 404, error: 'Purchase Order not found.' };

    const lines = db.prepare('SELECT ordered_qty, received_qty, unit_cost FROM purchase_order_lines WHERE purchase_order_id = ?').all(po.id) as Array<{
      ordered_qty: number;
      received_qty: number;
      unit_cost: number;
    }>;
    const grnAmount = Math.round(lines.reduce((s, l) => s + Number(l.received_qty || 0) * Number(l.unit_cost || 0), 0) * 100) / 100;
    const poAmount = Math.round(Number(po.total_amount || 0) * 100) / 100;
    const variance = Math.round((invAmt - grnAmount) * 100) / 100;
    const absVar = Math.abs(variance);

    let matchStatus = 'VARIANCE_HOLD';
    if (grnAmount > 0 && absVar <= 0.01 && Math.abs(invAmt - poAmount) <= 0.01) {
      matchStatus = 'MATCHED';
    } else if (grnAmount > 0 && absVar <= Math.max(50, poAmount * 0.02)) {
      matchStatus = 'WITHIN_TOLERANCE';
    }

    const now = new Date().toISOString().replace('T', ' ').substring(0, 19);
    const id = `VINV-${Date.now()}-${crypto.randomBytes(2).toString('hex')}`;
    const invNo = String(invoiceNumber || '').trim() || nextSequenceCode('vendor_invoices', 'invoice_number', 'VINV-2026-', 4);
    const grnRef = grnAmount > 0 ? `GRN-${String(po.po_number).replace('PO-', '')}` : 'GRN-PENDING';
    const autoApproved = matchStatus === 'MATCHED' || (matchStatus === 'WITHIN_TOLERANCE' && approveWithinTolerance);

    let glJournalId: string | null = null;
    if (autoApproved && variance !== 0) {
      glJournalId = `JE-${Date.now()}-${crypto.randomBytes(2).toString('hex')}`;
      const jeNum = nextSequenceCode('journal_entries', 'entry_number', 'JE-2026-', 4);
      const absAmt = Math.abs(variance);
      db.prepare(
        `INSERT INTO journal_entries (id, entry_number, date, ref_type, ref_number, status, description, total_debit, total_credit, posted_by)
         VALUES (?, ?, ?, 'VendorInvoiceMatch', ?, 'POSTED', ?, ?, ?, ?)`
      ).run(glJournalId, jeNum, now.slice(0, 10), invNo, `3-Way Match tolerance adjustment for ${invNo} (${po.po_number})`, absAmt, absAmt, req.user!.name);

      const insJEL = db.prepare('INSERT INTO journal_entry_lines (id, journal_entry_id, account_code, account_name, debit, credit, memo) VALUES (?, ?, ?, ?, ?, ?, ?)');
      if (variance > 0) {
        insJEL.run(`JEL-${Date.now()}-1`, glJournalId, '5020', 'Inventory Shrinkage & Cycle Variance', absAmt, 0, invNo);
        insJEL.run(`JEL-${Date.now()}-2`, glJournalId, '2010', 'Accounts Payable (Trade Creditors)', 0, absAmt, invNo);
      } else {
        insJEL.run(`JEL-${Date.now()}-1`, glJournalId, '2010', 'Accounts Payable (Trade Creditors)', absAmt, 0, invNo);
        insJEL.run(`JEL-${Date.now()}-2`, glJournalId, '5020', 'Inventory Shrinkage & Cycle Variance', 0, absAmt, invNo);
      }
    }

    db.prepare(
      `INSERT INTO vendor_invoices (id, invoice_number, purchase_order_id, po_number, grn_ref, supplier_id, po_amount, grn_amount, invoice_amount, variance_amount, match_status, gl_journal_id, created_by, created_at, approved_by)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(id, invNo, po.id, po.po_number, grnRef, po.supplier_id, poAmount, grnAmount, invAmt, variance, matchStatus, glJournalId, req.user!.name, now, autoApproved ? req.user!.name : null);

    logAudit(req.user!, 'Purchasing', 'THREE_WAY_MATCH', 'VendorInvoice', id, invNo, `PO=${poAmount}, GRN=${grnAmount}, INV=${invAmt} -> ${matchStatus}`, req.ip);
    return { ok: true as const, id, invoiceNumber: invNo, matchStatus, varianceAmount: variance };
  });

  if (!out.ok) {
    res.status(out.code).json({ error: out.error });
    return;
  }
  res.status(201).json(redactFinancialsForUser(out, req.user!));
});

logisticsFinanceRouter.post('/purchasing/three-way-match/:id/approve', requireAuth, requirePermission('finance.write'), (req: AuthedRequest, res) => {
  const vi = db.prepare('SELECT * FROM vendor_invoices WHERE id = ?').get(req.params.id) as Record<string, any> | undefined;
  if (!vi) {
    res.status(404).json({ error: 'Vendor invoice not found.' });
    return;
  }
  db.prepare("UPDATE vendor_invoices SET match_status = 'APPROVED_OVERRIDE', approved_by = ? WHERE id = ?").run(req.user!.name, vi.id);
  logAudit(req.user!, 'Finance', 'APPROVE_3WAY_VARIANCE', 'VendorInvoice', String(vi.id), String(vi.invoice_number), `Approved variance ${vi.variance_amount} for payment`, req.ip);
  res.json({ ok: true, matchStatus: 'APPROVED_OVERRIDE' });
});

// --- FINANCE & ACCOUNTING ---
logisticsFinanceRouter.get('/finance/summary', requireAuth, requirePermission('finance.read'), (_req, res) => {
  const invoices = db
    .prepare(
      `SELECT i.*, c.name AS customer_name, c.name_ar AS customer_name_ar,
              c.weekly_holiday AS customer_weekly_holiday,
              c.special_non_delivery_dates AS customer_special_non_delivery_dates
       FROM invoices i JOIN customers c ON c.id = i.customer_id
       ORDER BY i.issue_date DESC, i.id DESC`
    )
    .all();
  const accounts = db.prepare('SELECT * FROM accounts ORDER BY code').all();
  const journalEntries = db.prepare('SELECT * FROM journal_entries ORDER BY date DESC, id DESC LIMIT 50').all() as Array<Record<string, any>>;
  for (const je of journalEntries) {
    je.lines = db.prepare('SELECT * FROM journal_entry_lines WHERE journal_entry_id = ?').all(je.id);
  }
  const customerBalances = db.prepare('SELECT id, code, name, name_ar, credit_limit, current_balance, is_on_hold FROM customers WHERE deleted_at IS NULL ORDER BY current_balance DESC').all();
  const closableOrders = db.prepare("SELECT id, order_number, status, total_amount, customer_id FROM sales_orders WHERE status IN ('Delivered', 'Returned', 'Cancelled') AND deleted_at IS NULL").all();

  res.json({ invoices, accounts, journalEntries, customerBalances, closableOrders });
});

logisticsFinanceRouter.post('/finance/invoices/:id/payment', requireAuth, requirePermission('finance.write'), (req: AuthedRequest, res) => {
  const amount = Number(req.body?.amount || 0);
  if (amount <= 0) {
    res.status(400).json({ error: 'Payment amount > 0 is required.' });
    return;
  }

  const out = withTransaction(() => {
    const inv = db.prepare('SELECT * FROM invoices WHERE id = ?').get(req.params.id) as Record<string, any> | undefined;
    if (!inv) return { ok: false as const, code: 404, error: 'Invoice not found' };
    const outstanding = Number(inv.total_amount) - Number(inv.paid_amount);
    if (amount > outstanding + 0.01) {
      return { ok: false as const, code: 422, error: `Amount exceeds remaining balance (${outstanding.toFixed(2)}).` };
    }

    const nextPaid = Math.round((Number(inv.paid_amount) + amount) * 100) / 100;
    const pStatus = nextPaid >= Number(inv.total_amount) - 0.01 ? 'Paid' : 'Partially Paid';
    db.prepare('UPDATE invoices SET paid_amount = ?, payment_status = ? WHERE id = ?').run(nextPaid, pStatus, inv.id);
    db.prepare('UPDATE customers SET current_balance = MAX(0, current_balance - ?) WHERE id = ?').run(amount, inv.customer_id);

    const jeId = `JE-${Date.now()}-${crypto.randomBytes(2).toString('hex')}`;
    const jeNum = nextSequenceCode('journal_entries', 'entry_number', 'JE-2026-', 4);
    const now = new Date().toISOString().slice(0, 10);

    db.prepare(
      `INSERT INTO journal_entries (id, entry_number, date, ref_type, ref_number, status, description, total_debit, total_credit, posted_by)
       VALUES (?, ?, ?, 'PaymentReceipt', ?, 'POSTED', ?, ?, ?, ?)`
    ).run(jeId, jeNum, now, inv.invoice_number, `Customer receipt for ${inv.invoice_number}`, amount, amount, req.user!.name);

    db.prepare('INSERT INTO journal_entry_lines (id, journal_entry_id, account_code, account_name, debit, credit, memo) VALUES (?, ?, ?, ?, ?, ?, ?)')
      .run(`JEL-${Date.now()}-1`, jeId, '1020', 'Commercial International Bank (CIB)', amount, 0, inv.invoice_number);
    db.prepare('INSERT INTO journal_entry_lines (id, journal_entry_id, account_code, account_name, debit, credit, memo) VALUES (?, ?, ?, ?, ?, ?, ?)')
      .run(`JEL-${Date.now()}-2`, jeId, '1200', 'Accounts Receivable (Trade Debtors)', 0, amount, inv.invoice_number);

    db.prepare("UPDATE accounts SET balance = balance + ? WHERE code = '1020'").run(amount);
    db.prepare("UPDATE accounts SET balance = balance - ? WHERE code = '1200'").run(amount);

    logAudit(req.user!, 'Finance', 'RECORD_PAYMENT', 'Invoice', String(inv.id), String(inv.invoice_number), `Recorded payment of ${amount}`, req.ip);
    return { ok: true as const, paymentStatus: pStatus };
  });

  if (!out.ok) {
    res.status(out.code).json({ error: out.error });
    return;
  }
  res.json(out);
});

logisticsFinanceRouter.post('/finance/proforma', requireAuth, requirePermission('finance.write'), (req: AuthedRequest, res) => {
  const { orderId, newLocation, supervisor1, supervisor2 } = req.body || {};
  if (!orderId) {
    res.status(400).json({ error: 'orderId is required.' });
    return;
  }
  const order = db.prepare('SELECT * FROM sales_orders WHERE id = ? AND deleted_at IS NULL').get(orderId) as Record<string, any> | undefined;
  if (!order) {
    res.status(404).json({ error: 'Order not found' });
    return;
  }

  const invNum = nextSequenceCode('invoices', 'invoice_number', 'PF-2026-', 4);
  const invId = `PF-${Date.now()}-${crypto.randomBytes(2).toString('hex')}`;
  const today = new Date().toISOString().slice(0, 10);

  db.prepare(
    `INSERT INTO invoices (id, invoice_number, invoice_type, sales_order_id, sales_order_number, customer_id, issue_date, due_date, subtotal, tax_amount, total_amount, paid_amount, payment_status, status, new_location, supervisor_1, supervisor_2, created_by)
     VALUES (?, ?, 'Pro Forma Invoice', ?, ?, ?, ?, ?, ?, ?, ?, 0, 'Unpaid', 'Issued', ?, ?, ?, ?)`
  ).run(invId, invNum, order.id, order.order_number, order.customer_id, today, today, order.subtotal, order.tax_amount, order.total_amount, newLocation || '', supervisor1 || '', supervisor2 || '', req.user!.name);

  logAudit(req.user!, 'Finance', 'CREATE_PROFORMA', 'Invoice', invId, invNum, `Created Pro Forma for ${order.order_number}`, req.ip);
  res.status(201).json({ id: invId, invoiceNumber: invNum });
});

logisticsFinanceRouter.post('/finance/orders/:id/close', requireAuth, requirePermission('finance.write'), (req: AuthedRequest, res) => {
  const out = withTransaction(() => {
    const tr = validateAndTransitionOrder({
      orderId: String(req.params.id),
      toStatus: 'Closed',
      user: req.user!,
      reason: 'Financial & operational reconciliation finalized',
    });
    if (!tr.ok) return tr;
    logAudit(req.user!, 'Finance', 'CLOSE_ORDER', 'SalesOrder', String(req.params.id), String(req.params.id), 'Order Closed', req.ip);
    return tr;
  });

  if (!out.ok) {
    res.status(out.code).json({ error: out.error });
    return;
  }
  res.json(out);
});

// --- CONTEXTUAL PRINTING & DOCUMENT VERSION / REPRINT LEDGER ---
logisticsFinanceRouter.get('/print/history', requireAuth, (req, res) => {
  const orderNumber = String(req.query.orderNumber || '').trim();
  const jobs = orderNumber
    ? db.prepare('SELECT * FROM print_jobs WHERE order_number = ? OR reference_number = ? ORDER BY printed_at DESC LIMIT 100').all(orderNumber, orderNumber)
    : db.prepare('SELECT * FROM print_jobs ORDER BY printed_at DESC LIMIT 100').all();
  res.json({ jobs });
});

logisticsFinanceRouter.post('/print/log', requireAuth, requirePermission('print.execute'), (req: AuthedRequest, res) => {
  const { documentType, orderNumber, referenceNumber, paperSize, copies, printerName, batchId } = req.body || {};
  const idempotencyKey = String(req.body?.idempotencyKey || req.headers['x-idempotency-key'] || '').trim() || null;

  if (!documentType || !referenceNumber) {
    res.status(400).json({ error: 'documentType and referenceNumber are required.' });
    return;
  }

  if (idempotencyKey) {
    const existing = db.prepare('SELECT id, printed_at, document_version, is_reprint FROM print_jobs WHERE idempotency_key = ?').get(idempotencyKey) as
      | { id: string; printed_at: string; document_version: number; is_reprint: number }
      | undefined;
    if (existing) {
      res.status(200).json({
        id: existing.id,
        printedAt: existing.printed_at,
        documentVersion: existing.document_version,
        isReprint: Boolean(existing.is_reprint),
        idempotentReplay: true,
      });
      return;
    }
  }

  const id = `PRT-${Date.now()}-${crypto.randomBytes(2).toString('hex')}`;
  const now = new Date().toISOString().replace('T', ' ').substring(0, 19);

  const prevCountRow = db
    .prepare('SELECT COUNT(*) AS cnt FROM print_jobs WHERE document_type = ? AND reference_number = ?')
    .get(String(documentType), String(referenceNumber)) as { cnt: number };
  const documentVersion = Number(prevCountRow?.cnt || 0) + 1;
  const isReprint = documentVersion > 1 ? 1 : 0;

  db.prepare(
    `INSERT INTO print_jobs (id, document_type, order_number, reference_number, paper_size, copies, printer_name, document_version, is_reprint, batch_id, idempotency_key, printed_by_id, printed_by_name, printed_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    id,
    String(documentType),
    orderNumber || null,
    String(referenceNumber),
    paperSize || 'Standard',
    Math.max(1, Number(copies || 1)),
    printerName || 'Browser Print',
    documentVersion,
    isReprint,
    batchId || null,
    idempotencyKey,
    req.user!.id,
    req.user!.name,
    now
  );

  logAudit(
    req.user!,
    'Printing',
    isReprint ? 'REPRINT_DOCUMENT' : 'PRINT_DOCUMENT',
    'PrintJob',
    id,
    String(referenceNumber),
    `${isReprint ? 'Reprint v' + documentVersion : 'Initial print v1'} of ${documentType}${batchId ? ` [Batch ${batchId}]` : ''}`,
    req.ip
  );
  res.status(201).json({ id, printedAt: now, documentVersion, isReprint: Boolean(isReprint) });
});

logisticsFinanceRouter.post('/print/log/batch', requireAuth, requirePermission('print.execute'), (req: AuthedRequest, res) => {
  const { documentType, items, batchId, copies, printerName } = req.body || {};
  const idempotencyKey = String(req.body?.idempotencyKey || req.headers['x-idempotency-key'] || '').trim() || null;

  if (!documentType || !Array.isArray(items) || items.length === 0) {
    res.status(400).json({ error: 'documentType and non-empty items array are required.' });
    return;
  }

  const resolvedBatchId = String(batchId || `BATCH-${Date.now()}-${crypto.randomBytes(2).toString('hex')}`);

  if (idempotencyKey) {
    const existingBatch = db
      .prepare('SELECT id, reference_number, document_version, printed_at FROM print_jobs WHERE idempotency_key LIKE ?')
      .all(`${idempotencyKey}:%`) as Array<Record<string, any>>;
    if (existingBatch.length > 0) {
      res.status(200).json({
        batchId: resolvedBatchId,
        loggedCount: existingBatch.length,
        jobs: existingBatch,
        idempotentReplay: true,
      });
      return;
    }
  }

  const now = new Date().toISOString().replace('T', ' ').substring(0, 19);
  const jobs: Array<{ id: string; referenceNumber: string; documentVersion: number; isReprint: boolean }> = [];

  withTransaction(() => {
    items.forEach((item: { orderNumber?: string; referenceNumber?: string }, idx: number) => {
      const refNum = String(item.referenceNumber || item.orderNumber || '').trim();
      if (!refNum) return;
      const prevRow = db
        .prepare('SELECT COUNT(*) AS cnt FROM print_jobs WHERE document_type = ? AND reference_number = ?')
        .get(String(documentType), refNum) as { cnt: number };
      const documentVersion = Number(prevRow?.cnt || 0) + 1;
      const isReprint = documentVersion > 1 ? 1 : 0;
      const id = `PRT-${Date.now()}-${idx}-${crypto.randomBytes(2).toString('hex')}`;
      const itemKey = idempotencyKey ? `${idempotencyKey}:${idx}:${refNum}` : null;

      db.prepare(
        `INSERT INTO print_jobs (id, document_type, order_number, reference_number, paper_size, copies, printer_name, document_version, is_reprint, batch_id, idempotency_key, printed_by_id, printed_by_name, printed_at)
         VALUES (?, ?, ?, ?, 'Standard', ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      ).run(
        id,
        String(documentType),
        item.orderNumber || refNum,
        refNum,
        Math.max(1, Number(copies || 1)),
        printerName || 'Browser Print',
        documentVersion,
        isReprint,
        resolvedBatchId,
        itemKey,
        req.user!.id,
        req.user!.name,
        now
      );
      jobs.push({ id, referenceNumber: refNum, documentVersion, isReprint: Boolean(isReprint) });
    });

    logAudit(
      req.user!,
      'Printing',
      'BATCH_PRINT_DOCUMENTS',
      'PrintBatch',
      resolvedBatchId,
      resolvedBatchId,
      `Batch printed ${jobs.length} ${documentType} document(s)`,
      req.ip
    );
  });

  res.status(201).json({ batchId: resolvedBatchId, loggedCount: jobs.length, printedAt: now, jobs });
});

function buildContextualPrintPayload(docTypeRaw: string, refId: string, user: NonNullable<AuthedRequest['user']>) {
  const docType = docTypeRaw === 'delivery_note' ? 'pod' : docTypeRaw;
  const financialDocs = new Set(['proforma_invoice', 'customer_invoice']);
  if (financialDocs.has(docType) && !canViewFinancialAmounts(user)) {
    return { status: 403 as const, error: 'Financial document printing is restricted for this department.' };
  }

  if (docType === 'stock_transfer') {
    const trf = db
      .prepare(
        `SELECT t.*, fw.name AS from_warehouse_name, fw.code AS from_warehouse_code,
                tw.name AS to_warehouse_name, tw.code AS to_warehouse_code
         FROM transfers t
         LEFT JOIN warehouses fw ON fw.id = t.from_warehouse_id
         LEFT JOIN warehouses tw ON tw.id = t.to_warehouse_id
         WHERE t.id = ? OR t.transfer_number = ?`
      )
      .get(refId, refId) as Record<string, any> | undefined;
    if (!trf) return { status: 404 as const, error: 'Transfer not found.' };
    const lines = db.prepare('SELECT * FROM transfer_lines WHERE transfer_id = ?').all(trf.id);
    const printHistory = db.prepare('SELECT * FROM print_jobs WHERE document_type = ? AND reference_number = ? ORDER BY printed_at DESC').all(docType, trf.transfer_number);
    return { status: 200 as const, data: { docType, referenceNumber: trf.transfer_number, transfer: trf, lines, printHistory } };
  }

  if (docType === 'container_receiving_report') {
    const po = db
      .prepare(
        `SELECT po.*, s.code AS supplier_code, s.name AS supplier_name, s.name_ar AS supplier_name_ar, s.city AS supplier_city,
                w.code AS warehouse_code, w.name AS warehouse_name, w.name_ar AS warehouse_name_ar, w.address AS warehouse_address
         FROM purchase_orders po
         JOIN suppliers s ON s.id = po.supplier_id
         JOIN warehouses w ON w.id = po.warehouse_id
         WHERE po.id = ? OR po.po_number = ?`
      )
      .get(refId, refId) as Record<string, any> | undefined;
    if (!po) return { status: 404 as const, error: 'Purchase Order / Receiving document not found.' };
    const lines = db.prepare('SELECT * FROM purchase_order_lines WHERE purchase_order_id = ?').all(po.id);
    const grnRef = `GRN-${String(po.po_number).replace('PO-', '')}`;
    const printHistory = db
      .prepare('SELECT * FROM print_jobs WHERE document_type = ? AND (reference_number = ? OR order_number = ?) ORDER BY printed_at DESC')
      .all(docType, grnRef, po.po_number);
    const payload = { docType, referenceNumber: grnRef, purchaseOrder: po, lines, printHistory };
    return { status: 200 as const, data: redactFinancialsForUser(payload, user) };
  }

  if (docType === 'return_receipt') {
    const rma = db
      .prepare('SELECT r.*, c.name AS customer_name, c.name_ar AS customer_name_ar FROM returns r JOIN customers c ON c.id = r.customer_id WHERE r.id = ? OR r.rma_number = ?')
      .get(refId, refId) as Record<string, any> | undefined;
    if (!rma) return { status: 404 as const, error: 'Return RMA not found.' };
    const lines = db.prepare('SELECT * FROM return_lines WHERE return_id = ?').all(rma.id);
    const printHistory = db.prepare('SELECT * FROM print_jobs WHERE document_type = ? AND reference_number = ? ORDER BY printed_at DESC').all(docType, rma.rma_number);
    return { status: 200 as const, data: redactFinancialsForUser({ docType, referenceNumber: rma.rma_number, rma, lines, printHistory }, user) };
  }

  // Allow resolving by invoice id/number as well as sales order id/number
  let resolvedOrderId = refId;
  const invLookup = db
    .prepare('SELECT sales_order_id FROM invoices WHERE id = ? OR invoice_number = ? LIMIT 1')
    .get(refId, refId) as { sales_order_id: string } | undefined;
  if (invLookup?.sales_order_id) {
    resolvedOrderId = invLookup.sales_order_id;
  }

  const order = db
    .prepare(
      `SELECT so.*, c.code AS customer_code, c.name AS customer_name, c.name_ar AS customer_name_ar,
              c.address AS customer_address, c.city AS customer_city, c.phone AS customer_phone, c.tax_number AS customer_tax,
              c.weekly_holiday AS customer_weekly_holiday, c.delivery_restrictions AS customer_delivery_restrictions,
              w.name AS warehouse_name, w.name_ar AS warehouse_name_ar, w.address AS warehouse_address
       FROM sales_orders so
       JOIN customers c ON c.id = so.customer_id
       JOIN warehouses w ON w.id = so.warehouse_id
       WHERE (so.id = ? OR so.order_number = ?) AND so.deleted_at IS NULL`
    )
    .get(resolvedOrderId, resolvedOrderId) as Record<string, any> | undefined;

  if (!order) return { status: 404 as const, error: 'Sales order not found.' };

  const lines = db.prepare('SELECT * FROM sales_order_lines WHERE sales_order_id = ?').all(order.id);
  const picking = db.prepare('SELECT * FROM picking_orders WHERE sales_order_id = ? ORDER BY created_at DESC LIMIT 1').get(order.id) as
    | Record<string, any>
    | undefined;
  if (picking) {
    picking.lines = db.prepare('SELECT * FROM picking_lines WHERE picking_order_id = ?').all(picking.id);
  }
  const cartons = db.prepare('SELECT * FROM cartons WHERE sales_order_id = ?').all(order.id) as Array<Record<string, any>>;
  for (const c of cartons) {
    c.items = db.prepare('SELECT * FROM carton_items WHERE carton_id = ?').all(c.id);
  }
  const shipping = db.prepare('SELECT * FROM shipping_orders WHERE sales_order_id = ?').get(order.id) || null;
  const pod = db.prepare('SELECT * FROM delivery_confirmations WHERE sales_order_id = ? ORDER BY confirmed_at DESC LIMIT 1').get(order.id) as
    | Record<string, any>
    | undefined;
  const invoice = db.prepare('SELECT * FROM invoices WHERE sales_order_id = ? ORDER BY issue_date DESC LIMIT 1').get(order.id) || null;

  // STRICT WORKFLOW GATE: POD document generation & printing is ONLY allowed AFTER delivery confirmation
  if (docType === 'pod') {
    const validDeliveryStatus = ['Delivered', 'Partially Delivered', 'Closed'].includes(String(order.status));
    if (!pod || !validDeliveryStatus) {
      return {
        status: 422 as const,
        error: `Proof of Delivery (POD) cannot be generated or printed before delivery confirmation is completed (current status: ${order.status}).`,
      };
    }
  }

  const refNumber =
    docType === 'picking_list'
      ? (picking?.picking_number as string) || order.order_number
      : docType === 'bill_of_lading'
      ? ((shipping as Record<string, any> | null)?.bol_number as string) || order.order_number
      : docType === 'delivery_permission'
      ? `DPR-${String(order.order_number).replace('SO-', '')}`
      : docType === 'pod'
      ? (pod?.id as string) || `POD-${order.order_number}`
      : docType === 'customer_invoice' || docType === 'proforma_invoice'
      ? ((invoice as Record<string, any> | null)?.invoice_number as string) || order.order_number
      : order.order_number;

  const printHistory = db
    .prepare('SELECT * FROM print_jobs WHERE order_number = ? OR reference_number = ? ORDER BY printed_at DESC')
    .all(order.order_number, refNumber);

  const isInternalWarehouseDoc = [
    'picking_list',
    'packing_list',
    'carton_labels',
    'bill_of_lading',
    'delivery_permission',
    'pod',
  ].includes(docType);

  const rawPayload = {
    docType,
    referenceNumber: refNumber,
    order,
    lines,
    picking: picking || null,
    cartons,
    shipping,
    pod: pod || null,
    invoice,
    printHistory,
  };

  if (isInternalWarehouseDoc) {
    const strip = (v: unknown): unknown => {
      if (Array.isArray(v)) return v.map(strip);
      if (v && typeof v === 'object') {
        const out: Record<string, any> = {};
        for (const [k, val] of Object.entries(v as Record<string, any>)) {
          if (['unit_price', 'line_total', 'subtotal', 'tax_amount', 'discount_amount', 'total_amount'].includes(k)) {
            out[k] = null;
          } else {
            out[k] = strip(val);
          }
        }
        return out;
      }
      return v;
    };
    return { status: 200 as const, data: strip(rawPayload) };
  }

  return { status: 200 as const, data: redactFinancialsForUser(rawPayload, user) };
}

logisticsFinanceRouter.get('/print/document/:docType/:refId', requireAuth, requirePermission('print.execute'), (req: AuthedRequest, res) => {
  const result = buildContextualPrintPayload(String(req.params.docType), String(req.params.refId), req.user!);
  if (result.status !== 200) {
    res.status(result.status).json({ error: result.error });
    return;
  }
  res.json(result.data);
});

logisticsFinanceRouter.post('/print/documents/batch', requireAuth, requirePermission('print.execute'), (req: AuthedRequest, res) => {
  const { docType, refIds } = req.body || {};
  if (!docType || !Array.isArray(refIds) || refIds.length === 0) {
    res.status(400).json({ error: 'docType and non-empty refIds array are required.' });
    return;
  }

  const financialDocs = new Set(['proforma_invoice', 'customer_invoice']);
  if (financialDocs.has(String(docType)) && !canViewFinancialAmounts(req.user!)) {
    res.status(403).json({ error: 'Financial document printing is restricted for this department.' });
    return;
  }

  const uniqueRefs = Array.from(new Set(refIds.map((r) => String(r).trim()).filter(Boolean)));
  const batchId = `BATCH-${Date.now()}-${crypto.randomBytes(2).toString('hex')}`;
  const documents: unknown[] = [];
  const skipped: Array<{ refId: string; reason: string }> = [];

  for (const r of uniqueRefs) {
    const result = buildContextualPrintPayload(String(docType), r, req.user!);
    if (result.status === 200) {
      documents.push(result.data);
    } else {
      skipped.push({ refId: r, reason: result.error });
    }
  }

  res.json({
    docType,
    batchId,
    requestedCount: uniqueRefs.length,
    readyCount: documents.length,
    skippedCount: skipped.length,
    documents,
    skipped,
  });
});

// --- 16 OPERATIONAL & FINANCIAL REPORTS ---
logisticsFinanceRouter.get('/reports/:reportType', requireAuth, requirePermission('reports.read'), (req: AuthedRequest, res) => {
  const reportType = String(req.params.reportType);
  const warehouseId = String(req.query.warehouseId || '');
  const status = String(req.query.status || '');
  const dateFrom = String(req.query.dateFrom || '');
  const dateTo = String(req.query.dateTo || '');

  const financeOnly = new Set(['daily_sales', 'customer_balances', 'revenue_profitability']);
  if (financeOnly.has(reportType) && !canViewFinanceReports(req.user!)) {
    res.status(403).json({ error: 'Financial report access denied for your role.' });
    return;
  }

  let rows: unknown[] = [];

  switch (reportType) {
    case 'daily_sales':
      rows = db
        .prepare(
          `SELECT substr(order_date, 1, 10) AS date, COUNT(*) AS orders_count, SUM(subtotal) AS net_sales, SUM(tax_amount) AS vat_amount, SUM(total_amount) AS gross_total
           FROM sales_orders WHERE deleted_at IS NULL
           ${warehouseId ? 'AND warehouse_id = ?' : ''}
           GROUP BY substr(order_date, 1, 10) ORDER BY date DESC`
        )
        .all(...(warehouseId ? [warehouseId] : []));
      break;
    case 'orders_by_status':
      rows = db
        .prepare(
          `SELECT status, COUNT(*) AS orders_count, SUM(carton_count) AS total_cartons, SUM(total_amount) AS total_value
           FROM sales_orders WHERE deleted_at IS NULL
           ${warehouseId ? 'AND warehouse_id = ?' : ''}
           GROUP BY status ORDER BY orders_count DESC`
        )
        .all(...(warehouseId ? [warehouseId] : []));
      break;
    case 'warehouse_inventory':
      rows = db
        .prepare(
          `SELECT p.code AS item_code, p.search_name, w.name AS warehouse_name, wl.code AS location_code,
                  i.physical_qty, i.reserved_qty, i.blocked_qty, i.damaged_qty,
                  (i.physical_qty - i.reserved_qty - i.blocked_qty - i.damaged_qty) AS available_qty,
                  p.standard_cost, (i.physical_qty * p.standard_cost) AS inventory_value
           FROM inventory i
           JOIN products p ON p.id = i.product_id
           JOIN warehouses w ON w.id = i.warehouse_id
           JOIN warehouse_locations wl ON wl.id = i.location_id
           WHERE p.deleted_at IS NULL ${warehouseId ? 'AND i.warehouse_id = ?' : ''}
           ORDER BY p.code`
        )
        .all(...(warehouseId ? [warehouseId] : []));
      break;
    case 'low_stock_shortage':
      rows = db
        .prepare(
          `SELECT p.code AS item_code, p.search_name, p.min_stock_level, p.reorder_point,
                  COALESCE(SUM(i.physical_qty - i.reserved_qty - i.blocked_qty - i.damaged_qty), 0) AS available_qty
           FROM products p LEFT JOIN inventory i ON i.product_id = p.id
           GROUP BY p.id HAVING available_qty <= p.reorder_point ORDER BY available_qty ASC`
        )
        .all();
      break;
    case 'picking_performance':
      rows = db
        .prepare(
          `SELECT pk.picking_number, pk.sales_order_number, pk.warehouse_id, pk.picker_name, pk.status, pk.printed_count, pk.created_at, pk.completed_at
           FROM picking_orders pk ${warehouseId ? 'WHERE pk.warehouse_id = ?' : ''} ORDER BY pk.created_at DESC`
        )
        .all(...(warehouseId ? [warehouseId] : []));
      break;
    case 'packing_performance':
      rows = db
        .prepare(
          `SELECT po.sales_order_number, po.station_id, po.packer_name, po.status, po.supervisor_override, po.started_at, po.completed_at,
                  (SELECT COUNT(*) FROM cartons c WHERE c.sales_order_id = po.sales_order_id) AS carton_count
           FROM packing_orders po ORDER BY po.started_at DESC`
        )
        .all();
      break;
    case 'shipping_performance':
      rows = db
        .prepare(
          `SELECT sh.shipment_number, sh.bol_number, sh.sales_order_number, sh.delivery_type, sh.shipping_company, sh.total_cartons, sh.total_weight_kg, sh.dispatch_date, sh.status
           FROM shipping_orders sh ORDER BY sh.id DESC`
        )
        .all();
      break;
    case 'delivery_status':
      rows = db
        .prepare(
          `SELECT dc.sales_order_number, dc.delivery_date, dc.received_by, dc.delivery_rep, dc.delivered_qty, dc.missing_qty, dc.damaged_qty, dc.outcome
           FROM delivery_confirmations dc ORDER BY dc.confirmed_at DESC`
        )
        .all();
      break;
    case 'returns_rma':
      rows = db
        .prepare(
          `SELECT r.rma_number, r.sales_order_number, c.name AS customer_name, r.reason_category, r.status, r.disposition, r.credit_amount, r.created_at
           FROM returns r JOIN customers c ON c.id = r.customer_id ORDER BY r.created_at DESC`
        )
        .all();
      break;
    case 'inventory_movements':
      rows = db
        .prepare(
          `SELECT tx_number, timestamp, product_code, warehouse_id, tx_type, quantity, unit_cost, ref_doc_type, ref_doc_number, user_name, reason
           FROM inventory_transactions WHERE 1=1
           ${warehouseId ? 'AND warehouse_id = ?' : ''}
           ${dateFrom ? 'AND timestamp >= ?' : ''}
           ${dateTo ? 'AND timestamp <= ?' : ''}
           ORDER BY timestamp DESC LIMIT 200`
        )
        .all(...[warehouseId, dateFrom, dateTo ? dateTo + ' 23:59:59' : ''].filter(Boolean));
      break;
    case 'customer_balances':
      rows = db
        .prepare('SELECT code, name, category, credit_limit, current_balance, is_on_hold, hold_reason, status FROM customers WHERE deleted_at IS NULL ORDER BY current_balance DESC')
        .all();
      break;
    case 'revenue_profitability':
      rows = db
        .prepare(
          `SELECT sol.item_code, sol.search_name, SUM(sol.ordered_qty) AS qty_sold,
                  SUM(sol.line_total) AS revenue_incl_vat,
                  SUM(sol.ordered_qty * p.standard_cost) AS est_cogs,
                  SUM(sol.line_total - (sol.ordered_qty * p.standard_cost)) AS est_margin
           FROM sales_order_lines sol
           JOIN products p ON p.id = sol.product_id
           JOIN sales_orders so ON so.id = sol.sales_order_id
           WHERE so.deleted_at IS NULL AND so.status != 'Cancelled'
           GROUP BY sol.product_id ORDER BY revenue_incl_vat DESC`
        )
        .all();
      break;
    case 'pending_exceptions':
      rows = db
        .prepare(
          `SELECT so.order_number, c.name AS customer_name, so.status, so.priority, so.warehouse_id, so.notes, so.updated_at
           FROM sales_orders so JOIN customers c ON c.id = so.customer_id
           WHERE so.deleted_at IS NULL AND so.status IN ('On Hold', 'Packing Exception', 'Partially Picked', 'Partially Delivered', 'Returned')
           ${status ? 'AND so.status = ?' : ''}
           ORDER BY so.updated_at DESC`
        )
        .all(...(status ? [status] : []));
      break;
    case 'employee_productivity':
      rows = db
        .prepare(
          `SELECT user_name, department, COUNT(*) AS actions_count, MAX(timestamp) AS last_activity
           FROM audit_logs GROUP BY user_name, department ORDER BY actions_count DESC`
        )
        .all();
      break;
    case 'printing_history':
      rows = db.prepare('SELECT document_type, order_number, reference_number, paper_size, copies, printer_name, printed_by_name, printed_at FROM print_jobs ORDER BY printed_at DESC LIMIT 200').all();
      break;
    case 'audit_summary':
      rows = db.prepare('SELECT timestamp, module, action, entity_ref, user_name, department, details FROM audit_logs ORDER BY timestamp DESC LIMIT 200').all();
      break;
    default:
      res.status(400).json({ error: `Unknown report type: ${reportType}` });
      return;
  }

  res.json(redactFinancialsForUser({ reportType, rows }, req.user!));
});

// --- NOTIFICATIONS ---
logisticsFinanceRouter.get('/notifications', requireAuth, (req: AuthedRequest, res) => {
  const dept = req.user!.departmentCode;
  const rows =
    dept === 'Administration' || dept === 'Management'
      ? db.prepare('SELECT * FROM notifications ORDER BY created_at DESC LIMIT 30').all()
      : db.prepare('SELECT * FROM notifications WHERE department = ? OR department = ? ORDER BY created_at DESC LIMIT 30').all(dept, 'All');
  res.json({ notifications: rows });
});

logisticsFinanceRouter.post('/notifications/:id/read', requireAuth, (req, res) => {
  db.prepare('UPDATE notifications SET is_read = 1 WHERE id = ?').run(req.params.id);
  res.json({ ok: true });
});
