export type Language = 'en' | 'ar';

export type NavModule =
  | 'invoices_all'
  | 'dashboard'
  | 'sales'
  | 'crm'
  | 'products'
  | 'operations'
  | 'inventory'
  | 'wms'
  | 'warehouses_workspace'
  | 'transfers'
  | 'picking'
  | 'packing'
  | 'shipping'
  | 'delivery'
  | 'returns'
  | 'purchasing'
  | 'finance'
  | 'reports'
  | 'admin'
  | 'settings';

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
  warehouseAccess?: WarehousePermission[];
}

export interface ApiListResponse<T> {
  total: number;
  page: number;
  pageSize: number;
  items: T[];
}
