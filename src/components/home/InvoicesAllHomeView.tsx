import React, { useEffect, useMemo, useState } from 'react';
import {
  Bookmark,
  CheckSquare,
  ChevronDown,
  ChevronUp,
  ClipboardList,
  Columns,
  Download,
  Eye,
  Filter,
  Plus,
  Printer,
  RefreshCw,
  RotateCcw,
  ShieldAlert,
  Trash2,
  X,
} from 'lucide-react';
import { apiRequest, exportRowsToCsv } from '../../services/api';
import { useTranslation } from '../../services/i18n';
import { AuthUser, Language, NavModule } from '../../types';
import { FinancialCell } from '../ui/FinancialCell';
import { PaginationBar } from '../ui/PaginationBar';
import { StatusIndicator } from '../ui/StatusIndicator';

interface InvoicesAllHomeViewProps {
  user: AuthUser;
  lang: Language;
  activeWarehouseId: string;
  globalSearch: string;
  onNavigate: (mod: NavModule) => void;
  onInspectOrder: (orderId: string) => void;
  onPrintOrder: (refs: string | string[], docType: string, titleHint?: string) => void;
}

interface HomeResponse {
  kpis: {
    totalInvoices: number;
    totalOrders: number;
    pendingPicking: number;
    pickingInProgress: number;
    pickedOrders: number;
    packingOrders: number;
    readyToShip: number;
    shipped: number;
    delivered: number;
    exceptions: number;
  };
  warehouseReceiving: Array<Record<string, unknown>>;
  customerHandover: Array<Record<string, unknown>>;
  shippingCompanies: Array<Record<string, unknown>>;
}

interface FilterState {
  salesOrderNumber: string;
  invoiceNumber: string;
  customerName: string;
  itemQuery: string;
  warehouseId: string;
  invoiceDateFrom: string;
  invoiceDateTo: string;
  confirmDateFrom: string;
  confirmDateTo: string;
  deliveryDateFrom: string;
  deliveryDateTo: string;
  createdDateFrom: string;
  createdDateTo: string;
  invoiceWeekday: string;
  holidayFilter: string;
  deliveryMethod: string;
  pickingStatus: string;
  packingStatus: string;
  shippingStatus: string;
  assignedUser: string;
  warehouseResponsible: string;
  qtyState: string;
  hasRemainingQty: boolean;
  notYetPicked: boolean;
  orderStatus: string;
}

const DEFAULT_FILTERS: FilterState = {
  salesOrderNumber: '',
  invoiceNumber: '',
  customerName: '',
  itemQuery: '',
  warehouseId: 'ALL',
  invoiceDateFrom: '',
  invoiceDateTo: '',
  confirmDateFrom: '',
  confirmDateTo: '',
  deliveryDateFrom: '',
  deliveryDateTo: '',
  createdDateFrom: '',
  createdDateTo: '',
  invoiceWeekday: 'ALL',
  holidayFilter: 'ALL',
  deliveryMethod: 'ALL',
  pickingStatus: 'ALL',
  packingStatus: 'ALL',
  shippingStatus: 'ALL',
  assignedUser: 'ALL',
  warehouseResponsible: 'ALL',
  qtyState: 'ALL',
  hasRemainingQty: false,
  notYetPicked: false,
  orderStatus: 'ALL',
};

interface ColumnDef {
  id: string;
  en: string;
  ar: string;
  defaultVisible: boolean;
  financeOnly?: boolean;
}

const CONTROL_CENTER_COLUMNS: ColumnDef[] = [
  { id: 'order_number', en: 'Sales Order #', ar: 'رقم الطلب', defaultVisible: true },
  { id: 'invoice_number', en: 'Invoice #', ar: 'رقم الفاتورة', defaultVisible: true },
  { id: 'customer', en: 'Customer', ar: 'العميل', defaultVisible: true },
  { id: 'warehouses', en: 'Warehouse(s)', ar: 'المستودع', defaultVisible: true },
  { id: 'status', en: 'Order Status', ar: 'حالة الطلب', defaultVisible: true },
  { id: 'picking_status', en: 'Picking Status', ar: 'حالة التجهيز', defaultVisible: true },
  { id: 'packing_status', en: 'Packing Status', ar: 'حالة التعبئة', defaultVisible: true },
  { id: 'shipping_status', en: 'Shipping Status', ar: 'حالة الشحن', defaultVisible: true },
  { id: 'qty_progress', en: 'Ordered / Picked / Rem', ar: 'مطلوب / مجهز / متبقي', defaultVisible: true },
  { id: 'delivery_method', en: 'Delivery Method', ar: 'طريقة التسليم', defaultVisible: false },
  { id: 'assigned_user', en: 'Assigned User', ar: 'المسؤول المعين', defaultVisible: true },
  { id: 'wh_responsible', en: 'WH Responsible', ar: 'مسؤول المستودع', defaultVisible: false },
  { id: 'calendar_flag', en: 'Weekday / Holiday', ar: 'اليوم / العطلة', defaultVisible: true },
  { id: 'order_date', en: 'Created Date', ar: 'تاريخ الإنشاء', defaultVisible: false },
  { id: 'confirm_date', en: 'Confirm Date', ar: 'تاريخ التأكيد', defaultVisible: false },
  { id: 'delivery_date', en: 'Delivery Date', ar: 'تاريخ التسليم', defaultVisible: false },
  { id: 'total_amount', en: 'Total', ar: 'الإجمالي', defaultVisible: true, financeOnly: true },
];

