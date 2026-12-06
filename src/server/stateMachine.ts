/**
 * APT ERP + WMS — Strict Sales Order State Machine
 * Prevents invalid stage jumps, enforces preconditions, records transition history,
 * and checks optimistic version locks against concurrent updates.
 */

import crypto from 'node:crypto';
import { db } from './db';
import { AuthUser, hasPermission } from './rbac';

export const ORDER_STATES = [
  'Draft',
  'Pending Review',
  'Approved',
  'On Hold',
  'Allocated',
  'Picking Pending',
  'Picking In Progress',
  'Partially Picked',
  'Picked',
  'Packing In Progress',
  'Packing Exception',
  'Packed',
  'Ready to Ship',
  'Shipped',
  'Partially Delivered',
  'Delivered',
  'Returned',
  'Cancelled',
  'Closed',
] as const;

export type OrderState = (typeof ORDER_STATES)[number];

interface TransitionRule {
  from: OrderState[];
  permission: string;
}

const TRANSITION_MAP: Record<OrderState, TransitionRule> = {
  Draft: { from: [], permission: 'orders.write' },
  'Pending Review': { from: ['Draft', 'On Hold'], permission: 'orders.write' },
  Approved: { from: ['Pending Review', 'On Hold'], permission: 'operations.review' },
  'On Hold': { from: ['Pending Review', 'Approved', 'Allocated'], permission: 'operations.review' },
  Allocated: { from: ['Approved', 'On Hold'], permission: 'allocation.execute' },
  'Picking Pending': { from: ['Allocated'], permission: 'picking.execute' },
  'Picking In Progress': { from: ['Allocated', 'Picking Pending', 'Partially Picked'], permission: 'picking.execute' },
  'Partially Picked': { from: ['Picking In Progress'], permission: 'picking.execute' },
  Picked: { from: ['Picking In Progress', 'Partially Picked'], permission: 'picking.execute' },
  'Packing In Progress': { from: ['Picked', 'Partially Picked', 'Packing Exception'], permission: 'packing.execute' },
  'Packing Exception': { from: ['Packing In Progress'], permission: 'packing.execute' },
  Packed: { from: ['Packing In Progress', 'Packing Exception'], permission: 'packing.execute' },
  'Ready to Ship': { from: ['Packed', 'Packing In Progress'], permission: 'packing.execute' },
  Shipped: { from: ['Ready to Ship', 'Packed'], permission: 'shipping.execute' },
  'Partially Delivered': { from: ['Shipped'], permission: 'delivery.confirm' },
  Delivered: { from: ['Shipped', 'Partially Delivered'], permission: 'delivery.confirm' },
  Returned: { from: ['Shipped', 'Partially Delivered', 'Delivered'], permission: 'returns.execute' },
  Cancelled: { from: ['Draft', 'Pending Review', 'Approved', 'On Hold', 'Allocated'], permission: 'orders.cancel' },
  Closed: { from: ['Delivered', 'Returned', 'Cancelled'], permission: 'finance.write' },
};

function deriveSubStatuses(
  toStatus: OrderState,
  current: { picking_status: string; packing_status: string; shipping_status: string },
  isReversal?: boolean
): { pickingStatus: string; packingStatus: string; shippingStatus: string } {
  let pickingStatus = current.picking_status || 'Not Picked';
  let packingStatus = current.packing_status || 'Not Packed';
  let shippingStatus = current.shipping_status || 'Not Shipped';

  if (isReversal && toStatus === 'Picking Pending') {
    pickingStatus = 'Picking Reversed';
  } else {
    switch (toStatus) {
      case 'Draft':
      case 'Pending Review':
      case 'Approved':
      case 'Allocated':
        pickingStatus = 'Not Picked';
        packingStatus = 'Not Packed';
        shippingStatus = 'Not Shipped';
        break;
      case 'Picking Pending':
        pickingStatus = isReversal ? 'Picking Reversed' : 'Picking Pending';
        break;
      case 'Picking In Progress':
        pickingStatus = 'Picking In Progress';
        break;
      case 'Partially Picked':
        pickingStatus = 'Partially Picked';
        break;
      case 'Picked':
        pickingStatus = 'Fully Picked';
        break;
      case 'Packing In Progress':
        packingStatus = 'Packing In Progress';
        break;
      case 'Packing Exception':
        packingStatus = 'Packing Exception';
        break;
      case 'Packed':
        packingStatus = 'Packed';
        break;
      case 'Ready to Ship':
        packingStatus = 'Packed';
        shippingStatus = 'Ready to Ship';
        break;
      case 'Shipped':
        shippingStatus = 'Shipped';
        break;
      case 'Partially Delivered':
        shippingStatus = 'Partially Delivered';
        break;
      case 'Delivered':
        shippingStatus = 'Delivered';
        break;
      case 'Returned':
        shippingStatus = 'Returned';
        break;
      case 'Cancelled':
        pickingStatus = 'Picking Blocked';
        packingStatus = 'Cancelled';
        shippingStatus = 'Cancelled';
        break;
      default:
        break;
    }
  }
  return { pickingStatus, packingStatus, shippingStatus };
}

