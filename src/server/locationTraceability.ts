/**
 * APT ERP + WMS — Centralized Location Traceability & Movement Engine
 * Enforces mandatory 16-field location movement history, partial quantity balances,
 * active/non-frozen bin validation, warehouse isolation, capacity limits,
 * idempotency protection, and supervisor approval workflows.
 */

import crypto from 'node:crypto';
import { db, nextSequenceCode, withTransaction } from './db';
import { logAudit } from './auth';
import { AuthUser, canAccessWarehouse, hasPermission } from './rbac';

export interface RecordLocationMovementInput {
  productId: string;
  quantity: number;
  sourceWarehouseId?: string | null;
  sourceLocationId?: string | null;
  sourceLocationCode?: string | null;
  destWarehouseId?: string | null;
  destLocationId?: string | null;
  destLocationCode?: string | null;
  movementType:
    | 'RECEIVING'
    | 'PUTAWAY'
    | 'BIN_MOVE'
    | 'PARTIAL_MOVE'
    | 'TRANSFER_OUT'
    | 'TRANSFER_IN'
    | 'PICKING'
    | 'PACKING'
    | 'SHIPPING_STAGING'
    | 'ADJUSTMENT'
    | 'RETURN_QUARANTINE'
    | 'RETURN_RESTOCK';
  referenceType: string;
  referenceNumber: string;
  employee: { id: string; name: string };
  supervisor?: { id?: string | null; name?: string | null } | null;
  approvalStatus?: 'Pending' | 'Approved' | 'Rejected' | 'Cancelled';
  movementStatus?: 'Pending' | 'Posted' | 'Rejected' | 'Cancelled';
  comments?: string;
  idempotencyKey?: string | null;
  timestampIso?: string;
}

export function getWarehouseZoneLocation(
  warehouseId: string,
  locationType: 'RECEIVING' | 'PICKING_ZONE' | 'PACKING' | 'STAGING' | 'QUARANTINE' | 'PICKING' | 'STORAGE'
): { id: string; code: string; zone: string } | null {
  const row = db
    .prepare(
      `SELECT id, code, zone
       FROM warehouse_locations
       WHERE warehouse_id = ? AND location_type = ? AND is_active = 1
       ORDER BY is_blocked ASC, is_frozen ASC, code ASC LIMIT 1`
    )
    .get(warehouseId, locationType) as { id: string; code: string; zone: string } | undefined;
  return row || null;
}

function getWarehouseName(warehouseId: string | null | undefined): string | null {
  if (!warehouseId) return null;
  const row = db.prepare('SELECT name FROM warehouses WHERE id = ?').get(warehouseId) as { name: string } | undefined;
  return row ? row.name : warehouseId;
}

function getLocationByIdOrCode(idOrCode: string | null | undefined): Record<string, any> | null {
  if (!idOrCode) return null;
  const row = db
    .prepare('SELECT * FROM warehouse_locations WHERE id = ? OR UPPER(code) = UPPER(?) LIMIT 1')
    .get(idOrCode, idOrCode) as Record<string, any> | undefined;
  return row || null;
}

/**
 * Append a permanent location movement traceability record (all 16 mandatory fields).
 * Must be called inside an existing transaction or standalone.
 */
