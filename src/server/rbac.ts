/**
 * APT ERP + WMS — Server-Side RBAC, Warehouse Authorization & Financial Redaction Engine
 * Enforces department, permission, and per-warehouse operational boundaries on every API route.
 * Strictly strips all financial values from Warehouse, Packing, and Shipping responses.
 */

import { db } from './db';

export interface WarehousePermission {
  warehouseId: string;
  warehouseCode: string;
  warehouseName: string;
  warehouseNameAr: string;
  canView: boolean;
  canPick: boolean;
  canPack: boolean;
  canManageStock: boolean;
  canSupervise: boolean;
  isDefault: boolean;
}

export interface AuthUser {
  id: string;
  name: string;
  nameAr: string;
  email: string;
  roleId: string;
  roleName: string;
  departmentId: string;
  departmentCode: string;
  departmentName: string;
  defaultWarehouseId: string | null;
  permissions: string[];
  warehouseAccess: WarehousePermission[];
}

export function loadUserWithPermissions(userId: string): AuthUser | null {
  const row = db
    .prepare(
      `SELECT u.id, u.name, u.name_ar, u.email, u.role_id, r.name AS role_name,
              u.department_id, d.code AS dept_code, d.name AS dept_name, u.default_warehouse_id
       FROM users u
       JOIN roles r ON r.id = u.role_id
       JOIN departments d ON d.id = u.department_id
       WHERE u.id = ? AND u.is_active = 1`
    )
    .get(userId) as
    | {
        id: string;
        name: string;
        name_ar: string;
        email: string;
        role_id: string;
        role_name: string;
        department_id: string;
        dept_code: string;
        dept_name: string;
        default_warehouse_id: string | null;
      }
    | undefined;

  if (!row) return null;

  const permRows = db
    .prepare('SELECT permission_code FROM role_permissions WHERE role_id = ?')
    .all(row.role_id) as Array<{ permission_code: string }>;

  const whRows = db
    .prepare(
      `SELECT w.id AS warehouse_id, w.code AS warehouse_code, w.name AS warehouse_name, w.name_ar AS warehouse_name_ar,
              COALESCE(wu.can_view, 0) AS can_view,
              COALESCE(wu.can_pick, 0) AS can_pick,
              COALESCE(wu.can_pack, 0) AS can_pack,
              COALESCE(wu.can_manage_stock, 0) AS can_manage_stock,
              COALESCE(wu.can_supervise, 0) AS can_supervise,
              COALESCE(wu.is_default, 0) AS is_default
       FROM warehouses w
       LEFT JOIN warehouse_users wu ON wu.warehouse_id = w.id AND wu.user_id = ?
       WHERE w.is_active = 1
       ORDER BY w.code`
    )
    .all(row.id) as Array<Record<string, any>>;

  const isSuperAdmin = row.role_id === 'ROLE-ADMIN' || row.role_id === 'ROLE-GM';
  const warehouseAccess: WarehousePermission[] = whRows.map((w) => ({
    warehouseId: String(w.warehouse_id),
    warehouseCode: String(w.warehouse_code),
    warehouseName: String(w.warehouse_name),
    warehouseNameAr: String(w.warehouse_name_ar),
    canView: isSuperAdmin || Number(w.can_view) === 1,
    canPick: isSuperAdmin || Number(w.can_pick) === 1,
    canPack: isSuperAdmin || Number(w.can_pack) === 1,
    canManageStock: isSuperAdmin || Number(w.can_manage_stock) === 1,
    canSupervise: isSuperAdmin || Number(w.can_supervise) === 1,
    isDefault: Number(w.is_default) === 1 || w.warehouse_id === row.default_warehouse_id,
  }));

  return {
    id: row.id,
    name: row.name,
    nameAr: row.name_ar,
    email: row.email,
    roleId: row.role_id,
    roleName: row.role_name,
    departmentId: row.department_id,
    departmentCode: row.dept_code,
    departmentName: row.dept_name,
    defaultWarehouseId: row.default_warehouse_id,
    permissions: permRows.map((p) => p.permission_code),
    warehouseAccess,
  };
}