export function validateAndTransitionOrder(params: {
  orderId: string;
  toStatus: OrderState;
  user: AuthUser;
  expectedVersion?: number;
  reason?: string;
  isReversal?: boolean;
}): { ok: true; fromStatus: string; newVersion: number } | { ok: false; code: number; error: string } {
  const { orderId, toStatus, user, expectedVersion, reason, isReversal } = params;

  const order = db
    .prepare(
      `SELECT id, order_number, status, version, picking_status, packing_status, shipping_status, delivery_date
       FROM sales_orders WHERE id = ? AND deleted_at IS NULL`
    )
    .get(orderId) as
    | {
        id: string;
        order_number: string;
        status: OrderState;
        version: number;
        picking_status: string;
        packing_status: string;
        shipping_status: string;
        delivery_date: string | null;
      }
    | undefined;

  if (!order) {
    return { ok: false, code: 404, error: 'Sales order not found' };
  }

  if (expectedVersion !== undefined && order.version !== expectedVersion) {
    return {
      ok: false,
      code: 409,
      error: `Concurrency conflict: Order ${order.order_number} was modified by another user (Expected v${expectedVersion}, current v${order.version}). Refresh and retry.`,
    };
  }

  const rule = TRANSITION_MAP[toStatus];
  if (!rule) {
    return { ok: false, code: 400, error: `Unknown target status: ${toStatus}` };
  }

  const allowedReversal =
    Boolean(isReversal) &&
    ['Picked', 'Partially Picked', 'Picking In Progress'].includes(order.status) &&
    ['Picking Pending', 'Picking In Progress', 'Partially Picked'].includes(toStatus);

  if (order.status !== toStatus && !rule.from.includes(order.status) && !allowedReversal) {
    return {
      ok: false,
      code: 422,
      error: `Invalid state transition: Cannot move ${order.order_number} directly from "${order.status}" to "${toStatus}".`,
    };
  }

  const requiredPerm = allowedReversal ? 'picking.supervise' : rule.permission;
  if (!hasPermission(user, requiredPerm)) {
    return {
      ok: false,
      code: 403,
      error: `Permission denied: Transition to "${toStatus}" requires "${requiredPerm}".`,
    };
  }

  // Domain Preconditions
  if (toStatus === 'Delivered') {
    const pod = db.prepare('SELECT id FROM delivery_confirmations WHERE sales_order_id = ?').get(orderId);
    if (!pod) {
      return {
        ok: false,
        code: 422,
        error: 'Cannot transition to Delivered without a recorded Proof of Delivery (POD) document.',
      };
    }
  }

  if (toStatus === 'Closed') {
    const activeRes = db
      .prepare("SELECT COUNT(*) AS cnt FROM inventory_reservations WHERE sales_order_id = ? AND status = 'Active'")
      .get(orderId) as { cnt: number };
    if (activeRes.cnt > 0) {
      return {
        ok: false,
        code: 422,
        error: 'Cannot Close order while active inventory reservations still exist.',
      };
    }
  }

  const now = new Date().toISOString().replace('T', ' ').substring(0, 19);
  const newVersion = order.version + 1;
  const sub = deriveSubStatuses(toStatus, order, isReversal);
  const nextDeliveryDate =
    toStatus === 'Delivered' || toStatus === 'Partially Delivered' ? now : order.delivery_date;

  db.prepare(
    `UPDATE sales_orders
     SET status = ?, picking_status = ?, packing_status = ?, shipping_status = ?,
         delivery_date = ?, last_action = ?, last_action_at = ?, version = ?, updated_at = ?
     WHERE id = ?`
  ).run(
    toStatus,
    sub.pickingStatus,
    sub.packingStatus,
    sub.shippingStatus,
    nextDeliveryDate,
    reason || `Status -> ${toStatus}`,
    now,
    newVersion,
    now,
    orderId
  );

  db.prepare(
    `INSERT INTO order_status_history (id, sales_order_id, from_status, to_status, changed_by_id, changed_by_name, changed_at, reason)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    `OSH-${Date.now()}-${crypto.randomBytes(2).toString('hex')}`,
    orderId,
    order.status,
    toStatus,
    user.id,
    user.name,
    now,
    reason || `Transitioned to ${toStatus}`
  );

  return { ok: true, fromStatus: order.status, newVersion };
}