export function recordLocationMovement(input: RecordLocationMovementInput): {
  id: string;
  movementNumber: string;
} {
  const prod = db
    .prepare(
      `SELECT p.id, p.code, p.search_name, pb.barcode
       FROM products p
       LEFT JOIN product_barcodes pb ON pb.product_id = p.id AND pb.is_primary = 1
       WHERE p.id = ? LIMIT 1`
    )
    .get(input.productId) as
    | { id: string; code: string; search_name: string; barcode: string | null }
    | undefined;

  if (!prod) {
    throw new Error(`Product ${input.productId} not found for location traceability.`);
  }

  const srcLoc = input.sourceLocationId ? getLocationByIdOrCode(input.sourceLocationId) : null;
  const dstLoc = input.destLocationId ? getLocationByIdOrCode(input.destLocationId) : null;

  const srcWhId = input.sourceWarehouseId ?? srcLoc?.warehouse_id ?? null;
  const dstWhId = input.destWarehouseId ?? dstLoc?.warehouse_id ?? null;

  const nowIso = (input.timestampIso || new Date().toISOString().replace('T', ' ').substring(0, 19));
  const movementDate = nowIso.slice(0, 10);
  const movementTime = nowIso.slice(11, 19) || '00:00:00';

  const id = `MOV-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`;
  const movementNumber = nextSequenceCode('location_movements', 'movement_number', 'MOV-2026-', 4);

  db.prepare(
    `INSERT INTO location_movements (
      id, movement_number, product_id, item_code, item_description, barcode, quantity,
      source_warehouse_id, source_warehouse_name, source_location_id, source_location_code,
      dest_warehouse_id, dest_warehouse_name, dest_location_id, dest_location_code,
      movement_type, reference_type, reference_number,
      employee_id, employee_name, supervisor_id, supervisor_name, approval_status,
      movement_date, movement_time, movement_status, comments, idempotency_key, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    id,
    movementNumber,
    prod.id,
    prod.code,
    prod.search_name,
    prod.barcode || null,
    Number(input.quantity),
    srcWhId,
    srcWhId ? getWarehouseName(srcWhId) : null,
    srcLoc?.id || input.sourceLocationId || null,
    input.sourceLocationCode || srcLoc?.code || null,
    dstWhId,
    dstWhId ? getWarehouseName(dstWhId) : null,
    dstLoc?.id || input.destLocationId || null,
    input.destLocationCode || dstLoc?.code || null,
    input.movementType,
    input.referenceType,
    input.referenceNumber,
    input.employee.id,
    input.employee.name,
    input.supervisor?.id || null,
    input.supervisor?.name || null,
    input.approvalStatus || 'Approved',
    movementDate,
    movementTime,
    input.movementStatus || 'Posted',
    input.comments || '',
    input.idempotencyKey || null,
    nowIso
  );

  return { id, movementNumber };
}

export interface ExecuteLocationMoveParams {
  productId: string;
  sourceLocationId: string;
  destLocationId: string;
  quantity: number;
  comments?: string;
  referenceType?: string;
  referenceNumber?: string;
  requireApproval?: boolean;
  idempotencyKey?: string | null;
  user: AuthUser;
  ip?: string;
}

function validateAndApplyPhysicalMove(params: {
  productId: string;
  sourceLoc: Record<string, any>;
  destLoc: Record<string, any>;
  quantity: number;
  refType: string;
  refNumber: string;
  comments: string;
  user: AuthUser;
  now: string;
}):
  | { ok: true; sourceRemainingQty: number; destNewQty: number; isPartial: boolean; txGroupId: string }
  | { ok: false; code: number; error: string } {
  const { productId, sourceLoc, destLoc, quantity, refType, refNumber, comments, user, now } = params;

  if (Number(sourceLoc.is_active) === 0 || Number(sourceLoc.is_blocked) === 1 || Number(sourceLoc.is_frozen) === 1) {
    return {
      ok: false,
      code: 422,
      error: `Source location ${sourceLoc.code} is inactive, blocked, or frozen (${sourceLoc.block_reason || 'Hold'}).`,
    };
  }
  if (Number(destLoc.is_active) === 0 || Number(destLoc.is_blocked) === 1 || Number(destLoc.is_frozen) === 1) {
    return {
      ok: false,
      code: 422,
      error: `Destination location ${destLoc.code} is inactive, blocked, or frozen (${destLoc.block_reason || 'Hold'}).`,
    };
  }
  if (String(sourceLoc.id) === String(destLoc.id)) {
    return { ok: false, code: 422, error: 'Source and destination locations must be different.' };
  }

  const prod = db
    .prepare('SELECT id, code, search_name, standard_cost, deleted_at FROM products WHERE id = ?')
    .get(productId) as Record<string, any> | undefined;
  if (!prod || prod.deleted_at) {
    return { ok: false, code: 404, error: 'Product not found or inactive.' };
  }

  const srcInv = db
    .prepare('SELECT * FROM inventory WHERE product_id = ? AND warehouse_id = ? AND location_id = ?')
    .get(productId, sourceLoc.warehouse_id, sourceLoc.id) as Record<string, any> | undefined;

  if (!srcInv) {
    return {
      ok: false,
      code: 422,
      error: `No inventory balance exists for ${prod.code} in source location ${sourceLoc.code}.`,
    };
  }

  const availableQty =
    Number(srcInv.physical_qty) -
    Number(srcInv.reserved_qty) -
    Number(srcInv.blocked_qty) -
    Number(srcInv.damaged_qty);

  if (quantity > availableQty) {
    return {
      ok: false,
      code: 422,
      error: `Insufficient available stock in ${sourceLoc.code}: requested ${quantity}, available ${availableQty} (On-hand ${srcInv.physical_qty}, Reserved ${srcInv.reserved_qty}, Blocked ${srcInv.blocked_qty}).`,
    };
  }

  // Enforce destination location capacity limits
  const maxCap = Number(destLoc.max_capacity || 10000);
  const currentDestUnits = (
    db
      .prepare('SELECT COALESCE(SUM(physical_qty), 0) AS total_units FROM inventory WHERE location_id = ?')
      .get(destLoc.id) as { total_units: number }
  ).total_units;

  if (maxCap > 0 && currentDestUnits + quantity > maxCap) {
    return {
      ok: false,
      code: 422,
      error: `Destination location ${destLoc.code} capacity exceeded: current ${currentDestUnits} + ${quantity} exceeds limit ${maxCap}.`,
    };
  }

  const isPartial = quantity < Number(srcInv.physical_qty);
  const sourceRemainingQty = Number(srcInv.physical_qty) - quantity;

  // Deduct from source location
  db.prepare('UPDATE inventory SET physical_qty = physical_qty - ?, last_updated = ? WHERE id = ?').run(
    quantity,
    now,
    srcInv.id
  );

  // Add to destination location (supports partial splits across bins)
  const destInv = db
    .prepare('SELECT * FROM inventory WHERE product_id = ? AND warehouse_id = ? AND location_id = ?')
    .get(productId, destLoc.warehouse_id, destLoc.id) as Record<string, any> | undefined;

  let destNewQty = quantity;
  if (destInv) {
    destNewQty = Number(destInv.physical_qty) + quantity;
    db.prepare('UPDATE inventory SET physical_qty = physical_qty + ?, last_updated = ? WHERE id = ?').run(
      quantity,
      now,
      destInv.id
    );
  } else {
    db.prepare(
      `INSERT INTO inventory (id, product_id, warehouse_id, location_id, physical_qty, reserved_qty, blocked_qty, damaged_qty, last_updated, batch_id)
       VALUES (?, ?, ?, ?, ?, 0, 0, 0, ?, ?)`
    ).run(
      `BAL-${Date.now()}-${crypto.randomBytes(2).toString('hex')}`,
      productId,
      destLoc.warehouse_id,
      destLoc.id,
      quantity,
      now,
      srcInv.batch_id || `BAT-${productId}-A`
    );
  }

  // Write paired append-only inventory ledger entries (OUT from source, IN to destination)
  const txGroupId = `TXG-${Date.now()}-${crypto.randomBytes(2).toString('hex')}`;
  const txOut = nextSequenceCode('inventory_transactions', 'tx_number', 'TX-2026-', 4);
  db.prepare(
    `INSERT INTO inventory_transactions (id, tx_number, timestamp, product_id, product_code, warehouse_id, source_location_id, destination_location_id, quantity, unit_cost, tx_type, ref_doc_type, ref_doc_number, user_id, user_name, reason, tx_group_id, direction, batch_id)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'LOCATION_MOVE', ?, ?, ?, ?, ?, ?, 'OUT', ?)`
  ).run(
    `TX-${Date.now()}-O-${crypto.randomBytes(2).toString('hex')}`,
    txOut,
    now,
    prod.id,
    prod.code,
    sourceLoc.warehouse_id,
    sourceLoc.id,
    destLoc.id,
    -quantity,
    prod.standard_cost || 0,
    refType,
    refNumber,
    user.id,
    user.name,
    comments || `Moved ${quantity} units ${sourceLoc.code} -> ${destLoc.code}`,
    txGroupId,
    srcInv.batch_id || null
  );

  const txIn = nextSequenceCode('inventory_transactions', 'tx_number', 'TX-2026-', 4);
  db.prepare(
    `INSERT INTO inventory_transactions (id, tx_number, timestamp, product_id, product_code, warehouse_id, source_location_id, destination_location_id, quantity, unit_cost, tx_type, ref_doc_type, ref_doc_number, user_id, user_name, reason, tx_group_id, direction, batch_id)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'LOCATION_MOVE', ?, ?, ?, ?, ?, ?, 'IN', ?)`
  ).run(
    `TX-${Date.now()}-I-${crypto.randomBytes(2).toString('hex')}`,
    txIn,
    now,
    prod.id,
    prod.code,
    destLoc.warehouse_id,
    sourceLoc.id,
    destLoc.id,
    quantity,
    prod.standard_cost || 0,
    refType,
    refNumber,
    user.id,
    user.name,
    comments || `Received ${quantity} units ${sourceLoc.code} -> ${destLoc.code}`,
    txGroupId,
    srcInv.batch_id || null
  );

  return { ok: true, sourceRemainingQty, destNewQty, isPartial, txGroupId };
}

/**
 * Execute or queue a validated location-to-location movement (supports partial quantities & approval mode).
 */
export function executeLocationMove(params: ExecuteLocationMoveParams):
  | {
      ok: true;
      id: string;
      movementNumber: string;
      status: string;
      sourceLocationCode: string;
      destLocationCode: string;
      sourceRemainingQty?: number;
      destNewQty?: number;
      idempotentReplay?: boolean;
    }
  | { ok: false; code: number; error: string } {
  const qty = parseInt(String(params.quantity || 0), 10);
  if (!params.productId || !params.sourceLocationId || !params.destLocationId || Number.isNaN(qty) || qty <= 0) {
    return { ok: false, code: 400, error: 'productId, sourceLocationId, destLocationId, and positive quantity are required.' };
  }

  const idemKey = params.idempotencyKey ? String(params.idempotencyKey).trim() : null;
  if (idemKey) {
    const existing = db
      .prepare('SELECT id, movement_number, movement_status, source_location_code, dest_location_code FROM location_movements WHERE idempotency_key = ? LIMIT 1')
      .get(idemKey) as Record<string, any> | undefined;
    if (existing) {
      return {
        ok: true,
        id: String(existing.id),
        movementNumber: String(existing.movement_number),
        status: String(existing.movement_status),
        sourceLocationCode: String(existing.source_location_code || ''),
        destLocationCode: String(existing.dest_location_code || ''),
        idempotentReplay: true,
      };
    }
  }

  return withTransaction(() => {
    const sourceLoc = getLocationByIdOrCode(params.sourceLocationId);
    const destLoc = getLocationByIdOrCode(params.destLocationId);
    if (!sourceLoc) return { ok: false as const, code: 404, error: 'Source location not found.' };
    if (!destLoc) return { ok: false as const, code: 404, error: 'Destination location not found.' };

    // Warehouse RBAC isolation checks
    const canSrc =
      canAccessWarehouse(params.user, String(sourceLoc.warehouse_id), 'stock') ||
      canAccessWarehouse(params.user, String(sourceLoc.warehouse_id), 'pick');
    const canDst =
      canAccessWarehouse(params.user, String(destLoc.warehouse_id), 'stock') ||
      canAccessWarehouse(params.user, String(destLoc.warehouse_id), 'pick');

    if (!canSrc) {
      return {
        ok: false as const,
        code: 403,
        error: `Access denied: You are not authorized to move stock from warehouse ${sourceLoc.warehouse_id}.`,
      };
    }
    if (!canDst) {
      return {
        ok: false as const,
        code: 403,
        error: `Access denied: Destination location ${destLoc.code} belongs to unauthorized warehouse ${destLoc.warehouse_id}.`,
      };
    }

    if (String(sourceLoc.warehouse_id) !== String(destLoc.warehouse_id) && !hasPermission(params.user, 'transfers.approve')) {
      return {
        ok: false as const,
        code: 403,
        error: 'Cross-warehouse direct stock movements require transfers.approve permission or an approved Warehouse Transfer.',
      };
    }

    const now = new Date().toISOString().replace('T', ' ').substring(0, 19);
    const pendingMode = Boolean(params.requireApproval);

    // Pre-validate active/non-frozen, stock availability & capacity even for Pending requests
    if (Number(sourceLoc.is_active) === 0 || Number(sourceLoc.is_blocked) === 1 || Number(sourceLoc.is_frozen) === 1) {
      return { ok: false as const, code: 422, error: `Source location ${sourceLoc.code} is inactive or frozen.` };
    }
    if (Number(destLoc.is_active) === 0 || Number(destLoc.is_blocked) === 1 || Number(destLoc.is_frozen) === 1) {
      return { ok: false as const, code: 422, error: `Destination location ${destLoc.code} is inactive or frozen.` };
    }
    if (String(sourceLoc.id) === String(destLoc.id)) {
      return { ok: false as const, code: 422, error: 'Source and destination locations must be different.' };
    }

    const srcInv = db
      .prepare('SELECT * FROM inventory WHERE product_id = ? AND warehouse_id = ? AND location_id = ?')
      .get(params.productId, sourceLoc.warehouse_id, sourceLoc.id) as Record<string, any> | undefined;
    const avail = srcInv
      ? Number(srcInv.physical_qty) - Number(srcInv.reserved_qty) - Number(srcInv.blocked_qty) - Number(srcInv.damaged_qty)
      : 0;
    if (!srcInv || qty > avail) {
      return {
        ok: false as const,
        code: 422,
        error: `Insufficient available stock in ${sourceLoc.code}: requested ${qty}, available ${avail}.`,
      };
    }

    const maxCap = Number(destLoc.max_capacity || 10000);
    const currentDestUnits = (
      db.prepare('SELECT COALESCE(SUM(physical_qty), 0) AS total_units FROM inventory WHERE location_id = ?').get(destLoc.id) as {
        total_units: number;
      }
    ).total_units;
    if (maxCap > 0 && currentDestUnits + qty > maxCap) {
      return {
        ok: false as const,
        code: 422,
        error: `Destination location ${destLoc.code} capacity exceeded (${currentDestUnits + qty} / ${maxCap}).`,
      };
    }

    const isPartial = qty < Number(srcInv.physical_qty);
    const movType = isPartial ? 'PARTIAL_MOVE' : 'BIN_MOVE';

    if (pendingMode) {
      // Pending movements MUST NOT mutate available inventory until approved & posted!
      const rec = recordLocationMovement({
        productId: params.productId,
        quantity: qty,
        sourceWarehouseId: String(sourceLoc.warehouse_id),
        sourceLocationId: String(sourceLoc.id),
        sourceLocationCode: String(sourceLoc.code),
        destWarehouseId: String(destLoc.warehouse_id),
        destLocationId: String(destLoc.id),
        destLocationCode: String(destLoc.code),
        movementType: movType,
        referenceType: params.referenceType || 'MOVE',
        referenceNumber: params.referenceNumber || `REQ-${Date.now().toString().slice(-6)}`,
        employee: { id: params.user.id, name: params.user.name },
        supervisor: null,
        approvalStatus: 'Pending',
        movementStatus: 'Pending',
        comments: params.comments || 'Pending supervisor approval',
        idempotencyKey: idemKey,
        timestampIso: now,
      });

      logAudit(
        params.user,
        'WMS',
        'REQUEST_LOCATION_MOVE',
        'LocationMovement',
        rec.id,
        rec.movementNumber,
        `Queued Pending move (${qty} units) ${sourceLoc.code} -> ${destLoc.code}`,
        params.ip
      );

      return {
        ok: true as const,
        id: rec.id,
        movementNumber: rec.movementNumber,
        status: 'Pending',
        sourceLocationCode: String(sourceLoc.code),
        destLocationCode: String(destLoc.code),
      };
    }

    // Immediate atomic posting
    const refNumber = params.referenceNumber || nextSequenceCode('location_movements', 'movement_number', 'MOV-2026-', 4);
    const applied = validateAndApplyPhysicalMove({
      productId: params.productId,
      sourceLoc,
      destLoc,
      quantity: qty,
      refType: params.referenceType || 'MOVE',
      refNumber,
      comments: params.comments || '',
      user: params.user,
      now,
    });
    if (!applied.ok) return applied;

    const rec = recordLocationMovement({
      productId: params.productId,
      quantity: qty,
      sourceWarehouseId: String(sourceLoc.warehouse_id),
      sourceLocationId: String(sourceLoc.id),
      sourceLocationCode: String(sourceLoc.code),
      destWarehouseId: String(destLoc.warehouse_id),
      destLocationId: String(destLoc.id),
      destLocationCode: String(destLoc.code),
      movementType: movType,
      referenceType: params.referenceType || 'MOVE',
      referenceNumber: params.referenceNumber || refNumber,
      employee: { id: params.user.id, name: params.user.name },
      supervisor: { id: params.user.id, name: params.user.name },
      approvalStatus: 'Approved',
      movementStatus: 'Posted',
      comments: params.comments || `Moved ${qty} units ${sourceLoc.code} -> ${destLoc.code}`,
      idempotencyKey: idemKey,
      timestampIso: now,
    });

    logAudit(
      params.user,
      'WMS',
      'POST_LOCATION_MOVE',
      'LocationMovement',
      rec.id,
      rec.movementNumber,
      `Posted ${movType} (${qty} units) ${sourceLoc.code} -> ${destLoc.code}`,
      params.ip
    );

    return {
      ok: true as const,
      id: rec.id,
      movementNumber: rec.movementNumber,
      status: 'Posted',
      sourceLocationCode: String(sourceLoc.code),
      destLocationCode: String(destLoc.code),
      sourceRemainingQty: applied.sourceRemainingQty,
      destNewQty: applied.destNewQty,
    };
  });
}

export function approvePendingLocationMovement(
  movementId: string,
  supervisor: AuthUser,
  comments?: string,
  ip?: string
):
  | { ok: true; movementNumber: string; sourceRemainingQty: number; destNewQty: number }
  | { ok: false; code: number; error: string } {
  return withTransaction(() => {
    const mov = db.prepare('SELECT * FROM location_movements WHERE id = ? OR movement_number = ?').get(movementId, movementId) as
      | Record<string, any>
      | undefined;
    if (!mov) return { ok: false as const, code: 404, error: 'Location movement not found.' };
    if (mov.movement_status !== 'Pending') {
      return { ok: false as const, code: 422, error: `Movement ${mov.movement_number} is already ${mov.movement_status}.` };
    }

    const sourceLoc = getLocationByIdOrCode(mov.source_location_id);
    const destLoc = getLocationByIdOrCode(mov.dest_location_id);
    if (!sourceLoc || !destLoc) {
      return { ok: false as const, code: 422, error: 'Source or destination location no longer exists.' };
    }

    const now = new Date().toISOString().replace('T', ' ').substring(0, 19);
    const applied = validateAndApplyPhysicalMove({
      productId: String(mov.product_id),
      sourceLoc,
      destLoc,
      quantity: Number(mov.quantity),
      refType: String(mov.reference_type || 'MOVE'),
      refNumber: String(mov.movement_number),
      comments: comments || String(mov.comments || ''),
      user: supervisor,
      now,
    });
    if (!applied.ok) return applied;

    db.prepare(
      `UPDATE location_movements
       SET approval_status = 'Approved', movement_status = 'Posted',
           supervisor_id = ?, supervisor_name = ?,
           comments = COALESCE(NULLIF(?, ''), comments)
       WHERE id = ?`
    ).run(supervisor.id, supervisor.name, comments || '', mov.id);

    logAudit(
      supervisor,
      'WMS',
      'APPROVE_LOCATION_MOVE',
      'LocationMovement',
      String(mov.id),
      String(mov.movement_number),
      `Approved & posted ${mov.quantity} units ${sourceLoc.code} -> ${destLoc.code}`,
      ip
    );

    return {
      ok: true as const,
      movementNumber: String(mov.movement_number),
      sourceRemainingQty: applied.sourceRemainingQty,
      destNewQty: applied.destNewQty,
    };
  });
}

export function rejectOrCancelPendingMovement(
  movementId: string,
  user: AuthUser,
  nextStatus: 'Rejected' | 'Cancelled',
  reason: string,
  ip?: string
): { ok: true; movementNumber: string; status: string } | { ok: false; code: number; error: string } {
  return withTransaction(() => {
    const mov = db.prepare('SELECT * FROM location_movements WHERE id = ? OR movement_number = ?').get(movementId, movementId) as
      | Record<string, any>
      | undefined;
    if (!mov) return { ok: false as const, code: 404, error: 'Location movement not found.' };
    if (mov.movement_status !== 'Pending') {
      return { ok: false as const, code: 422, error: `Only Pending movements can be ${nextStatus.toLowerCase()} (current: ${mov.movement_status}).` };
    }

    db.prepare(
      `UPDATE location_movements
       SET approval_status = ?, movement_status = ?, supervisor_id = ?, supervisor_name = ?, comments = ?
       WHERE id = ?`
    ).run(nextStatus, nextStatus, user.id, user.name, reason || `${nextStatus} by ${user.name}`, mov.id);

    logAudit(
      user,
      'WMS',
      `${nextStatus.toUpperCase()}_LOCATION_MOVE`,
      'LocationMovement',
      String(mov.id),
      String(mov.movement_number),
      `${nextStatus}: ${reason || 'No reason provided'}`,
      ip
    );

    return { ok: true as const, movementNumber: String(mov.movement_number), status: nextStatus };
  });
}