export function hasPermission(user: AuthUser | null, code: string): boolean {
  if (!user) return false;
  return user.permissions.includes(code);
}

export type WarehouseAction = 'view' | 'pick' | 'pack' | 'stock' | 'supervise';

/**
 * Warehouse-scoped access control.
 * Distinguishes viewing warehouse data vs executing picks/packs/stock adjustments inside a specific warehouse.
 */
export function canAccessWarehouse(user: AuthUser | null, warehouseId: string, action: WarehouseAction = 'view'): boolean {
  if (!user || !warehouseId) return false;
  if (user.roleId === 'ROLE-ADMIN' || user.roleId === 'ROLE-GM') return true;
  const entry = user.warehouseAccess.find((w) => w.warehouseId === warehouseId);
  if (!entry) return false;
  switch (action) {
    case 'view':
      return entry.canView;
    case 'pick':
      return entry.canPick && user.permissions.includes('picking.execute');
    case 'pack':
      return entry.canPack && user.permissions.includes('packing.execute');
    case 'stock':
      return entry.canManageStock && user.permissions.includes('warehouse.write');
    case 'supervise':
      return entry.canSupervise || user.permissions.includes('picking.supervise');
    default:
      return false;
  }
}

export function getViewableWarehouseIds(user: AuthUser | null): string[] {
  if (!user) return [];
  if (user.roleId === 'ROLE-ADMIN' || user.roleId === 'ROLE-GM') {
    return user.warehouseAccess.map((w) => w.warehouseId);
  }
  return user.warehouseAccess.filter((w) => w.canView).map((w) => w.warehouseId);
}

/**
 * Financial visibility policy:
 * Warehouse, Packing, Shipping floor teams NEVER receive monetary amounts.
 */
export function canViewFinancialAmounts(user: AuthUser | null): boolean {
  if (!user) return false;
  const restrictedDepts = ['Warehouse', 'Packing', 'Shipping'];
  if (restrictedDepts.includes(user.departmentCode)) {
    return false;
  }
  return (
    user.permissions.includes('finance.read') ||
    user.permissions.includes('reports.finance') ||
    user.departmentCode === 'Sales' ||
    user.departmentCode === 'Administration' ||
    user.departmentCode === 'Management'
  );
}

export function canViewFinanceReports(user: AuthUser | null): boolean {
  if (!user) return false;
  return (
    user.permissions.includes('reports.finance') ||
    user.departmentCode === 'Finance' ||
    user.departmentCode === 'Management' ||
    user.departmentCode === 'Administration'
  );
}

const FINANCIAL_KEYS = new Set([
  'unit_price',
  'unitPrice',
  'line_total',
  'lineTotal',
  'subtotal',
  'tax_amount',
  'taxAmount',
  'discount_amount',
  'discountAmount',
  'total_amount',
  'totalAmount',
  'paid_amount',
  'paidAmount',
  'standard_cost',
  'standardCost',
  'selling_price',
  'sellingPrice',
  'unit_cost',
  'unitCost',
  'credit_limit',
  'creditLimit',
  'current_balance',
  'currentBalance',
  'credit_amount',
  'creditAmount',
  'balance',
  'debit',
  'credit',
  'total_debit',
  'total_credit',
  'inventoryValue',
  'inventory_value',
  'stock_valuation',
  'stockValuation',
  'po_amount',
  'grn_amount',
  'invoice_amount',
  'variance_amount',
]);

/**
 * Deeply removes financial numbers from API payloads when user belongs to Warehouse/Packing/Shipping.
 */
export function redactFinancialsForUser<T>(payload: T, user: AuthUser | null): T {
  if (canViewFinancialAmounts(user)) return payload;

  const walk = (val: unknown): unknown => {
    if (Array.isArray(val)) return val.map(walk);
    if (val && typeof val === 'object') {
      const out: Record<string, unknown> = {};
      for (const [k, v] of Object.entries(val as Record<string, unknown>)) {
        if (FINANCIAL_KEYS.has(k)) {
          out[k] = null;
        } else {
          out[k] = walk(v);
        }
      }
      return out;
    }
    return val;
  };

  return walk(payload) as T;
}