export const InvoicesAllHomeView: React.FC<InvoicesAllHomeViewProps> = ({
  user,
  lang,
  activeWarehouseId,
  globalSearch,
  onNavigate,
  onInspectOrder,
  onPrintOrder,
}) => {
  const t = useTranslation(lang);
  const [subTab, setSubTab] = useState<'control_center' | 'queues'>('control_center');
  const [homeData, setHomeData] = useState<HomeResponse | null>(null);

  // Control Center Data
  const [orders, setOrders] = useState<Array<Record<string, any>>>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [pageSize] = useState(25);
  const [sortBy, setSortBy] = useState('order_date');
  const [sortDir, setSortDir] = useState<'ASC' | 'DESC'>('DESC');
  const [summary, setSummary] = useState({
    totalMatching: 0,
    notYetPickedCount: 0,
    partialPickedCount: 0,
    withRemainingQtyCount: 0,
    holidayOrNonWorkingCount: 0,
  });
  const [refUsers, setRefUsers] = useState<Array<{ id: string; name: string; name_ar: string }>>([]);
  const [refWarehouses, setRefWarehouses] = useState<Array<{ id: string; code: string; name: string; name_ar: string }>>([]);

  // Filters & Saved Views
  const [filters, setFilters] = useState<FilterState>(DEFAULT_FILTERS);
  const [showExtendedFilters, setShowExtendedFilters] = useState(false);
  const [savedFilters, setSavedFilters] = useState<Array<{ id: string; name: string; filter_json: string }>>([]);
  const [newFilterName, setNewFilterName] = useState('');

  // Columns Preferences
  const [visibleColumns, setVisibleColumns] = useState<string[]>(
    CONTROL_CENTER_COLUMNS.filter((c) => c.defaultVisible).map((c) => c.id)
  );
  const [showColumnMenu, setShowColumnMenu] = useState(false);

  // Multi-row Selection & Bulk Actions
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [bulkDocType, setBulkDocType] = useState('sales_order');
  const [bulkAssignUserId, setBulkAssignUserId] = useState('');
  const [bulkValidationModal, setBulkValidationModal] = useState<{
    action: string;
    label: string;
    eligible: Array<{ orderId: string; orderNumber: string }>;
    blocked: Array<{ orderId: string; orderNumber: string; reason: string }>;
  } | null>(null);
  const [bulkBanner, setBulkBanner] = useState<{ ok: boolean; text: string } | null>(null);

  const [loading, setLoading] = useState(true);
  const [queueStatusFilter, setQueueStatusFilter] = useState('All');

  const canViewFinance =
    !['Warehouse', 'Packing', 'Shipping'].includes(user.departmentCode) &&
    (user.permissions.includes('finance.read') ||
      user.departmentCode === 'Sales' ||
      user.departmentCode === 'Administration' ||
      user.departmentCode === 'Management');

  const activeFilterCount = useMemo(() => {
    let cnt = 0;
    (Object.keys(DEFAULT_FILTERS) as Array<keyof FilterState>).forEach((k) => {
      if (filters[k] !== DEFAULT_FILTERS[k]) cnt++;
    });
    return cnt;
  }, [filters]);

  const loadColumnPreferences = async () => {
    try {
      const res = await apiRequest<{ columns: string[] | null }>('/preferences/table/orders_control_center');
      if (Array.isArray(res.columns) && res.columns.length > 0) {
        setVisibleColumns(res.columns);
      }
    } catch {
      // keep defaults
    }
  };

  const toggleColumn = async (colId: string) => {
    const next = visibleColumns.includes(colId)
      ? visibleColumns.filter((c) => c !== colId)
      : [...visibleColumns, colId];
    if (next.length === 0) return;
    setVisibleColumns(next);
    try {
      await apiRequest('/preferences/table/orders_control_center', {
        method: 'PUT',
        body: { columns: next },
      });
    } catch {
      // non-fatal
    }
  };

  const loadAll = async () => {
    setLoading(true);
    try {
      const effectiveWh = filters.warehouseId !== 'ALL' ? filters.warehouseId : activeWarehouseId || 'ALL';
      const qs = new URLSearchParams({
        page: String(page),
        pageSize: String(pageSize),
        sortBy,
        sortDir,
      });

      if (filters.salesOrderNumber.trim()) qs.set('salesOrderNumber', filters.salesOrderNumber.trim());
      if (filters.invoiceNumber.trim()) qs.set('invoiceNumber', filters.invoiceNumber.trim());
      if (filters.customerName.trim()) qs.set('customerName', filters.customerName.trim());
      if (filters.itemQuery.trim()) qs.set('itemQuery', filters.itemQuery.trim());
      if (effectiveWh && effectiveWh !== 'ALL') qs.set('warehouseId', effectiveWh);
      if (filters.invoiceDateFrom) qs.set('invoiceDateFrom', filters.invoiceDateFrom);
      if (filters.invoiceDateTo) qs.set('invoiceDateTo', filters.invoiceDateTo);
      if (filters.confirmDateFrom) qs.set('confirmDateFrom', filters.confirmDateFrom);
      if (filters.confirmDateTo) qs.set('confirmDateTo', filters.confirmDateTo);
      if (filters.deliveryDateFrom) qs.set('deliveryDateFrom', filters.deliveryDateFrom);
      if (filters.deliveryDateTo) qs.set('deliveryDateTo', filters.deliveryDateTo);
      if (filters.createdDateFrom) qs.set('createdDateFrom', filters.createdDateFrom);
      if (filters.createdDateTo) qs.set('createdDateTo', filters.createdDateTo);
      if (filters.invoiceWeekday !== 'ALL') qs.set('invoiceWeekday', filters.invoiceWeekday);
      if (filters.holidayFilter !== 'ALL') qs.set('holidayFilter', filters.holidayFilter);
      if (filters.deliveryMethod !== 'ALL') qs.set('deliveryMethod', filters.deliveryMethod);
      if (filters.pickingStatus !== 'ALL') qs.set('pickingStatus', filters.pickingStatus);
      if (filters.packingStatus !== 'ALL') qs.set('packingStatus', filters.packingStatus);
      if (filters.shippingStatus !== 'ALL') qs.set('shippingStatus', filters.shippingStatus);
      if (filters.assignedUser !== 'ALL') qs.set('assignedUser', filters.assignedUser);
      if (filters.warehouseResponsible !== 'ALL') qs.set('warehouseResponsible', filters.warehouseResponsible);
      if (filters.qtyState !== 'ALL') qs.set('qtyState', filters.qtyState);
      if (filters.hasRemainingQty) qs.set('hasRemainingQty', 'true');
      if (filters.notYetPicked) qs.set('notYetPicked', 'true');
      if (filters.orderStatus !== 'ALL') qs.set('orderStatus', filters.orderStatus);
      if (globalSearch.trim()) qs.set('search', globalSearch.trim());

      const homeQs = new URLSearchParams();
      if (activeWarehouseId) homeQs.set('warehouseId', activeWarehouseId);
      if (globalSearch.trim()) homeQs.set('search', globalSearch.trim());

      const [ccRes, homeRes, fltRes] = await Promise.all([
        apiRequest<{
          orders: Array<Record<string, any>>;
          total: number;
          summary: typeof summary;
          users: Array<{ id: string; name: string; name_ar: string }>;
          warehouses: Array<{ id: string; code: string; name: string; name_ar: string }>;
        }>(`/orders/control-center?${qs.toString()}`),
        apiRequest<HomeResponse>(`/home/invoices-all?${homeQs.toString()}`),
        apiRequest<{ filters: Array<{ id: string; name: string; filter_json: string }> }>('/saved-filters?page=orders_control_center'),
      ]);

      setOrders(ccRes.orders || []);
      setTotal(ccRes.total || 0);
      setSummary(
        ccRes.summary || {
          totalMatching: 0,
          notYetPickedCount: 0,
          partialPickedCount: 0,
          withRemainingQtyCount: 0,
          holidayOrNonWorkingCount: 0,
        }
      );
      setRefUsers(ccRes.users || []);
      if (!bulkAssignUserId && ccRes.users?.length) {
        setBulkAssignUserId(ccRes.users[0].id);
      }
      setRefWarehouses(ccRes.warehouses || []);
      setHomeData(homeRes);
      setSavedFilters(fltRes.filters || []);
    } catch {
      // non-fatal
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadColumnPreferences();
  }, []);

  useEffect(() => {
    loadAll();
  }, [activeWarehouseId, globalSearch, page, sortBy, sortDir, filters]);

  const updateFilter = <K extends keyof FilterState>(key: K, val: FilterState[K]) => {
    setPage(1);
    setFilters((prev) => ({ ...prev, [key]: val }));
  };

  const clearAllFilters = () => {
    setPage(1);
    setFilters(DEFAULT_FILTERS);
  };

  const handleSaveFilter = async () => {
    if (!newFilterName.trim()) return;
    await apiRequest('/saved-filters', {
      method: 'POST',
      body: { page: 'orders_control_center', name: newFilterName.trim(), filterJson: filters },
    });
    setNewFilterName('');
    loadAll();
  };

  const applySavedFilter = (fltJson: string) => {
    try {
      const parsed = JSON.parse(fltJson);
      setPage(1);
      setFilters({ ...DEFAULT_FILTERS, ...parsed });
    } catch {
      // ignore
    }
  };

  const deleteSavedFilter = async (id: string) => {
    await apiRequest(`/saved-filters/${id}`, { method: 'DELETE' });
    loadAll();
  };

  const toggleSort = (col: string) => {
    if (sortBy === col) {
      setSortDir((d) => (d === 'ASC' ? 'DESC' : 'ASC'));
    } else {
      setSortBy(col);
      setSortDir('DESC');
    }
  };

  const toggleRowSelection = (id: string) => {
    setSelectedIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  };

  const allVisibleSelected = orders.length > 0 && orders.every((o) => selectedIds.includes(String(o.id)));
  const toggleSelectAllVisible = () => {
    if (allVisibleSelected) {
      const visSet = new Set(orders.map((o) => String(o.id)));
      setSelectedIds((prev) => prev.filter((id) => !visSet.has(id)));
    } else {
      const merged = new Set([...selectedIds, ...orders.map((o) => String(o.id))]);
      setSelectedIds(Array.from(merged));
    }
  };

  const handleBulkPrint = () => {
    const selectedOrders = orders.filter((o) => selectedIds.includes(String(o.id)));
    if (selectedOrders.length === 0) return;
    onPrintOrder(
      selectedOrders.map((o) => String(o.order_number)),
      bulkDocType,
      `${selectedOrders.length} ${lang === 'ar' ? 'طلبات' : 'Orders'}`
    );
  };

  const initiateBulkAction = async (action: string, label: string) => {
    if (selectedIds.length === 0) return;
    setBulkBanner(null);
    try {
      const res = await apiRequest<{
        action: string;
        eligible: Array<{ orderId: string; orderNumber: string }>;
        blocked: Array<{ orderId: string; orderNumber: string; reason: string }>;
      }>('/orders/bulk-validate', {
        method: 'POST',
        body: { orderIds: selectedIds, action },
      });
      setBulkValidationModal({ action, label, eligible: res.eligible || [], blocked: res.blocked || [] });
    } catch (err) {
      setBulkBanner({ ok: false, text: err instanceof Error ? err.message : 'Validation failed' });
    }
  };

  const executeValidatedBulkAction = async () => {
    if (!bulkValidationModal) return;
    const { action, eligible } = bulkValidationModal;
    if (eligible.length === 0) {
      setBulkValidationModal(null);
      return;
    }
    try {
      const res = await apiRequest<{
        succeeded: Array<{ orderId: string; orderNumber: string; detail: string }>;
        blocked: Array<{ orderId: string; orderNumber: string; reason: string }>;
      }>('/orders/bulk-action', {
        method: 'POST',
        body: {
          orderIds: eligible.map((e) => e.orderId),
          action,
          targetUserId: action === 'assign_user' ? bulkAssignUserId : undefined,
        },
      });
      setBulkValidationModal(null);
      setSelectedIds([]);
      setBulkBanner({
        ok: true,
        text: `${res.succeeded.length} ${lang === 'ar' ? 'تم تنفيذها بنجاح' : 'orders updated'}${
          res.blocked.length > 0 ? ` · ${res.blocked.length} blocked` : ''
        }.`,
      });
      loadAll();
    } catch (err) {
      setBulkBanner({ ok: false, text: err instanceof Error ? err.message : 'Bulk execution failed' });
      setBulkValidationModal(null);
    }
  };

  const handleQuickCreatePick = async (order: Record<string, any>) => {
    const whIds = (order.line_warehouse_ids as string[]) || [String(order.warehouse_id)];
    setBulkBanner(null);
    try {
      const createdNums: string[] = [];
      for (const wh of whIds) {
        const res = await apiRequest<{ pickingNumber: string }>('/picking/create', {
          method: 'POST',
          body: { orderId: order.id, warehouseId: wh },
        });
        createdNums.push(`${res.pickingNumber} (${wh})`);
      }
      setBulkBanner({ ok: true, text: `Created pick list(s): ${createdNums.join(', ')}` });
      loadAll();
    } catch (err) {
      setBulkBanner({ ok: false, text: err instanceof Error ? err.message : 'Unable to create picking list' });
    }
  };

  const kpiCards = homeData
    ? [
        { label: lang === 'ar' ? 'إجمالي الفواتير' : 'Total Invoices', val: homeData.kpis.totalInvoices },
        { label: lang === 'ar' ? 'إجمالي أوامر البيع' : 'Total Orders', val: homeData.kpis.totalOrders },
        { label: lang === 'ar' ? 'انتظار التجهيز' : 'Pending Picking', val: homeData.kpis.pendingPicking },
        { label: lang === 'ar' ? 'جاري التجهيز' : 'Picking In Progress', val: homeData.kpis.pickingInProgress },
        { label: lang === 'ar' ? 'مجهز فعليًا' : 'Picked Orders', val: homeData.kpis.pickedOrders },
        { label: lang === 'ar' ? 'قيد التعبئة' : 'Packing Orders', val: homeData.kpis.packingOrders },
        { label: lang === 'ar' ? 'جاهز للشحن' : 'Ready to Ship', val: homeData.kpis.readyToShip },
        { label: lang === 'ar' ? 'تم الشحن' : 'Shipped', val: homeData.kpis.shipped },
        { label: lang === 'ar' ? 'تم التسليم' : 'Delivered', val: homeData.kpis.delivered },
        {
          label: lang === 'ar' ? 'استثناءات / معلق' : 'Exceptions / Hold',
          val: homeData.kpis.exceptions,
          danger: homeData.kpis.exceptions > 0,
        },
      ]
    : [];

  const filterQueueStatus = <T extends Record<string, unknown>>(rows: T[], field: string) => {
    if (queueStatusFilter === 'All') return rows;
    return rows.filter((r) => String(r[field] || '').toLowerCase() === queueStatusFilter.toLowerCase());
  };

  const receiving = filterQueueStatus(homeData?.warehouseReceiving || [], 'receiving_status');
  const handover = filterQueueStatus(homeData?.customerHandover || [], 'delivery_status');
  const shipping = filterQueueStatus(homeData?.shippingCompanies || [], 'delivery_status');

  const activeColumns = CONTROL_CENTER_COLUMNS.filter(
    (c) => visibleColumns.includes(c.id) && (!c.financeOnly || canViewFinance)
  );

  return (
    <div className="space-y-4">
      {/* Header & Workspace Switcher */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-lg font-bold text-[#172033]">{t.homeTitle}</h1>
          <p className="text-xs text-[#64748B] mt-0.5">{t.oneSource}</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex border border-[#E5E7EB] rounded bg-[#FFFFFF] p-0.5">
            <button
              type="button"
              onClick={() => setSubTab('control_center')}
              className={`px-3 py-1 text-xs font-medium rounded ${
                subTab === 'control_center' ? 'bg-[#2563EB] text-white' : 'text-[#64748B] hover:text-[#172033]'
              }`}
            >
              {lang === 'ar' ? 'مركز تحكم الطلبات (20 فلتر)' : 'All Orders Control Center'}
            </button>
            <button
              type="button"
              onClick={() => setSubTab('queues')}
              className={`px-3 py-1 text-xs font-medium rounded ${
                subTab === 'queues' ? 'bg-[#2563EB] text-white' : 'text-[#64748B] hover:text-[#172033]'
              }`}
            >
              {lang === 'ar' ? 'طوابير الاستلام والتسليم والشحن' : 'Receiving, Handover & 3PL'}
            </button>
          </div>
          {user.permissions.includes('orders.write') && (
            <button
              type="button"
              onClick={() => onNavigate('sales')}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded bg-[#2563EB] text-white hover:bg-blue-700"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>{lang === 'ar' ? 'أمر بيع جديد' : 'New Sales Order'}</span>
            </button>
          )}
          <button
            type="button"
            onClick={loadAll}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded border border-[#E5E7EB] bg-[#FFFFFF] text-[#172033] hover:bg-[#F7F8FA]"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            <span>{t.refresh}</span>
          </button>
        </div>
      </div>

      {/* 10 Real-DB KPI Cards */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3">
        {kpiCards.map((k) => (
          <div key={k.label} className="bg-[#FFFFFF] border border-[#E5E7EB] rounded-lg px-4 py-2.5">
            <div className="text-[11px] font-medium text-[#64748B] truncate">{k.label}</div>
            <div className={`text-xl font-bold mt-0.5 tabular-nums ${k.danger ? 'text-[#DC2626]' : 'text-[#172033]'}`}>
              {k.val}
            </div>
          </div>
        ))}
      </div>

      {bulkBanner && (
        <div
          className={`px-4 py-2.5 rounded-lg border text-xs font-medium flex items-center justify-between ${
            bulkBanner.ok ? 'bg-green-50 border-green-200 text-[#16A34A]' : 'bg-red-50 border-red-200 text-[#DC2626]'
          }`}
        >
          <span>{bulkBanner.text}</span>
          <button type="button" onClick={() => setBulkBanner(null)} className="p-0.5">
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {subTab === 'control_center' ? (
        <div className="space-y-3">
          {/* 20-Filter Advanced Operational Toolbar */}
          <section className="bg-[#FFFFFF] border border-[#E5E7EB] rounded-lg p-3.5 space-y-3">
            {/* Row 1: Primary Quick Filters (1..5, 13..15) */}
            <div className="grid grid-cols-2 md:grid-cols-4 xl:grid-cols-8 gap-2 text-xs">
              <input
                type="text"
                value={filters.salesOrderNumber}
                onChange={(e) => updateFilter('salesOrderNumber', e.target.value)}
                placeholder={lang === 'ar' ? '1. رقم أمر البيع' : '1. Sales Order #'}
                className="px-2.5 py-1.5 border border-[#E5E7EB] rounded bg-[#FFFFFF]"
              />
              <input
                type="text"
                value={filters.invoiceNumber}
                onChange={(e) => updateFilter('invoiceNumber', e.target.value)}
                placeholder={lang === 'ar' ? '2. رقم الفاتورة' : '2. Invoice #'}
                className="px-2.5 py-1.5 border border-[#E5E7EB] rounded bg-[#FFFFFF]"
              />
              <input
                type="text"
                value={filters.customerName}
                onChange={(e) => updateFilter('customerName', e.target.value)}
                placeholder={lang === 'ar' ? '3. اسم العميل' : '3. Customer Name'}
                className="px-2.5 py-1.5 border border-[#E5E7EB] rounded bg-[#FFFFFF]"
              />
              <input
                type="text"
                value={filters.itemQuery}
                onChange={(e) => updateFilter('itemQuery', e.target.value)}
                placeholder={lang === 'ar' ? '4. كود/اسم الصنف' : '4. Item # / Name'}
                className="px-2.5 py-1.5 border border-[#E5E7EB] rounded bg-[#FFFFFF]"
              />
              <select
                value={filters.warehouseId}
                onChange={(e) => updateFilter('warehouseId', e.target.value)}
                className="px-2 py-1.5 border border-[#E5E7EB] rounded bg-[#FFFFFF]"
              >
                <option value="ALL">{lang === 'ar' ? '5. كل المستودعات' : '5. All Warehouses'}</option>
                {refWarehouses.map((w) => (
                  <option key={w.id} value={w.id}>
                    {w.code} — {lang === 'ar' ? w.name_ar : w.name}
                  </option>
                ))}
              </select>
              <select
                value={filters.pickingStatus}
                onChange={(e) => updateFilter('pickingStatus', e.target.value)}
                className="px-2 py-1.5 border border-[#E5E7EB] rounded bg-[#FFFFFF]"
              >
                <option value="ALL">{lang === 'ar' ? '13. حالة التجهيز' : '13. Picking Status'}</option>
                {['Not Picked', 'Picking Pending', 'Picking In Progress', 'Partially Picked', 'Fully Picked', 'Picking Reversed'].map((s) => (
                  <option key={s} value={s}>{s}</option>
                ))}
              </select>
              <select
                value={filters.packingStatus}
                onChange={(e) => updateFilter('packingStatus', e.target.value)}
                className="px-2 py-1.5 border border-[#E5E7EB] rounded bg-[#FFFFFF]"
              >
                <option value="ALL">{lang === 'ar' ? '14. حالة التعبئة' : '14. Packing Status'}</option>
                {['Not Packed', 'Packing In Progress', 'Packed', 'Packing Exception'].map((s) => (
                  <option key={s} value={s}>{s}</option>
                ))}
              </select>
              <select
                value={filters.shippingStatus}
                onChange={(e) => updateFilter('shippingStatus', e.target.value)}
                className="px-2 py-1.5 border border-[#E5E7EB] rounded bg-[#FFFFFF]"
              >
                <option value="ALL">{lang === 'ar' ? '15. حالة الشحن' : '15. Shipping Status'}</option>
                {['Not Shipped', 'Ready to Ship', 'Shipped', 'Partially Delivered', 'Delivered'].map((s) => (
                  <option key={s} value={s}>{s}</option>
                ))}
              </select>
            </div>

            {/* Extended Filters (6..12, 16..20) */}
            {showExtendedFilters && (
              <div className="pt-2.5 border-t border-[#E5E7EB] grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5 text-xs">
                <div className="bg-[#F7F8FA] p-2 rounded border border-[#E5E7EB]">
                  <div className="text-[11px] font-semibold text-[#64748B] mb-1">
                    {lang === 'ar' ? '6. تاريخ الفاتورة (من / إلى)' : '6. Invoice Date Range'}
                  </div>
                  <div className="grid grid-cols-2 gap-1.5">
                    <input type="date" value={filters.invoiceDateFrom} onChange={(e) => updateFilter('invoiceDateFrom', e.target.value)} className="px-2 py-1 border border-[#E5E7EB] rounded bg-[#FFFFFF]" />
                    <input type="date" value={filters.invoiceDateTo} onChange={(e) => updateFilter('invoiceDateTo', e.target.value)} className="px-2 py-1 border border-[#E5E7EB] rounded bg-[#FFFFFF]" />
                  </div>
                </div>
                <div className="bg-[#F7F8FA] p-2 rounded border border-[#E5E7EB]">
                  <div className="text-[11px] font-semibold text-[#64748B] mb-1">
                    {lang === 'ar' ? '7. تاريخ التأكيد (من / إلى)' : '7. Confirmation Date Range'}
                  </div>
                  <div className="grid grid-cols-2 gap-1.5">
                    <input type="date" value={filters.confirmDateFrom} onChange={(e) => updateFilter('confirmDateFrom', e.target.value)} className="px-2 py-1 border border-[#E5E7EB] rounded bg-[#FFFFFF]" />
                    <input type="date" value={filters.confirmDateTo} onChange={(e) => updateFilter('confirmDateTo', e.target.value)} className="px-2 py-1 border border-[#E5E7EB] rounded bg-[#FFFFFF]" />
                  </div>
                </div>
                <div className="bg-[#F7F8FA] p-2 rounded border border-[#E5E7EB]">
                  <div className="text-[11px] font-semibold text-[#64748B] mb-1">
                    {lang === 'ar' ? '8. تاريخ التسليم (من / إلى)' : '8. Delivery Date Range'}
                  </div>
                  <div className="grid grid-cols-2 gap-1.5">
                    <input type="date" value={filters.deliveryDateFrom} onChange={(e) => updateFilter('deliveryDateFrom', e.target.value)} className="px-2 py-1 border border-[#E5E7EB] rounded bg-[#FFFFFF]" />
                    <input type="date" value={filters.deliveryDateTo} onChange={(e) => updateFilter('deliveryDateTo', e.target.value)} className="px-2 py-1 border border-[#E5E7EB] rounded bg-[#FFFFFF]" />
                  </div>
                </div>
                <div className="bg-[#F7F8FA] p-2 rounded border border-[#E5E7EB]">
                  <div className="text-[11px] font-semibold text-[#64748B] mb-1">
                    {lang === 'ar' ? '9. تاريخ الإنشاء (من / إلى)' : '9. Order Creation Date'}
                  </div>
                  <div className="grid grid-cols-2 gap-1.5">
                    <input type="date" value={filters.createdDateFrom} onChange={(e) => updateFilter('createdDateFrom', e.target.value)} className="px-2 py-1 border border-[#E5E7EB] rounded bg-[#FFFFFF]" />
                    <input type="date" value={filters.createdDateTo} onChange={(e) => updateFilter('createdDateTo', e.target.value)} className="px-2 py-1 border border-[#E5E7EB] rounded bg-[#FFFFFF]" />
                  </div>
                </div>

                <select
                  value={filters.invoiceWeekday}
                  onChange={(e) => updateFilter('invoiceWeekday', e.target.value)}
                  className="px-2.5 py-1.5 border border-[#E5E7EB] rounded bg-[#FFFFFF]"
                >
                  <option value="ALL">{lang === 'ar' ? '10. يوم الفاتورة (الكل)' : '10. Invoice Weekday (All)'}</option>
                  <option value="Sunday">Sunday</option>
                  <option value="Monday">Monday</option>
                  <option value="Tuesday">Tuesday</option>
                  <option value="Wednesday">Wednesday</option>
                  <option value="Thursday">Thursday</option>
                  <option value="Friday">Friday</option>
                  <option value="Saturday">Saturday</option>
                </select>

                <select
                  value={filters.holidayFilter}
                  onChange={(e) => updateFilter('holidayFilter', e.target.value)}
                  className="px-2.5 py-1.5 border border-[#E5E7EB] rounded bg-[#FFFFFF]"
                >
                  <option value="ALL">{lang === 'ar' ? '11. العطلات وأيام الراحة' : '11. Holiday / Non-Working Day'}</option>
                  <option value="holiday_only">{lang === 'ar' ? 'أيام العطلات الرسمية فقط' : 'Official Holidays Only'}</option>
                  <option value="non_working_only">{lang === 'ar' ? 'أيام الراحة الأسبوعية فقط' : 'Non-Working Weekdays Only'}</option>
                  <option value="holiday_or_non_working">{lang === 'ar' ? 'عطلة أو غير عمل' : 'Holiday or Non-Working Day'}</option>
                  <option value="working_only">{lang === 'ar' ? 'أيام العمل الرسمية فقط' : 'Working Days Only'}</option>
                </select>

                <select
                  value={filters.deliveryMethod}
                  onChange={(e) => updateFilter('deliveryMethod', e.target.value)}
                  className="px-2.5 py-1.5 border border-[#E5E7EB] rounded bg-[#FFFFFF]"
                >
                  <option value="ALL">{lang === 'ar' ? '12. طريقة التسليم' : '12. Delivery Method'}</option>
                  <option value="Customer Warehouse Delivery">Customer Warehouse Delivery</option>
                  <option value="Warehouse Delivery">Warehouse Delivery</option>
                  <option value="Shipping Company">Shipping Company</option>
                  <option value="Store Pickup">Store Pickup</option>
                </select>

                <select
                  value={filters.qtyState}
                  onChange={(e) => updateFilter('qtyState', e.target.value)}
                  className="px-2.5 py-1.5 border border-[#E5E7EB] rounded bg-[#FFFFFF]"
                >
                  <option value="ALL">{lang === 'ar' ? '18. حالة الكمية (جزئي/كامل/معلق)' : '18. Qty State (Partial/Complete)'}</option>
                  <option value="Complete">Complete</option>
                  <option value="Partial">Partial</option>
                  <option value="Pending">Pending</option>
                </select>

                <select
                  value={filters.assignedUser}
                  onChange={(e) => updateFilter('assignedUser', e.target.value)}
                  className="px-2.5 py-1.5 border border-[#E5E7EB] rounded bg-[#FFFFFF]"
                >
                  <option value="ALL">{lang === 'ar' ? '16. الموظف المعين' : '16. Assigned User'}</option>
                  {refUsers.map((u) => (
                    <option key={u.id} value={u.name}>
                      {lang === 'ar' ? u.name_ar : u.name}
                    </option>
                  ))}
                </select>

                <select
                  value={filters.warehouseResponsible}
                  onChange={(e) => updateFilter('warehouseResponsible', e.target.value)}
                  className="px-2.5 py-1.5 border border-[#E5E7EB] rounded bg-[#FFFFFF]"
                >
                  <option value="ALL">{lang === 'ar' ? '17. مسؤول المستودع' : '17. WH Responsible User'}</option>
                  {refUsers.map((u) => (
                    <option key={u.id} value={u.name}>
                      {lang === 'ar' ? u.name_ar : u.name}
                    </option>
                  ))}
                </select>

                <label className="inline-flex items-center gap-2 px-2.5 py-1.5 border border-[#E5E7EB] rounded bg-[#F7F8FA] cursor-pointer">
                  <input
                    type="checkbox"
                    checked={filters.hasRemainingQty}
                    onChange={(e) => updateFilter('hasRemainingQty', e.target.checked)}
                  />
                  <span>{lang === 'ar' ? '19. طلبات بها كميات متبقية' : '19. Has Remaining Qty > 0'}</span>
                </label>

                <label className="inline-flex items-center gap-2 px-2.5 py-1.5 border border-[#E5E7EB] rounded bg-[#F7F8FA] cursor-pointer">
                  <input
                    type="checkbox"
                    checked={filters.notYetPicked}
                    onChange={(e) => updateFilter('notYetPicked', e.target.checked)}
                  />
                  <span>{lang === 'ar' ? '20. لم يُجهز بعد' : '20. Not Yet Picked Only'}</span>
                </label>
              </div>
            )}

            {/* Filter Toolbar Action Footer */}
            <div className="pt-2 border-t border-[#E5E7EB] flex flex-wrap items-center justify-between gap-2 text-xs">
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => setShowExtendedFilters((v) => !v)}
                  className="inline-flex items-center gap-1.5 px-2.5 py-1.5 border border-[#E5E7EB] rounded bg-[#F7F8FA] hover:bg-[#E5E7EB]/60 font-medium text-[#172033]"
                >
                  <Filter className="w-3.5 h-3.5 text-[#2563EB]" />
                  <span>{lang === 'ar' ? 'فلاتر متقدمة (20)' : 'More Filters (20)'}</span>
                  {activeFilterCount > 0 && (
                    <span className="font-mono font-bold text-[#2563EB]">({activeFilterCount})</span>
                  )}
                  {showExtendedFilters ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
                </button>

                {activeFilterCount > 0 && (
                  <button
                    type="button"
                    onClick={clearAllFilters}
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 border border-[#E5E7EB] rounded text-[#DC2626] hover:bg-red-50"
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                    <span>{t.clearAll}</span>
                  </button>
                )}

                <span className="text-[#64748B] px-1 tabular-nums">
                  {t.matchingOrders}: <strong className="text-[#172033]">{total}</strong>
                  {' · '}
                  {lang === 'ar' ? 'غير مجهز:' : 'Unpicked:'} <strong>{summary.notYetPickedCount}</strong>
                  {' · '}
                  {lang === 'ar' ? 'متبقي:' : 'Remaining:'} <strong>{summary.withRemainingQtyCount}</strong>
                  {' · '}
                  {lang === 'ar' ? 'عطلات:' : 'Holidays:'} <strong>{summary.holidayOrNonWorkingCount}</strong>
                </span>
              </div>

              <div className="flex flex-wrap items-center gap-2 relative">
                {/* Saved Views */}
                <input
                  type="text"
                  value={newFilterName}
                  onChange={(e) => setNewFilterName(e.target.value)}
                  placeholder={lang === 'ar' ? 'اسم العرض...' : 'Save view name...'}
                  className="px-2 py-1 border border-[#E5E7EB] rounded w-32"
                />
                <button
                  type="button"
                  onClick={handleSaveFilter}
                  className="inline-flex items-center gap-1 px-2.5 py-1 border border-[#E5E7EB] rounded bg-[#F7F8FA] hover:bg-[#E5E7EB]/60"
                >
                  <Bookmark className="w-3.5 h-3.5 text-[#2563EB]" />
                  <span>{t.saveFilter}</span>
                </button>
                {savedFilters.map((sf) => (
                  <div key={sf.id} className="inline-flex items-center border border-[#E5E7EB] rounded bg-[#F7F8FA]">
                    <button
                      type="button"
                      onClick={() => applySavedFilter(sf.filter_json)}
                      className="px-2 py-1 text-[#172033] hover:text-[#2563EB]"
                    >
                      {sf.name}
                    </button>
                    <button
                      type="button"
                      onClick={() => deleteSavedFilter(sf.id)}
                      className="px-1.5 py-1 text-[#64748B] hover:text-[#DC2626] border-s border-[#E5E7EB]"
                      aria-label="Delete view"
                    >
                      <Trash2 className="w-3 h-3" />
                    </button>
                  </div>
                ))}

                {/* Columns Customizer */}
                <button
                  type="button"
                  onClick={() => setShowColumnMenu((v) => !v)}
                  className="inline-flex items-center gap-1 px-2.5 py-1 border border-[#E5E7EB] rounded bg-[#FFFFFF] hover:bg-[#F7F8FA]"
                >
                  <Columns className="w-3.5 h-3.5 text-[#172033]" />
                  <span>{t.columns}</span>
                </button>
                {showColumnMenu && (
                  <div className="absolute end-0 top-9 z-30 w-60 bg-[#FFFFFF] border border-[#E5E7EB] rounded-lg shadow-lg p-3 space-y-1.5">
                    <div className="flex items-center justify-between pb-1.5 border-b border-[#E5E7EB] font-semibold text-[#172033]">
                      <span>{lang === 'ar' ? 'تخصيص الأعمدة (محفوظ)' : 'Visible Columns (Saved)'}</span>
                      <button type="button" onClick={() => setShowColumnMenu(false)}>
                        <X className="w-3.5 h-3.5 text-[#64748B]" />
                      </button>
                    </div>
                    <div className="max-h-60 overflow-y-auto space-y-1">
                      {CONTROL_CENTER_COLUMNS.filter((c) => !c.financeOnly || canViewFinance).map((col) => (
                        <label key={col.id} className="flex items-center gap-2 py-0.5 cursor-pointer hover:text-[#2563EB]">
                          <input
                            type="checkbox"
                            checked={visibleColumns.includes(col.id)}
                            onChange={() => toggleColumn(col.id)}
                          />
                          <span>{lang === 'ar' ? col.ar : col.en}</span>
                        </label>
                      ))}
                    </div>
                  </div>
                )}

                <button
                  type="button"
                  onClick={() => exportRowsToCsv('orders_control_center.csv', orders)}
                  className="inline-flex items-center gap-1 px-2.5 py-1 border border-[#E5E7EB] rounded hover:bg-[#F7F8FA]"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>CSV</span>
                </button>
              </div>
            </div>
          </section>

          {/* Bulk Action Bar */}
          {selectedIds.length > 0 && (
            <div className="bg-[#FFFFFF] border-2 border-[#2563EB] rounded-lg px-4 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs">
              <div className="flex items-center gap-2 font-semibold text-[#172033]">
                <CheckSquare className="w-4 h-4 text-[#2563EB]" />
                <span>
                  {selectedIds.length} {t.selectedOrders}
                </span>
                <button
                  type="button"
                  onClick={() => setSelectedIds([])}
                  className="text-[11px] font-normal text-[#64748B] hover:text-[#DC2626] underline"
                >
                  {lang === 'ar' ? 'إلغاء التحديد' : 'Deselect'}
                </button>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                {user.permissions.includes('print.execute') && (
                  <div className="inline-flex items-center border border-[#E5E7EB] rounded overflow-hidden">
                    <select
                      value={bulkDocType}
                      onChange={(e) => setBulkDocType(e.target.value)}
                      className="px-2 py-1 text-xs bg-[#F7F8FA] border-e border-[#E5E7EB]"
                    >
                      <option value="sales_order">Sales Order</option>
                      <option value="picking_list">Picking List</option>
                      <option value="packing_list">Packing List</option>
                      <option value="delivery_note">Delivery Note</option>
                      {canViewFinance && <option value="customer_invoice">Tax Invoice</option>}
                    </select>
                    <button
                      type="button"
                      onClick={handleBulkPrint}
                      className="inline-flex items-center gap-1 px-2.5 py-1 bg-[#172033] text-white font-medium hover:bg-slate-800"
                    >
                      <Printer className="w-3.5 h-3.5" />
                      <span>{lang === 'ar' ? 'طباعة المحدد' : 'Print Selected'}</span>
                    </button>
                  </div>
                )}

                {user.permissions.includes('operations.review') && (
                  <button
                    type="button"
                    onClick={() => initiateBulkAction('approve', lang === 'ar' ? 'اعتماد الطلبات المحددة' : 'Approve Selected Orders')}
                    className="px-2.5 py-1 rounded bg-[#16A34A] text-white font-medium hover:bg-green-700"
                  >
                    {lang === 'ar' ? 'اعتماد' : 'Approve'}
                  </button>
                )}

                {user.permissions.includes('allocation.execute') && (
                  <button
                    type="button"
                    onClick={() => initiateBulkAction('allocate', lang === 'ar' ? 'تخصيص المخزون للمحدد' : 'Allocate Stock')}
                    className="px-2.5 py-1 rounded bg-[#2563EB] text-white font-medium hover:bg-blue-700"
                  >
                    {lang === 'ar' ? 'تخصيص مخزون' : 'Allocate'}
                  </button>
                )}

                {user.permissions.includes('picking.execute') && (
                  <button
                    type="button"
                    onClick={() => initiateBulkAction('create_picking', lang === 'ar' ? 'إصدار أذون تجهيز' : 'Create Pick Lists')}
                    className="px-2.5 py-1 rounded border border-[#E5E7EB] bg-[#F7F8FA] text-[#172033] font-medium hover:bg-[#E5E7EB]"
                  >
                    {lang === 'ar' ? 'إصدار أذون تجهيز' : 'Create Pick Lists'}
                  </button>
                )}

                {(user.permissions.includes('orders.write') || user.permissions.includes('picking.supervise')) && (
                  <div className="inline-flex items-center border border-[#E5E7EB] rounded overflow-hidden">
                    <select
                      value={bulkAssignUserId}
                      onChange={(e) => setBulkAssignUserId(e.target.value)}
                      className="px-2 py-1 text-xs bg-[#FFFFFF] border-e border-[#E5E7EB]"
                    >
                      {refUsers.map((u) => (
                        <option key={u.id} value={u.id}>
                          {u.name}
                        </option>
                      ))}
                    </select>
                    <button
                      type="button"
                      onClick={() => initiateBulkAction('assign_user', lang === 'ar' ? 'تعيين مسؤول للمحدد' : 'Assign Responsible User')}
                      className="px-2.5 py-1 bg-[#F7F8FA] text-[#172033] font-medium hover:bg-[#E5E7EB]"
                    >
                      {lang === 'ar' ? 'تعيين' : 'Assign'}
                    </button>
                  </div>
                )}
              </div>
            </div>
          )}

          {/* Main Operational Orders Table */}
          <div className="bg-[#FFFFFF] border border-[#E5E7EB] rounded-lg overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-xs text-start">
                <thead className="bg-[#F7F8FA] text-[#64748B] border-b border-[#E5E7EB]">
                  <tr>
                    <th className="px-3 py-2.5 w-9">
                      <input type="checkbox" checked={allVisibleSelected} onChange={toggleSelectAllVisible} />
                    </th>
                    {activeColumns.map((col) => (
                      <th
                        key={col.id}
                        className="px-3 py-2.5 text-start font-semibold whitespace-nowrap cursor-pointer hover:text-[#172033]"
                        onClick={() => {
                          if (['order_number', 'status', 'picking_status', 'packing_status', 'shipping_status', 'order_date', 'total_amount'].includes(col.id)) {
                            toggleSort(col.id);
                          }
                        }}
                      >
                        {lang === 'ar' ? col.ar : col.en}
                      </th>
                    ))}
                    <th className="px-3 py-2.5 text-start font-semibold whitespace-nowrap">{t.actions}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E5E7EB]">
                  {orders.length === 0 ? (
                    <tr>
                      <td colSpan={activeColumns.length + 2} className="px-4 py-8 text-center text-[#64748B]">
                        {loading ? t.loading : t.noRecords}
                      </td>
                    </tr>
                  ) : (
                    orders.map((o) => {
                      const oid = String(o.id);
                      const checked = selectedIds.includes(oid);
                      const whList = (o.line_warehouse_ids as string[]) || [String(o.warehouse_id)];
                      const canQuickPick =
                        ['Allocated', 'Picking Pending'].includes(String(o.status)) &&
                        user.permissions.includes('picking.execute');

                      return (
                        <tr key={oid} className={`hover:bg-[#F7F8FA] ${checked ? 'bg-blue-50/40' : ''}`}>
                          <td className="px-3 py-2.5">
                            <input type="checkbox" checked={checked} onChange={() => toggleRowSelection(oid)} />
                          </td>
                          {activeColumns.map((col) => {
                            switch (col.id) {
                              case 'order_number':
                                return (
                                  <td key={col.id} className="px-3 py-2.5 whitespace-nowrap">
                                    <button
                                      type="button"
                                      onClick={() => onInspectOrder(oid)}
                                      className="font-mono font-semibold text-[#2563EB] hover:underline"
                                    >
                                      {String(o.order_number)}
                                    </button>
                                  </td>
                                );
                              case 'invoice_number':
                                return (
                                  <td key={col.id} className="px-3 py-2.5 font-mono text-[#172033] whitespace-nowrap">
                                    {o.invoice_number ? String(o.invoice_number) : '—'}
                                  </td>
                                );
                              case 'customer':
                                return (
                                  <td key={col.id} className="px-3 py-2.5 font-medium text-[#172033]">
                                    <div>{lang === 'ar' ? String(o.customer_name_ar) : String(o.customer_name)}</div>
                                    {Number(o.customer_on_hold) === 1 && (
                                      <span className="text-[10px] font-semibold text-[#DC2626]">HOLD</span>
                                    )}
                                  </td>
                                );
                              case 'warehouses':
                                return (
                                  <td key={col.id} className="px-3 py-2.5 font-mono text-[#172033] whitespace-nowrap">
                                    {whList.join(' + ')}
                                    {whList.length > 1 && (
                                      <span className="ms-1 text-[10px] font-sans font-semibold text-[#2563EB]">
                                        ({lang === 'ar' ? 'مقسم' : 'Split'})
                                      </span>
                                    )}
                                  </td>
                                );
                              case 'status':
                                return (
                                  <td key={col.id} className="px-3 py-2.5 whitespace-nowrap">
                                    <StatusIndicator status={String(o.status)} />
                                  </td>
                                );
                              case 'picking_status':
                                return (
                                  <td key={col.id} className="px-3 py-2.5 whitespace-nowrap">
                                    <StatusIndicator status={String(o.picking_status)} />
                                  </td>
                                );
                              case 'packing_status':
                                return (
                                  <td key={col.id} className="px-3 py-2.5 whitespace-nowrap">
                                    <StatusIndicator status={String(o.packing_status)} />
                                  </td>
                                );
                              case 'shipping_status':
                                return (
                                  <td key={col.id} className="px-3 py-2.5 whitespace-nowrap">
                                    <StatusIndicator status={String(o.shipping_status)} />
                                  </td>
                                );
                              case 'qty_progress':
                                return (
                                  <td key={col.id} className="px-3 py-2.5 tabular-nums whitespace-nowrap">
                                    <span className="font-semibold text-[#172033]">{String(o.total_ordered_qty)}</span>
                                    <span className="text-[#64748B]"> / </span>
                                    <span className="font-semibold text-[#16A34A]">{String(o.total_picked_qty)}</span>
                                    <span className="text-[#64748B]"> / </span>
                                    <span className={`font-semibold ${Number(o.remaining_pick_qty) > 0 ? 'text-[#D97706]' : 'text-[#64748B]'}`}>
                                      {String(o.remaining_pick_qty)}
                                    </span>
                                  </td>
                                );
                              case 'delivery_method':
                                return (
                                  <td key={col.id} className="px-3 py-2.5 text-[#64748B] whitespace-nowrap">
                                    {String(o.delivery_method)}
                                  </td>
                                );
                              case 'assigned_user':
                                return (
                                  <td key={col.id} className="px-3 py-2.5 text-[#172033] whitespace-nowrap">
                                    {String(o.assigned_display || '—')}
                                  </td>
                                );
                              case 'wh_responsible':
                                return (
                                  <td key={col.id} className="px-3 py-2.5 text-[#64748B] whitespace-nowrap">
                                    {String(o.warehouse_responsible_display || '—')}
                                  </td>
                                );
                              case 'calendar_flag':
                                return (
                                  <td key={col.id} className="px-3 py-2.5 whitespace-nowrap">
                                    <div className="text-[#172033]">{String(o.invoice_weekday_name || '-')}</div>
                                    {o.is_holiday ? (
                                      <span className="text-[10px] font-semibold text-[#DC2626]">
                                        {String(o.holiday_name || 'Holiday')}
                                      </span>
                                    ) : o.is_non_working_day ? (
                                      <span className="text-[10px] font-semibold text-[#D97706]">Non-Working Day</span>
                                    ) : null}
                                  </td>
                                );
                              case 'order_date':
                                return (
                                  <td key={col.id} className="px-3 py-2.5 tabular-nums text-[#64748B] whitespace-nowrap">
                                    {String(o.order_date || '').slice(0, 10)}
                                  </td>
                                );
                              case 'confirm_date':
                                return (
                                  <td key={col.id} className="px-3 py-2.5 tabular-nums text-[#64748B] whitespace-nowrap">
                                    {String(o.confirm_date || o.approval_date || '—').slice(0, 10)}
                                  </td>
                                );
                              case 'delivery_date':
                                return (
                                  <td key={col.id} className="px-3 py-2.5 tabular-nums text-[#64748B] whitespace-nowrap">
                                    {String(o.delivery_date || o.required_delivery_date || '—').slice(0, 10)}
                                  </td>
                                );
                              case 'total_amount':
                                return (
                                  <td key={col.id} className="px-3 py-2.5 whitespace-nowrap">
                                    <FinancialCell value={o.total_amount} canView={canViewFinance} />
                                  </td>
                                );
                              default:
                                return <td key={col.id} className="px-3 py-2.5">—</td>;
                            }
                          })}
                          <td className="px-3 py-2.5 whitespace-nowrap">
                            <div className="flex items-center gap-1">
                              <button
                                type="button"
                                onClick={() => onInspectOrder(oid)}
                                className="p-1 border border-[#E5E7EB] rounded hover:bg-[#FFFFFF]"
                                title={t.inspect}
                              >
                                <Eye className="w-3.5 h-3.5 text-[#172033]" />
                              </button>
                              {user.permissions.includes('print.execute') && (
                                <button
                                  type="button"
                                  onClick={() => onPrintOrder(String(o.order_number), 'sales_order')}
                                  className="p-1 border border-[#E5E7EB] rounded hover:bg-[#FFFFFF]"
                                  title={t.print}
                                >
                                  <Printer className="w-3.5 h-3.5 text-[#172033]" />
                                </button>
                              )}
                              {canQuickPick && (
                                <button
                                  type="button"
                                  onClick={() => handleQuickCreatePick(o)}
                                  className="p-1 border border-[#E5E7EB] rounded hover:bg-blue-50 text-[#2563EB]"
                                  title={lang === 'ar' ? 'إنشاء إذن تجهيز' : 'Create Pick List'}
                                >
                                  <ClipboardList className="w-3.5 h-3.5" />
                                </button>
                              )}
                            </div>
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
            <PaginationBar page={page} pageSize={pageSize} total={total} onPageChange={setPage} lang={lang} />
          </div>
        </div>
      ) : (
        /* SECONDARY TAB: Preserved Warehouse Receiving, Customer Handover & Shipping Queues */
        <div className="space-y-4">
          <div className="bg-[#FFFFFF] border border-[#E5E7EB] rounded-lg p-3 flex items-center justify-between gap-3">
            <select
              value={queueStatusFilter}
              onChange={(e) => setQueueStatusFilter(e.target.value)}
              className="px-2.5 py-1.5 text-xs border border-[#E5E7EB] rounded bg-[#FFFFFF] text-[#172033]"
            >
              <option value="All">{lang === 'ar' ? 'جميع الحالات' : 'All Statuses'}</option>
              <option value="Approved">Approved</option>
              <option value="Allocated">Allocated</option>
              <option value="Picking In Progress">Picking In Progress</option>
              <option value="Picked">Picked</option>
              <option value="Packing In Progress">Packing In Progress</option>
              <option value="Ready to Ship">Ready to Ship</option>
              <option value="Shipped">Shipped</option>
              <option value="Delivered">Delivered</option>
              <option value="Received">Received</option>
              <option value="On Hold">On Hold</option>
            </select>
          </div>

          {/* SECTION 1: Warehouse Receiving */}
          <section className="bg-[#FFFFFF] border border-[#E5E7EB] rounded-lg overflow-hidden">
            <div className="px-4 py-3 border-b border-[#E5E7EB] flex items-center justify-between">
              <div>
                <h2 className="text-sm font-semibold text-[#172033]">{t.secWarehouseReceiving}</h2>
                <p className="text-[11px] text-[#64748B]">
                  {lang === 'ar' ? 'استلام الموردين وأوامر التوريد للمخازن' : 'Supplier purchase receipts & inbound warehouse putaway'}
                </p>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => exportRowsToCsv('warehouse_receiving.csv', receiving)}
                  className="inline-flex items-center gap-1 px-2.5 py-1 text-xs border border-[#E5E7EB] rounded hover:bg-[#F7F8FA]"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>CSV</span>
                </button>
                <button
                  type="button"
                  onClick={() => onNavigate('purchasing')}
                  className="px-2.5 py-1 text-xs font-medium text-[#2563EB] hover:underline"
                >
                  {lang === 'ar' ? 'فتح الاستلام' : 'Open Receiving'}
                </button>
              </div>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-xs text-start">
                <thead className="bg-[#F7F8FA] text-[#64748B] border-b border-[#E5E7EB]">
                  <tr>
                    <th className="px-4 py-2.5 text-start font-semibold">{t.invoiceNo}</th>
                    <th className="px-4 py-2.5 text-start font-semibold">{lang === 'ar' ? 'المورد / الشريك' : 'Supplier / Source'}</th>
                    <th className="px-4 py-2.5 text-start font-semibold">{t.date}</th>
                    <th className="px-4 py-2.5 text-start font-semibold">{t.warehouse}</th>
                    <th className="px-4 py-2.5 text-start font-semibold">{lang === 'ar' ? 'المستلم' : 'Received Qty'}</th>
                    <th className="px-4 py-2.5 text-start font-semibold">{lang === 'ar' ? 'المتبقي' : 'Pending Qty'}</th>
                    <th className="px-4 py-2.5 text-start font-semibold">{t.status}</th>
                    <th className="px-4 py-2.5 text-start font-semibold">{lang === 'ar' ? 'المسؤول' : 'Responsible'}</th>
                    <th className="px-4 py-2.5 text-start font-semibold">{t.amount}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E5E7EB]">
                  {receiving.length === 0 ? (
                    <tr><td colSpan={9} className="px-4 py-6 text-center text-[#64748B]">{t.noRecords}</td></tr>
                  ) : (
                    receiving.map((r) => (
                      <tr key={String(r.id)} className="hover:bg-[#F7F8FA]">
                        <td className="px-4 py-2.5 font-mono font-medium text-[#172033]">{String(r.invoice_ref)}</td>
                        <td className="px-4 py-2.5 text-[#172033]">{lang === 'ar' ? String(r.partner_name_ar) : String(r.partner_name)}</td>
                        <td className="px-4 py-2.5 tabular-nums text-[#64748B]">{String(r.received_date)}</td>
                        <td className="px-4 py-2.5 text-[#172033]">{String(r.warehouse_id)}</td>
                        <td className="px-4 py-2.5 tabular-nums font-medium">{String(r.received_qty)}</td>
                        <td className="px-4 py-2.5 tabular-nums font-medium">{String(r.pending_qty)}</td>
                        <td className="px-4 py-2.5"><StatusIndicator status={String(r.receiving_status)} /></td>
                        <td className="px-4 py-2.5 text-[#64748B]">{String(r.responsible_user)}</td>
                        <td className="px-4 py-2.5"><FinancialCell value={r.total_amount} canView={canViewFinance} /></td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </section>

          {/* SECTION 2: Customer Warehouse Handover */}
          <section className="bg-[#FFFFFF] border border-[#E5E7EB] rounded-lg overflow-hidden">
            <div className="px-4 py-3 border-b border-[#E5E7EB] flex items-center justify-between">
              <div>
                <h2 className="text-sm font-semibold text-[#172033]">{t.secCustomerHandover}</h2>
                <p className="text-[11px] text-[#64748B]">
                  {lang === 'ar' ? 'تسليم مخزن العميل والاستلام المباشر من المستودع' : 'Direct customer warehouse deliveries & pickup handovers'}
                </p>
              </div>
              <button
                type="button"
                onClick={() => exportRowsToCsv('customer_handover.csv', handover)}
                className="inline-flex items-center gap-1 px-2.5 py-1 text-xs border border-[#E5E7EB] rounded hover:bg-[#F7F8FA]"
              >
                <Download className="w-3.5 h-3.5" />
                <span>CSV</span>
              </button>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-xs text-start">
                <thead className="bg-[#F7F8FA] text-[#64748B] border-b border-[#E5E7EB]">
                  <tr>
                    <th className="px-4 py-2.5 text-start font-semibold">{t.orderNo}</th>
                    <th className="px-4 py-2.5 text-start font-semibold">{t.customer}</th>
                    <th className="px-4 py-2.5 text-start font-semibold">{t.warehouse}</th>
                    <th className="px-4 py-2.5 text-start font-semibold">{lang === 'ar' ? 'حالة التجهيز' : 'Picking State'}</th>
                    <th className="px-4 py-2.5 text-start font-semibold">{lang === 'ar' ? 'حالة التسليم' : 'Order Status'}</th>
                    <th className="px-4 py-2.5 text-start font-semibold">{lang === 'ar' ? 'الموظف / المشرف' : 'Staff / Supervisor'}</th>
                    <th className="px-4 py-2.5 text-start font-semibold">{t.amount}</th>
                    <th className="px-4 py-2.5 text-start font-semibold">{t.actions}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E5E7EB]">
                  {handover.length === 0 ? (
                    <tr><td colSpan={8} className="px-4 py-6 text-center text-[#64748B]">{t.noRecords}</td></tr>
                  ) : (
                    handover.map((row) => (
                      <tr key={String(row.id)} className="hover:bg-[#F7F8FA]">
                        <td className="px-4 py-2.5 font-mono font-semibold text-[#2563EB]">
                          <button type="button" onClick={() => onInspectOrder(String(row.id))} className="hover:underline">
                            {String(row.order_number)}
                          </button>
                        </td>
                        <td className="px-4 py-2.5 text-[#172033]">{lang === 'ar' ? String(row.customer_name_ar) : String(row.customer_name)}</td>
                        <td className="px-4 py-2.5 text-[#64748B]">{String(row.warehouse_id)}</td>
                        <td className="px-4 py-2.5"><StatusIndicator status={String(row.picking_status)} /></td>
                        <td className="px-4 py-2.5"><StatusIndicator status={String(row.delivery_status)} /></td>
                        <td className="px-4 py-2.5 text-[#64748B]">{String(row.employee_name)} · {String(row.supervisor_name)}</td>
                        <td className="px-4 py-2.5"><FinancialCell value={row.total_amount} canView={canViewFinance} /></td>
                        <td className="px-4 py-2.5">
                          <div className="flex items-center gap-1.5">
                            <button type="button" onClick={() => onInspectOrder(String(row.id))} className="p-1 border border-[#E5E7EB] rounded hover:bg-[#F7F8FA]">
                              <Eye className="w-3.5 h-3.5 text-[#172033]" />
                            </button>
                            <button type="button" onClick={() => onPrintOrder(String(row.order_number), 'delivery_note')} className="p-1 border border-[#E5E7EB] rounded hover:bg-[#F7F8FA]">
                              <Printer className="w-3.5 h-3.5 text-[#172033]" />
                            </button>
                          </div>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </section>

          {/* SECTION 3: Shipping Companies */}
          <section className="bg-[#FFFFFF] border border-[#E5E7EB] rounded-lg overflow-hidden">
            <div className="px-4 py-3 border-b border-[#E5E7EB] flex items-center justify-between">
              <div>
                <h2 className="text-sm font-semibold text-[#172033]">{t.secShippingCompanies}</h2>
                <p className="text-[11px] text-[#64748B]">
                  {lang === 'ar' ? 'بوالص الشحن الخارجي وشركات النقل والتحميل' : '3PL carriers, Bill of Lading (BOL), carton loading & dispatch status'}
                </p>
              </div>
              <button
                type="button"
                onClick={() => exportRowsToCsv('shipping_companies.csv', shipping)}
                className="inline-flex items-center gap-1 px-2.5 py-1 text-xs border border-[#E5E7EB] rounded hover:bg-[#F7F8FA]"
              >
                <Download className="w-3.5 h-3.5" />
                <span>CSV</span>
              </button>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-xs text-start">
                <thead className="bg-[#F7F8FA] text-[#64748B] border-b border-[#E5E7EB]">
                  <tr>
                    <th className="px-4 py-2.5 text-start font-semibold">{t.orderNo}</th>
                    <th className="px-4 py-2.5 text-start font-semibold">{lang === 'ar' ? 'شركة الشحن' : 'Carrier'}</th>
                    <th className="px-4 py-2.5 text-start font-semibold">{lang === 'ar' ? 'بوليصة / تتبع' : 'BOL / Shipment'}</th>
                    <th className="px-4 py-2.5 text-start font-semibold">{t.customer}</th>
                    <th className="px-4 py-2.5 text-start font-semibold">{lang === 'ar' ? 'الطرود' : 'Cartons'}</th>
                    <th className="px-4 py-2.5 text-start font-semibold">{lang === 'ar' ? 'حالة التحميل' : 'Dispatch Status'}</th>
                    <th className="px-4 py-2.5 text-start font-semibold">{lang === 'ar' ? 'حالة التسليم' : 'Order Status'}</th>
                    <th className="px-4 py-2.5 text-start font-semibold">{t.amount}</th>
                    <th className="px-4 py-2.5 text-start font-semibold">{t.actions}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E5E7EB]">
                  {shipping.length === 0 ? (
                    <tr><td colSpan={9} className="px-4 py-6 text-center text-[#64748B]">{t.noRecords}</td></tr>
                  ) : (
                    shipping.map((row) => (
                      <tr key={String(row.id)} className="hover:bg-[#F7F8FA]">
                        <td className="px-4 py-2.5 font-mono font-semibold text-[#2563EB]">
                          <button type="button" onClick={() => onInspectOrder(String(row.id))} className="hover:underline">
                            {String(row.order_number)}
                          </button>
                        </td>
                        <td className="px-4 py-2.5 font-medium text-[#172033]">{String(row.shipping_company)}</td>
                        <td className="px-4 py-2.5 font-mono text-[#64748B]">{String(row.bol_number)} · {String(row.shipment_number)}</td>
                        <td className="px-4 py-2.5 text-[#172033]">{lang === 'ar' ? String(row.customer_name_ar) : String(row.customer_name)}</td>
                        <td className="px-4 py-2.5 tabular-nums font-medium">{String(row.total_cartons)}</td>
                        <td className="px-4 py-2.5"><StatusIndicator status={String(row.loading_status)} /></td>
                        <td className="px-4 py-2.5"><StatusIndicator status={String(row.delivery_status)} /></td>
                        <td className="px-4 py-2.5"><FinancialCell value={row.total_amount} canView={canViewFinance} /></td>
                        <td className="px-4 py-2.5">
                          <button type="button" onClick={() => onPrintOrder(String(row.order_number), 'bill_of_lading')} className="p-1 border border-[#E5E7EB] rounded hover:bg-[#F7F8FA]">
                            <Printer className="w-3.5 h-3.5 text-[#172033]" />
                          </button>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </section>
        </div>
      )}

      {/* Bulk Pre-Execution Validation Modal */}
      {bulkValidationModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/35 p-4">
          <div className="w-full max-w-lg bg-[#FFFFFF] border border-[#E5E7EB] rounded-lg shadow-lg overflow-hidden text-xs">
            <div className="px-5 py-3.5 border-b border-[#E5E7EB] flex items-center justify-between">
              <h3 className="text-sm font-semibold text-[#172033]">{bulkValidationModal.label}</h3>
              <button type="button" onClick={() => setBulkValidationModal(null)}>
                <X className="w-4 h-4 text-[#64748B]" />
              </button>
            </div>
            <div className="p-5 space-y-4 max-h-[70vh] overflow-y-auto">
              <div className="grid grid-cols-2 gap-3">
                <div className="p-3 rounded border border-green-200 bg-green-50">
                  <div className="text-[#16A34A] font-semibold">
                    {lang === 'ar' ? 'طلبات صالحة للتنفيذ' : 'Eligible Orders'}
                  </div>
                  <div className="text-xl font-bold text-[#16A34A] tabular-nums mt-0.5">
                    {bulkValidationModal.eligible.length}
                  </div>
                </div>
                <div className="p-3 rounded border border-red-200 bg-red-50">
                  <div className="text-[#DC2626] font-semibold">
                    {lang === 'ar' ? 'طلبات محجوبة (بسبب الصلاحية/الحالة)' : 'Blocked Orders'}
                  </div>
                  <div className="text-xl font-bold text-[#DC2626] tabular-nums mt-0.5">
                    {bulkValidationModal.blocked.length}
                  </div>
                </div>
              </div>

              {bulkValidationModal.eligible.length > 0 && (
                <div>
                  <div className="font-semibold text-[#172033] mb-1">
                    {lang === 'ar' ? 'سيتم التنفيذ على:' : 'Will execute on:'}
                  </div>
                  <div className="font-mono text-[#16A34A] bg-[#F7F8FA] border border-[#E5E7EB] rounded p-2">
                    {bulkValidationModal.eligible.map((e) => e.orderNumber).join(', ')}
                  </div>
                </div>
              )}

              {bulkValidationModal.blocked.length > 0 && (
                <div>
                  <div className="font-semibold text-[#DC2626] mb-1 flex items-center gap-1">
                    <ShieldAlert className="w-3.5 h-3.5" />
                    <span>{lang === 'ar' ? 'أسباب الرفض الصريحة:' : 'Explicit Block Reasons (will NOT bypass):'}</span>
                  </div>
                  <div className="border border-[#E5E7EB] rounded divide-y divide-[#E5E7EB]">
                    {bulkValidationModal.blocked.map((b) => (
                      <div key={b.orderId} className="px-3 py-2 flex items-start justify-between gap-2">
                        <span className="font-mono font-semibold text-[#172033]">{b.orderNumber}</span>
                        <span className="text-[#DC2626] text-end">{b.reason}</span>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
            <div className="px-5 py-3 border-t border-[#E5E7EB] flex justify-end gap-2 bg-[#F7F8FA]">
              <button
                type="button"
                onClick={() => setBulkValidationModal(null)}
                className="px-3 py-1.5 border border-[#E5E7EB] rounded bg-[#FFFFFF]"
              >
                {t.cancel}
              </button>
              <button
                type="button"
                disabled={bulkValidationModal.eligible.length === 0}
                onClick={executeValidatedBulkAction}
                className="px-4 py-1.5 rounded bg-[#2563EB] text-white font-medium disabled:opacity-40"
              >
                {lang === 'ar'
                  ? `تنفيذ على (${bulkValidationModal.eligible.length})`
                  : `Execute on ${bulkValidationModal.eligible.length} Eligible`}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
