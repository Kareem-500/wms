import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Calendar, CalendarOff, Layers, Printer } from 'lucide-react';
import { apiRequest, exportRowsToCsv } from '../../services/api';
import { useTranslation } from '../../services/i18n';
import { AuthUser, Language, NavModule } from '../../types';
import { FinancialCell } from '../ui/FinancialCell';
import { ButtonSpinner, CenteredSpinner, TableSkeleton } from '../ui/LoadingSpinner';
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
  orderDateFrom: string;
  orderDateTo: string;
  confirmDateFrom: string;
  confirmDateTo: string;
  deliveryDateFrom: string;
  deliveryDateTo: string;
  createdDateFrom: string;
  createdDateTo: string;
  invoiceWeekday: string;
  holidayFilter: string;
  customerHoliday: string;
  deliveryDay: string;
  invoiceStatus: string;
  deliveryStatus: string;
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
  orderDateFrom: '',
  orderDateTo: '',
  confirmDateFrom: '',
  confirmDateTo: '',
  deliveryDateFrom: '',
  deliveryDateTo: '',
  createdDateFrom: '',
  createdDateTo: '',
  invoiceWeekday: 'ALL',
  holidayFilter: 'ALL',
  customerHoliday: 'ALL',
  deliveryDay: 'ALL',
  invoiceStatus: 'ALL',
  deliveryStatus: 'ALL',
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
  { id: 'status', en: 'Document Status', ar: 'حالة المستند', defaultVisible: true },
  { id: 'order_number', en: 'Code', ar: 'رقم الطلب', defaultVisible: true },
  { id: 'order_date', en: 'Date', ar: 'التاريخ', defaultVisible: true },
  { id: 'confirm_date', en: 'Started', ar: 'تاريخ البدء', defaultVisible: false },
  { id: 'delivery_date', en: 'Delivery Date', ar: 'تاريخ التسليم', defaultVisible: true },
  { id: 'invoice_number', en: 'Invoice #', ar: 'رقم الفاتورة', defaultVisible: true },
  { id: 'customer', en: 'Customer', ar: 'العميل', defaultVisible: true },
  { id: 'customer_holiday', en: 'Customer Holiday', ar: 'عطلة العميل', defaultVisible: true },
  { id: 'warehouses', en: 'Warehouse', ar: 'المستودع', defaultVisible: true },
  { id: 'picking_status', en: 'Picking', ar: 'التجهيز', defaultVisible: true },
  { id: 'packing_status', en: 'Packing', ar: 'التعبئة', defaultVisible: false },
  { id: 'shipping_status', en: 'Shipping', ar: 'الشحن', defaultVisible: false },
  { id: 'qty_progress', en: 'Plan / Pick / Rem', ar: 'مخطط / مجهز / متبقي', defaultVisible: true },
  { id: 'assigned_user', en: 'Responsible', ar: 'المسؤول', defaultVisible: true },
  { id: 'wh_responsible', en: 'WH Staff', ar: 'أمين المخزن', defaultVisible: false },
  { id: 'delivery_method', en: 'Delivery Method', ar: 'طريقة التسليم', defaultVisible: false },
  { id: 'calendar_flag', en: 'Day / Holiday', ar: 'اليوم / العطلة', defaultVisible: false },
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

  // Master Grid Data
  const [orders, setOrders] = useState<Array<Record<string, any>>>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [pageSize] = useState(15);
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
  const [activeOnly, setActiveOnly] = useState(false);

  // Columns Preferences
  const [visibleColumns, setVisibleColumns] = useState<string[]>(
    CONTROL_CENTER_COLUMNS.filter((c) => c.defaultVisible).map((c) => c.id)
  );
  const [showColumnMenu, setShowColumnMenu] = useState(false);

  // Multi-row Selection, Grouping & Bulk Actions
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [selectedRefMap, setSelectedRefMap] = useState<Record<string, string>>({});
  const [selectingAllMatching, setSelectingAllMatching] = useState(false);
  const [groupByHoliday, setGroupByHoliday] = useState(false);
  const [bulkAssignUserId, setBulkAssignUserId] = useState('');
  const [bulkValidationModal, setBulkValidationModal] = useState<{
    action: string;
    label: string;
    eligible: Array<{ orderId: string; orderNumber: string }>;
    blocked: Array<{ orderId: string; orderNumber: string; reason: string }>;
  } | null>(null);
  const [bulkBanner, setBulkBanner] = useState<{ ok: boolean; text: string } | null>(null);

  // Lower Master-Detail Panel State (Intekey WMS Split-Screen Pattern)
  const [focusedOrderId, setFocusedOrderId] = useState<string | null>(null);
  const [focusedOrderDetail, setFocusedOrderDetail] = useState<Record<string, any> | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailTab, setDetailTab] = useState<'lines' | 'picking' | 'history' | 'print_log'>('lines');
  const [showVarianceOnly, setShowVarianceOnly] = useState(false);

  const [loading, setLoading] = useState(true);
  const [queueStatusFilter, setQueueStatusFilter] = useState('All');

  const searchInputRef = useRef<HTMLInputElement | null>(null);

  const canViewFinance =
    !['Warehouse', 'Packing', 'Shipping'].includes(user.departmentCode) &&
    (user.permissions.includes('finance.read') ||
      user.departmentCode === 'Sales' ||
      user.departmentCode === 'Administration' ||
      user.departmentCode === 'Management');

  // F4 Keyboard Shortcut to Focus "Find by number (F4)" Input (Matching Reference UI)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'F4') {
        e.preventDefault();
        searchInputRef.current?.focus();
        searchInputRef.current?.select();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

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

  const buildFilterQueryParams = (extra?: Record<string, string>) => {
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
    if (filters.orderDateFrom) qs.set('orderDateFrom', filters.orderDateFrom);
    if (filters.orderDateTo) qs.set('orderDateTo', filters.orderDateTo);
    if (filters.confirmDateFrom) qs.set('confirmDateFrom', filters.confirmDateFrom);
    if (filters.confirmDateTo) qs.set('confirmDateTo', filters.confirmDateTo);
    if (filters.deliveryDateFrom) qs.set('deliveryDateFrom', filters.deliveryDateFrom);
    if (filters.deliveryDateTo) qs.set('deliveryDateTo', filters.deliveryDateTo);
    if (filters.createdDateFrom) qs.set('createdDateFrom', filters.createdDateFrom);
    if (filters.createdDateTo) qs.set('createdDateTo', filters.createdDateTo);
    if (filters.invoiceWeekday !== 'ALL') qs.set('invoiceWeekday', filters.invoiceWeekday);
    if (filters.holidayFilter !== 'ALL') qs.set('holidayFilter', filters.holidayFilter);
    if (filters.customerHoliday !== 'ALL') qs.set('customerHoliday', filters.customerHoliday);
    if (filters.deliveryDay !== 'ALL') qs.set('deliveryDay', filters.deliveryDay);
    if (filters.invoiceStatus !== 'ALL') qs.set('invoiceStatus', filters.invoiceStatus);
    if (filters.deliveryStatus !== 'ALL') qs.set('deliveryStatus', filters.deliveryStatus);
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
    if (extra) {
      Object.entries(extra).forEach(([k, v]) => qs.set(k, v));
    }
    return qs;
  };

  const loadAll = async () => {
    setLoading(true);
    try {
      const qs = buildFilterQueryParams();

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

      const fetchedOrders = ccRes.orders || [];
      setOrders(fetchedOrders);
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

      // Keep Lower Master-Detail Panel synced to a valid selected row
      if (fetchedOrders.length > 0) {
        setFocusedOrderId((prev) =>
          prev && fetchedOrders.some((o) => String(o.id) === prev) ? prev : String(fetchedOrders[0].id)
        );
      } else {
        setFocusedOrderId(null);
      }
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

  // Load Lower Detail Panel whenever focusedOrderId changes
  useEffect(() => {
    if (!focusedOrderId) {
      setFocusedOrderDetail(null);
      return;
    }
    let cancelled = false;
    setDetailLoading(true);
    apiRequest<{ order: Record<string, any> }>(`/orders/${focusedOrderId}`)
      .then((res) => {
        if (!cancelled) setFocusedOrderDetail(res.order || null);
      })
      .catch(() => {
        if (!cancelled) setFocusedOrderDetail(null);
      })
      .finally(() => {
        if (!cancelled) setDetailLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [focusedOrderId]);

  const updateFilter = <K extends keyof FilterState>(key: K, val: FilterState[K]) => {
    setPage(1);
    setFilters((prev) => ({ ...prev, [key]: val }));
  };

  const clearAllFilters = () => {
    setPage(1);
    setActiveOnly(false);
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

  const displayedOrders = useMemo(() => {
    if (!activeOnly) return orders;
    return orders.filter((o) => !['Closed', 'Cancelled', 'Returned'].includes(String(o.status)));
  }, [orders, activeOnly]);

  const groupedDisplayedOrders = useMemo(() => {
    const groups = new Map<string, Array<Record<string, any>>>();
    for (const o of displayedOrders) {
      const key = String(o.customer_weekly_holiday || 'Unspecified');
      const arr = groups.get(key) || [];
      arr.push(o);
      groups.set(key, arr);
    }
    return Array.from(groups.entries());
  }, [displayedOrders]);

  const toggleRowSelection = (id: string, orderNumber?: string) => {
    setSelectedIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
    if (orderNumber) {
      setSelectedRefMap((prev) => ({ ...prev, [id]: orderNumber }));
    }
  };

  const allVisibleSelected =
    displayedOrders.length > 0 && displayedOrders.every((o) => selectedIds.includes(String(o.id)));
  const toggleSelectAllVisible = () => {
    if (allVisibleSelected) {
      const visSet = new Set(displayedOrders.map((o) => String(o.id)));
      setSelectedIds((prev) => prev.filter((id) => !visSet.has(id)));
    } else {
      const merged = new Set([...selectedIds, ...displayedOrders.map((o) => String(o.id))]);
      const nextMap: Record<string, string> = { ...selectedRefMap };
      displayedOrders.forEach((o) => {
        nextMap[String(o.id)] = String(o.order_number);
      });
      setSelectedRefMap(nextMap);
      setSelectedIds(Array.from(merged));
    }
  };

  const handleSelectAllMatchingFilters = async () => {
    if (selectingAllMatching) return;
    setSelectingAllMatching(true);
    try {
      const qs = buildFilterQueryParams({ returnAllMatchingIds: 'true' });
      const res = await apiRequest<{
        matchingOrderIds?: string[];
        matchingOrderNumbers?: string[];
      }>(`/orders/control-center?${qs.toString()}`);
      const ids = res.matchingOrderIds || [];
      const nums = res.matchingOrderNumbers || [];
      const nextMap: Record<string, string> = { ...selectedRefMap };
      ids.forEach((id, idx) => {
        if (nums[idx]) nextMap[id] = nums[idx];
      });
      setSelectedRefMap(nextMap);
      setSelectedIds(ids);
      setBulkBanner({
        ok: true,
        text:
          lang === 'ar'
            ? `تم تحديد جميع الطلبات المطابقة للفلاتر (${ids.length}).`
            : `Selected all ${ids.length} orders matching active filters.`,
      });
    } catch (err) {
      setBulkBanner({ ok: false, text: err instanceof Error ? err.message : 'Unable to select all matching orders' });
    } finally {
      setSelectingAllMatching(false);
    }
  };

  const getSelectedOrderRefs = (): string[] => {
    const orderNumLookup = new Map<string, string>();
    orders.forEach((o) => orderNumLookup.set(String(o.id), String(o.order_number)));
    return selectedIds
      .map((id) => selectedRefMap[id] || orderNumLookup.get(id) || id)
      .filter(Boolean);
  };

  const initiateBulkAction = async (action: string, label: string, overrideIds?: string[]) => {
    const ids = overrideIds && overrideIds.length > 0 ? overrideIds : selectedIds;
    if (ids.length === 0) return;
    setBulkBanner(null);
    try {
      const res = await apiRequest<{
        action: string;
        eligible: Array<{ orderId: string; orderNumber: string }>;
        blocked: Array<{ orderId: string; orderNumber: string; reason: string }>;
      }>('/orders/bulk-validate', {
        method: 'POST',
        body: { orderIds: ids, action },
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

  const focusedOrderSummary = useMemo(
    () => orders.find((o) => String(o.id) === focusedOrderId) || null,
    [orders, focusedOrderId]
  );

  const detailLines = useMemo(() => {
    const rawLines = (focusedOrderDetail?.lines as Array<Record<string, any>>) || [];
    if (!showVarianceOnly) return rawLines;
    return rawLines.filter((l) => Number(l.ordered_qty || 0) - Number(l.picked_qty || 0) !== 0);
  }, [focusedOrderDetail, showVarianceOnly]);

  const detailPickingOrders = (focusedOrderDetail?.pickingOrders as Array<Record<string, any>>) || [];
  const detailHistory = (focusedOrderDetail?.history as Array<Record<string, any>>) || [];
  const detailPrintHistory = (focusedOrderDetail?.printHistory as Array<Record<string, any>>) || [];

  const isRowInWarehouseVerified = (o: Record<string, any>) => {
    const st = String(o.status || '').toLowerCase();
    const pk = String(o.picking_status || '').toLowerCase();
    return (
      st.includes('picked') ||
      st.includes('packed') ||
      st.includes('shipped') ||
      st.includes('delivered') ||
      st.includes('closed') ||
      pk.includes('fully picked')
    );
  };

  return (
    <div className="space-y-2.5 w-full">
      {/* Main Unified White Workspace Sheet (Exact Intekey WMS Look) */}
      <div className="bg-[#FFFFFF] border border-[#E5E7EB] rounded-lg overflow-hidden w-full">
        {/* Top Slim Filter Strip (Period · Author/Responsible · Find by number F4 · View Mode) */}
        <div className="no-print px-4 py-2.5 border-b border-[#F1F5F9] flex flex-wrap items-center justify-between gap-2.5">
          <div className="flex flex-wrap items-center gap-2.5 text-xs">
            {/* Period */}
            <div className="flex items-center gap-1.5">
              <span className="text-[#6B7280] font-medium whitespace-nowrap">
                {lang === 'ar' ? 'الفترة' : 'Period'}
              </span>
              <div className="inline-flex items-center border border-[#E5E7EB] rounded-full bg-[#FFFFFF] px-2.5 h-7 gap-1">
                <input
                  type="date"
                  value={filters.createdDateFrom}
                  onChange={(e) => updateFilter('createdDateFrom', e.target.value)}
                  className="text-[11px] text-[#374151] bg-transparent focus:outline-none w-26 tabular-nums"
                  aria-label="Date from"
                />
                <span className="text-[#D1D5DB]">—</span>
                <input
                  type="date"
                  value={filters.createdDateTo}
                  onChange={(e) => updateFilter('createdDateTo', e.target.value)}
                  className="text-[11px] text-[#374151] bg-transparent focus:outline-none w-26 tabular-nums"
                  aria-label="Date to"
                />
              </div>
            </div>

            {/* Author / Responsible */}
            <div className="flex items-center gap-1.5">
              <span className="text-[#6B7280] font-medium whitespace-nowrap">
                {lang === 'ar' ? 'المسؤول' : 'Author'}
              </span>
              <select
                value={filters.assignedUser}
                onChange={(e) => updateFilter('assignedUser', e.target.value)}
                className="h-7 px-3 text-[11px] text-[#374151] border border-[#E5E7EB] rounded-full bg-[#FFFFFF] focus:outline-none focus:border-[#9CA3AF] min-w-36"
              >
                <option value="ALL">{lang === 'ar' ? 'الكل' : 'All Staff'}</option>
                {refUsers.map((u) => (
                  <option key={u.id} value={u.name}>
                    {lang === 'ar' ? u.name_ar : u.name}
                  </option>
                ))}
              </select>
            </div>

            {/* Find by number (F4) */}
            <div className="flex items-center gap-1.5">
              <span className="text-[#6B7280] font-medium whitespace-nowrap">
                {lang === 'ar' ? 'بحث بالرقم (F4)' : 'Find by number (F4)'}
              </span>
              <input
                ref={searchInputRef}
                type="text"
                value={filters.salesOrderNumber}
                onChange={(e) => updateFilter('salesOrderNumber', e.target.value)}
                placeholder={lang === 'ar' ? 'رقم الطلب / المستند...' : 'Order or Doc #...'}
                className="h-7 px-3 text-[11px] text-[#111827] border border-[#E5E7EB] rounded-full bg-[#FFFFFF] focus:outline-none focus:border-[#9CA3AF] w-44"
              />
            </div>

            {/* Quick Customer / SKU filter */}
            <input
              type="text"
              value={filters.customerName}
              onChange={(e) => updateFilter('customerName', e.target.value)}
              placeholder={lang === 'ar' ? 'العميل...' : 'Customer...'}
              className="h-7 px-3 text-[11px] text-[#111827] border border-[#E5E7EB] rounded-full bg-[#FFFFFF] focus:outline-none focus:border-[#9CA3AF] w-32"
            />

            {/* Quick Customer Holiday filter */}
            <select
              value={filters.customerHoliday}
              onChange={(e) => updateFilter('customerHoliday', e.target.value)}
              className="h-7 px-2.5 text-[11px] text-[#374151] border border-[#E5E7EB] rounded-full bg-[#FFFFFF] focus:outline-none focus:border-[#9CA3AF]"
              aria-label="Customer Holiday"
            >
              <option value="ALL">{lang === 'ar' ? 'عطلة العميل: الكل' : 'Customer Holiday: All'}</option>
              {['Friday', 'Saturday', 'Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday'].map((d) => (
                <option key={d} value={d}>{d}</option>
              ))}
              <option value="has_special_dates">{lang === 'ar' ? 'لها تواريخ عدم تسليم خاصة' : 'Special Non-Delivery Dates'}</option>
              <option value="conflict_only">{lang === 'ar' ? 'تعارض مع عطلة العميل' : 'Holiday Conflicts Only'}</option>
            </select>
          </div>

          {/* Right Mode Switch & Summary Metrics (Unboxed Clean Metadata) */}
          <div className="flex flex-wrap items-center gap-3 text-[11px]">
            {homeData && (
              <div className="hidden 2xl:flex items-center gap-2 text-[#6B7280] tabular-nums">
                <span>
                  {lang === 'ar' ? 'الطلبات' : 'Orders'}: <strong className="text-[#111827]">{homeData.kpis.totalOrders}</strong>
                </span>
                <span>·</span>
                <span>
                  {lang === 'ar' ? 'انتظار' : 'Pending'}: <strong className="text-[#B45309]">{homeData.kpis.pendingPicking}</strong>
                </span>
                <span>·</span>
                <span>
                  {lang === 'ar' ? 'مجهز' : 'Picked'}: <strong className="text-[#15803D]">{homeData.kpis.pickedOrders}</strong>
                </span>
                <span>·</span>
                <span>
                  {lang === 'ar' ? 'مشحون' : 'Shipped'}: <strong className="text-[#1D4ED8]">{homeData.kpis.shipped}</strong>
                </span>
                {homeData.kpis.exceptions > 0 && (
                  <>
                    <span>·</span>
                    <span>
                      {lang === 'ar' ? 'استثناءات' : 'Exceptions'}:{' '}
                      <strong className="text-[#B91C1C]">{homeData.kpis.exceptions}</strong>
                    </span>
                  </>
                )}
              </div>
            )}

            <div className="inline-flex items-center rounded-md bg-[#F3F4F6] p-0.5">
              <button
                type="button"
                onClick={() => setSubTab('control_center')}
                className={`px-2.5 py-1 text-[11px] font-medium rounded transition-colors ${
                  subTab === 'control_center' ? 'bg-[#FFFFFF] text-[#111827] shadow-2xs' : 'text-[#6B7280] hover:text-[#111827]'
                }`}
              >
                {lang === 'ar' ? 'الطلبات والفواتير' : 'Orders Grid'}
              </button>
              <button
                type="button"
                onClick={() => setSubTab('queues')}
                className={`px-2.5 py-1 text-[11px] font-medium rounded transition-colors ${
                  subTab === 'queues' ? 'bg-[#FFFFFF] text-[#111827] shadow-2xs' : 'text-[#6B7280] hover:text-[#111827]'
                }`}
              >
                {lang === 'ar' ? 'الاستلام والشحن' : 'Receiving & 3PL'}
              </button>
            </div>
          </div>
        </div>

        {/* Collapsible 20-Filter Advanced Drawer */}
        {subTab === 'control_center' && showExtendedFilters && (
          <div className="no-print px-4 py-3 border-b border-[#E5E7EB] bg-[#F9FAFB] space-y-2.5 text-xs">
            <div className="grid grid-cols-2 sm:grid-cols-4 xl:grid-cols-6 gap-2">
              <input
                type="text"
                value={filters.invoiceNumber}
                onChange={(e) => updateFilter('invoiceNumber', e.target.value)}
                placeholder={lang === 'ar' ? 'رقم الفاتورة' : 'Invoice #'}
                className="px-2.5 py-1.5 border border-[#E5E7EB] rounded bg-[#FFFFFF]"
              />
              <input
                type="text"
                value={filters.itemQuery}
                onChange={(e) => updateFilter('itemQuery', e.target.value)}
                placeholder={lang === 'ar' ? 'كود / اسم الصنف' : 'Item SKU / Name'}
                className="px-2.5 py-1.5 border border-[#E5E7EB] rounded bg-[#FFFFFF]"
              />
              <select
                value={filters.warehouseId}
                onChange={(e) => updateFilter('warehouseId', e.target.value)}
                className="px-2 py-1.5 border border-[#E5E7EB] rounded bg-[#FFFFFF]"
              >
                <option value="ALL">{lang === 'ar' ? 'كل المستودعات' : 'All Warehouses'}</option>
                {refWarehouses.map((w) => (
                  <option key={w.id} value={w.id}>
                    {w.code} — {lang === 'ar' ? w.name_ar : w.name}
                  </option>
                ))}
              </select>
              <select
                value={filters.orderStatus}
                onChange={(e) => updateFilter('orderStatus', e.target.value)}
                className="px-2 py-1.5 border border-[#E5E7EB] rounded bg-[#FFFFFF]"
              >
                <option value="ALL">{lang === 'ar' ? 'حالة الطلب (الكل)' : 'Order Status (All)'}</option>
                {['Draft', 'Pending Review', 'Approved', 'Allocated', 'Picking Pending', 'Picking In Progress', 'Picked', 'Packing In Progress', 'Ready to Ship', 'Shipped', 'Delivered', 'Closed', 'On Hold'].map((s) => (
                  <option key={s} value={s}>{s}</option>
                ))}
              </select>
              <select
                value={filters.pickingStatus}
                onChange={(e) => updateFilter('pickingStatus', e.target.value)}
                className="px-2 py-1.5 border border-[#E5E7EB] rounded bg-[#FFFFFF]"
              >
                <option value="ALL">{lang === 'ar' ? 'حالة التجهيز' : 'Picking Status'}</option>
                {['Not Picked', 'Picking Pending', 'Picking In Progress', 'Partially Picked', 'Fully Picked', 'Picking Reversed'].map((s) => (
                  <option key={s} value={s}>{s}</option>
                ))}
              </select>
              <select
                value={filters.packingStatus}
                onChange={(e) => updateFilter('packingStatus', e.target.value)}
                className="px-2 py-1.5 border border-[#E5E7EB] rounded bg-[#FFFFFF]"
              >
                <option value="ALL">{lang === 'ar' ? 'حالة التعبئة' : 'Packing Status'}</option>
                {['Not Packed', 'Packing In Progress', 'Packed', 'Packing Exception'].map((s) => (
                  <option key={s} value={s}>{s}</option>
                ))}
              </select>
              <select
                value={filters.shippingStatus}
                onChange={(e) => updateFilter('shippingStatus', e.target.value)}
                className="px-2 py-1.5 border border-[#E5E7EB] rounded bg-[#FFFFFF]"
              >
                <option value="ALL">{lang === 'ar' ? 'حالة الشحن' : 'Shipping Status'}</option>
                {['Not Shipped', 'Ready to Ship', 'Shipped', 'Partially Delivered', 'Delivered'].map((s) => (
                  <option key={s} value={s}>{s}</option>
                ))}
              </select>
              <select
                value={filters.deliveryMethod}
                onChange={(e) => updateFilter('deliveryMethod', e.target.value)}
                className="px-2 py-1.5 border border-[#E5E7EB] rounded bg-[#FFFFFF]"
              >
                <option value="ALL">{lang === 'ar' ? 'طريقة التسليم' : 'Delivery Method'}</option>
                <option value="Customer Warehouse Delivery">Customer Warehouse Delivery</option>
                <option value="Warehouse Delivery">Warehouse Delivery</option>
                <option value="Shipping Company">Shipping Company</option>
                <option value="Store Pickup">Store Pickup</option>
              </select>
              <select
                value={filters.invoiceWeekday}
                onChange={(e) => updateFilter('invoiceWeekday', e.target.value)}
                className="px-2 py-1.5 border border-[#E5E7EB] rounded bg-[#FFFFFF]"
              >
                <option value="ALL">{lang === 'ar' ? 'يوم الفاتورة' : 'Invoice Weekday'}</option>
                {['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'].map((d) => (
                  <option key={d} value={d}>{d}</option>
                ))}
              </select>
              <select
                value={filters.holidayFilter}
                onChange={(e) => updateFilter('holidayFilter', e.target.value)}
                className="px-2 py-1.5 border border-[#E5E7EB] rounded bg-[#FFFFFF]"
              >
                <option value="ALL">{lang === 'ar' ? 'العطلات وأيام العمل' : 'Holiday / Working Day'}</option>
                <option value="holiday_only">{lang === 'ar' ? 'عطلات رسمية فقط' : 'Official Holidays Only'}</option>
                <option value="non_working_only">{lang === 'ar' ? 'أيام الراحة فقط' : 'Non-Working Days Only'}</option>
                <option value="holiday_or_non_working">{lang === 'ar' ? 'عطلة أو غير عمل' : 'Holiday or Non-Working'}</option>
                <option value="working_only">{lang === 'ar' ? 'أيام العمل فقط' : 'Working Days Only'}</option>
              </select>
              <select
                value={filters.qtyState}
                onChange={(e) => updateFilter('qtyState', e.target.value)}
                className="px-2 py-1.5 border border-[#E5E7EB] rounded bg-[#FFFFFF]"
              >
                <option value="ALL">{lang === 'ar' ? 'حالة الكميات' : 'Qty Completion State'}</option>
                <option value="Complete">Complete</option>
                <option value="Partial">Partial</option>
                <option value="Pending">Pending</option>
              </select>
              <select
                value={filters.warehouseResponsible}
                onChange={(e) => updateFilter('warehouseResponsible', e.target.value)}
                className="px-2 py-1.5 border border-[#E5E7EB] rounded bg-[#FFFFFF]"
              >
                <option value="ALL">{lang === 'ar' ? 'مسؤول المستودع' : 'WH Responsible'}</option>
                {refUsers.map((u) => (
                  <option key={u.id} value={u.name}>
                    {lang === 'ar' ? u.name_ar : u.name}
                  </option>
                ))}
              </select>
              <select
                value={filters.deliveryDay}
                onChange={(e) => updateFilter('deliveryDay', e.target.value)}
                className="px-2 py-1.5 border border-[#E5E7EB] rounded bg-[#FFFFFF]"
              >
                <option value="ALL">{lang === 'ar' ? 'يوم التسليم' : 'Delivery Day'}</option>
                {['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'].map((d) => (
                  <option key={d} value={d}>{d}</option>
                ))}
              </select>
              <select
                value={filters.invoiceStatus}
                onChange={(e) => updateFilter('invoiceStatus', e.target.value)}
                className="px-2 py-1.5 border border-[#E5E7EB] rounded bg-[#FFFFFF]"
              >
                <option value="ALL">{lang === 'ar' ? 'حالة الفاتورة' : 'Invoice Status'}</option>
                <option value="Invoiced">{lang === 'ar' ? 'مفوترة' : 'Invoiced'}</option>
                <option value="Paid">Paid</option>
                <option value="Partial">Partial</option>
                <option value="Unpaid">Unpaid</option>
                <option value="Not Invoiced">{lang === 'ar' ? 'غير مفوترة' : 'Not Invoiced'}</option>
              </select>
              <select
                value={filters.deliveryStatus}
                onChange={(e) => updateFilter('deliveryStatus', e.target.value)}
                className="px-2 py-1.5 border border-[#E5E7EB] rounded bg-[#FFFFFF]"
              >
                <option value="ALL">{lang === 'ar' ? 'حالة التسليم' : 'Delivery Status'}</option>
                <option value="Not Shipped">Not Shipped</option>
                <option value="Ready to Ship">Ready to Ship</option>
                <option value="Shipped">Shipped</option>
                <option value="Partially Delivered">Partially Delivered</option>
                <option value="Delivered">Delivered</option>
              </select>
              <div className="flex items-center gap-1 border border-[#E5E7EB] rounded bg-[#FFFFFF] px-2 py-1">
                <span className="text-[10px] text-[#6B7280] whitespace-nowrap">{lang === 'ar' ? 'تاريخ الفاتورة' : 'Inv Date'}</span>
                <input
                  type="date"
                  value={filters.invoiceDateFrom}
                  onChange={(e) => updateFilter('invoiceDateFrom', e.target.value)}
                  className="text-[11px] bg-transparent w-full tabular-nums focus:outline-none"
                  aria-label="Invoice Date From"
                />
              </div>
              <div className="flex items-center gap-1 border border-[#E5E7EB] rounded bg-[#FFFFFF] px-2 py-1">
                <span className="text-[10px] text-[#6B7280] whitespace-nowrap">{lang === 'ar' ? 'إلى' : 'Inv To'}</span>
                <input
                  type="date"
                  value={filters.invoiceDateTo}
                  onChange={(e) => updateFilter('invoiceDateTo', e.target.value)}
                  className="text-[11px] bg-transparent w-full tabular-nums focus:outline-none"
                  aria-label="Invoice Date To"
                />
              </div>
              <div className="flex items-center gap-1 border border-[#E5E7EB] rounded bg-[#FFFFFF] px-2 py-1">
                <span className="text-[10px] text-[#6B7280] whitespace-nowrap">{lang === 'ar' ? 'تاريخ الطلب' : 'Ord Date'}</span>
                <input
                  type="date"
                  value={filters.orderDateFrom}
                  onChange={(e) => updateFilter('orderDateFrom', e.target.value)}
                  className="text-[11px] bg-transparent w-full tabular-nums focus:outline-none"
                  aria-label="Order Date From"
                />
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-[#E5E7EB]">
              <div className="flex flex-wrap items-center gap-3">
                <label className="inline-flex items-center gap-1.5 cursor-pointer text-[#374151]">
                  <input
                    type="checkbox"
                    checked={filters.hasRemainingQty}
                    onChange={(e) => updateFilter('hasRemainingQty', e.target.checked)}
                  />
                  <span>{lang === 'ar' ? 'بها كمية متبقية > 0' : 'Remaining Qty > 0'}</span>
                </label>
                <label className="inline-flex items-center gap-1.5 cursor-pointer text-[#374151]">
                  <input
                    type="checkbox"
                    checked={filters.notYetPicked}
                    onChange={(e) => updateFilter('notYetPicked', e.target.checked)}
                  />
                  <span>{lang === 'ar' ? 'لم يُجهز بعد' : 'Not Yet Picked'}</span>
                </label>
                <span className="text-[#6B7280] tabular-nums">
                  {lang === 'ar' ? 'المطابق:' : 'Matched:'} <strong>{total}</strong> ·{' '}
                  {lang === 'ar' ? 'غير مجهز:' : 'Unpicked:'} <strong>{summary.notYetPickedCount}</strong> ·{' '}
                  {lang === 'ar' ? 'متبقي:' : 'Remaining:'} <strong>{summary.withRemainingQtyCount}</strong>
                </span>
              </div>

              <div className="flex flex-wrap items-center gap-1.5">
                <input
                  type="text"
                  value={newFilterName}
                  onChange={(e) => setNewFilterName(e.target.value)}
                  placeholder={lang === 'ar' ? 'حفظ العرض باسم...' : 'Save view as...'}
                  className="px-2 py-1 border border-[#E5E7EB] rounded bg-[#FFFFFF] w-32"
                />
                <button
                  type="button"
                  onClick={handleSaveFilter}
                  className="px-2.5 py-1 rounded bg-[#F3F4F6] hover:bg-[#E5E7EB] text-[#111827] font-medium"
                >
                  {t.saveFilter}
                </button>
                {savedFilters.map((sf) => (
                  <span key={sf.id} className="inline-flex items-center rounded bg-[#FEF7B8] border border-[#E5C742]/50 text-[#111827]">
                    <button type="button" onClick={() => applySavedFilter(sf.filter_json)} className="px-2 py-1 hover:underline">
                      {sf.name}
                    </button>
                    <button
                      type="button"
                      onClick={() => deleteSavedFilter(sf.id)}
                      className="pe-1.5 text-[#6B7280] hover:text-[#B91C1C]"
                      aria-label="Delete saved view"
                    >
                      ×
                    </button>
                  </span>
                ))}
                {activeFilterCount > 0 && (
                  <button
                    type="button"
                    onClick={clearAllFilters}
                    className="px-2.5 py-1 rounded text-[#B91C1C] hover:bg-[#FEF2F2] font-medium"
                  >
                    {t.clearAll}
                  </button>
                )}
              </div>
            </div>
          </div>
        )}

        {/* Operation Feedback Banner */}
        {bulkBanner && (
          <div
            className={`no-print px-4 py-2 border-b text-xs font-medium flex items-center justify-between ${
              bulkBanner.ok
                ? 'bg-[#F0FDF4] border-[#BBF7D0] text-[#15803D]'
                : 'bg-[#FEF2F2] border-[#FECACA] text-[#B91C1C]'
            }`}
          >
            <span>{bulkBanner.text}</span>
            <button type="button" onClick={() => setBulkBanner(null)} className="text-xs underline">
              {t.close}
            </button>
          </div>
        )}

        {subTab === 'control_center' ? (
          <>
            {/* Section Micro-Label + Batch Selection Banner */}
            <div className="px-4 pt-2.5 pb-1 flex flex-wrap items-center justify-between gap-2 text-[11px] text-[#6B7280]">
              <span className="font-medium">
                {lang === 'ar' ? 'الطلبات والمستندات التشغيلية' : 'Orders & Fulfillment Documents'}
              </span>
              <div className="no-print flex items-center gap-2.5">
                {selectedIds.length > 0 && (
                  <span className="text-[#0F172A] font-semibold tabular-nums">
                    {selectedIds.length} {t.selectedOrders}
                  </span>
                )}
                {total > displayedOrders.length && selectedIds.length < total && (
                  <button
                    type="button"
                    disabled={selectingAllMatching}
                    onClick={handleSelectAllMatchingFilters}
                    className="inline-flex items-center gap-1 text-[#0F172A] font-semibold underline hover:text-[#334155] disabled:opacity-50"
                  >
                    {selectingAllMatching ? <ButtonSpinner /> : null}
                    <span>
                      {lang === 'ar'
                        ? `تحديد كل المطابق للفلاتر (${total})`
                        : `Select all ${total} matching filters`}
                    </span>
                  </button>
                )}
              </div>
            </div>

            {/* UPPER MASTER DATA GRID */}
            <div className="overflow-x-auto w-full">
              <table className="w-full text-xs text-start border-collapse">
                <thead className="border-b border-[#E5E7EB] text-[#1F2937] bg-[#FFFFFF]">
                  <tr>
                    <th className="no-print px-3 py-2 text-start font-semibold text-[11px] w-10 whitespace-nowrap">
                      <label className="inline-flex items-center gap-1 cursor-pointer">
                        <input type="checkbox" checked={allVisibleSelected} onChange={toggleSelectAllVisible} />
                        <span>{lang === 'ar' ? 'تحديد' : 'Inc.'}</span>
                      </label>
                    </th>
                    <th className="px-2.5 py-2 text-center font-semibold text-[11px] whitespace-nowrap">
                      {lang === 'ar' ? 'بالمخزن' : 'In WH'}
                    </th>
                    {activeColumns.map((col) => {
                      const sortKey = col.id === 'customer_holiday' ? 'customer_weekly_holiday' : col.id;
                      const sortable = [
                        'order_number',
                        'status',
                        'picking_status',
                        'packing_status',
                        'shipping_status',
                        'order_date',
                        'total_amount',
                        'customer_weekly_holiday',
                      ].includes(sortKey);
                      return (
                        <th
                          key={col.id}
                          className={`px-3 py-2 text-start font-semibold text-[11px] whitespace-nowrap select-none ${
                            sortable ? 'cursor-pointer hover:text-[#000000]' : ''
                          }`}
                          onClick={() => sortable && toggleSort(sortKey)}
                        >
                          {lang === 'ar' ? col.ar : col.en}
                          {sortBy === sortKey && (
                            <span className="ms-1 text-[10px] text-[#9CA3AF]">{sortDir === 'ASC' ? '↑' : '↓'}</span>
                          )}
                        </th>
                      );
                    })}
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#F1F5F9]">
                  {loading && displayedOrders.length === 0 ? (
                    <TableSkeleton cols={activeColumns.length + 2} rows={6} />
                  ) : displayedOrders.length === 0 ? (
                    <tr>
                      <td colSpan={activeColumns.length + 2} className="px-4 py-8 text-center text-[#6B7280]">
                        {t.noRecords}
                      </td>
                    </tr>
                  ) : (
                    (groupByHoliday ? groupedDisplayedOrders : [['__FLAT__', displayedOrders] as const]).map(
                      ([groupName, groupRows]) => (
                        <React.Fragment key={groupName}>
                          {groupByHoliday && (
                            <tr className="bg-[#F1F5F9] border-y border-[#E2E8F0]">
                              <td
                                colSpan={activeColumns.length + 2}
                                className="px-3 py-2 text-[11px] font-bold text-[#0F172A]"
                              >
                                <span className="inline-flex items-center gap-1.5">
                                  <Calendar className="w-3.5 h-3.5 text-[#475569]" />
                                  <span>
                                    {lang === 'ar' ? 'عطلة العميل:' : 'Customer Holiday:'} {groupName}
                                  </span>
                                  <span className="text-[#64748B] font-normal tabular-nums">({groupRows.length})</span>
                                </span>
                              </td>
                            </tr>
                          )}
                          {groupRows.map((o) => {
                            const oid = String(o.id);
                            const checked = selectedIds.includes(oid);
                            const isFocused = focusedOrderId === oid;
                            const verified = isRowInWarehouseVerified(o);
                            const whList = (o.line_warehouse_ids as string[]) || [String(o.warehouse_id)];
                            const specialDates = Array.isArray(o.customer_special_non_delivery_dates)
                              ? (o.customer_special_non_delivery_dates as string[])
                              : [];

                            return (
                              <tr
                                key={oid}
                                onClick={() => setFocusedOrderId(oid)}
                                onDoubleClick={() => onInspectOrder(oid)}
                                className={`cursor-pointer transition-colors ${
                                  isFocused
                                    ? 'bg-[#FEFCE8]/70'
                                    : checked
                                    ? 'bg-[#F8FAFC]'
                                    : 'hover:bg-[#F9FAFB]'
                                }`}
                              >
                                <td className="no-print px-3 py-2" onClick={(e) => e.stopPropagation()}>
                                  <input
                                    type="checkbox"
                                    checked={checked}
                                    onChange={() => toggleRowSelection(oid, String(o.order_number))}
                                    aria-label={`Select ${o.order_number}`}
                                  />
                                </td>
                                <td className="px-2.5 py-2 text-center">
                                  {verified ? (
                                    <span
                                      className="inline-flex items-center justify-center w-4 h-4 rounded-[3px] bg-[#FEF3C7] text-[#B45309] text-[10px] font-bold"
                                      title={lang === 'ar' ? 'تم التحقق بالمستودع' : 'Verified in Warehouse'}
                                    >
                                      ✓
                                    </span>
                                  ) : (
                                    <span className="inline-block w-3.5 h-3.5 rounded-[3px] border border-[#D1D5DB] align-middle" />
                                  )}
                                </td>
                                {activeColumns.map((col) => {
                                  switch (col.id) {
                                    case 'status':
                                      return (
                                        <td key={col.id} className="px-3 py-2 whitespace-nowrap">
                                          <StatusIndicator status={String(o.status)} />
                                        </td>
                                      );
                                    case 'order_number':
                                      return (
                                        <td key={col.id} className="px-3 py-2 font-mono text-[11px] font-medium text-[#374151] whitespace-nowrap">
                                          {String(o.order_number)}
                                        </td>
                                      );
                                    case 'order_date':
                                      return (
                                        <td key={col.id} className="px-3 py-2 tabular-nums text-[11px] text-[#6B7280] whitespace-nowrap">
                                          {String(o.order_date || '—').slice(0, 16)}
                                        </td>
                                      );
                                    case 'confirm_date':
                                      return (
                                        <td key={col.id} className="px-3 py-2 tabular-nums text-[11px] text-[#6B7280] whitespace-nowrap">
                                          {String(o.confirm_date || o.approval_date || '—').slice(0, 16)}
                                        </td>
                                      );
                                    case 'delivery_date':
                                      return (
                                        <td key={col.id} className="px-3 py-2 tabular-nums text-[11px] text-[#6B7280] whitespace-nowrap">
                                          {String(o.delivery_date || o.required_delivery_date || '—').slice(0, 16)}
                                        </td>
                                      );
                                    case 'invoice_number':
                                      return (
                                        <td key={col.id} className="px-3 py-2 font-mono text-[11px] text-[#374151] whitespace-nowrap">
                                          {o.invoice_number ? String(o.invoice_number) : '—'}
                                        </td>
                                      );
                                    case 'customer':
                                      return (
                                        <td key={col.id} className="px-3 py-2 text-[11px] text-[#1F2937] max-w-44 truncate">
                                          {lang === 'ar' ? String(o.customer_name_ar) : String(o.customer_name)}
                                          {Number(o.customer_on_hold) === 1 && (
                                            <span className="ms-1 text-[10px] font-semibold text-[#B91C1C]">HOLD</span>
                                          )}
                                        </td>
                                      );
                                    case 'customer_holiday':
                                      return (
                                        <td key={col.id} className="px-3 py-2 text-[11px] whitespace-nowrap">
                                          <div className="inline-flex items-center gap-1">
                                            <span
                                              className={`inline-flex items-center gap-1 font-medium ${
                                                o.is_customer_holiday_conflict
                                                  ? 'text-[#991B1B] bg-[#FEE2E2] border border-[#FECACA] px-1.5 py-0.5 rounded'
                                                  : 'text-[#334155]'
                                              }`}
                                              title={
                                                o.customer_delivery_restrictions
                                                  ? String(o.customer_delivery_restrictions)
                                                  : String(o.effective_customer_holiday || o.customer_weekly_holiday || 'Friday')
                                              }
                                            >
                                              {o.is_customer_holiday_conflict ? (
                                                <CalendarOff className="w-3 h-3" />
                                              ) : (
                                                <Calendar className="w-3 h-3 text-[#64748B]" />
                                              )}
                                              <span>{String(o.customer_weekly_holiday || 'Friday')}</span>
                                            </span>
                                            {specialDates.length > 0 && (
                                              <span
                                                className="text-[10px] font-mono text-[#92400E] bg-[#FEF3C7] border border-[#FDE68A] px-1 rounded"
                                                title={specialDates.join(', ')}
                                              >
                                                +{specialDates.length}
                                              </span>
                                            )}
                                          </div>
                                        </td>
                                      );
                                    case 'warehouses':
                                      return (
                                        <td key={col.id} className="px-3 py-2 font-mono text-[11px] text-[#4B5563] whitespace-nowrap">
                                          {whList.join(', ')}
                                        </td>
                                      );
                                    case 'picking_status':
                                      return (
                                        <td key={col.id} className="px-3 py-2 whitespace-nowrap">
                                          <StatusIndicator status={String(o.picking_status)} />
                                        </td>
                                      );
                                    case 'packing_status':
                                      return (
                                        <td key={col.id} className="px-3 py-2 whitespace-nowrap">
                                          <StatusIndicator status={String(o.packing_status)} />
                                        </td>
                                      );
                                    case 'shipping_status':
                                      return (
                                        <td key={col.id} className="px-3 py-2 whitespace-nowrap">
                                          <StatusIndicator status={String(o.shipping_status)} />
                                        </td>
                                      );
                                    case 'qty_progress':
                                      return (
                                        <td key={col.id} className="px-3 py-2 tabular-nums text-[11px] whitespace-nowrap">
                                          <span className="text-[#1D4ED8] font-medium">{String(o.total_ordered_qty)}</span>
                                          <span className="text-[#D1D5DB]"> / </span>
                                          <span className="text-[#15803D] font-medium">{String(o.total_picked_qty)}</span>
                                          <span className="text-[#D1D5DB]"> / </span>
                                          <span className={Number(o.remaining_pick_qty) > 0 ? 'text-[#B91C1C] font-semibold' : 'text-[#6B7280]'}>
                                            {String(o.remaining_pick_qty)}
                                          </span>
                                        </td>
                                      );
                                    case 'assigned_user':
                                      return (
                                        <td key={col.id} className="px-3 py-2 text-[11px] text-[#4B5563] whitespace-nowrap max-w-36 truncate">
                                          {String(o.assigned_display || '—')}
                                        </td>
                                      );
                                    case 'wh_responsible':
                                      return (
                                        <td key={col.id} className="px-3 py-2 text-[11px] text-[#6B7280] whitespace-nowrap">
                                          {String(o.warehouse_responsible_display || '—')}
                                        </td>
                                      );
                                    case 'delivery_method':
                                      return (
                                        <td key={col.id} className="px-3 py-2 text-[11px] text-[#6B7280] whitespace-nowrap">
                                          {String(o.delivery_method || '—')}
                                        </td>
                                      );
                                    case 'calendar_flag':
                                      return (
                                        <td key={col.id} className="px-3 py-2 text-[11px] whitespace-nowrap text-[#4B5563]">
                                          {String(o.invoice_weekday_name || '—')}
                                          {o.is_holiday ? (
                                            <span className="ms-1 text-[10px] font-semibold text-[#B91C1C]">
                                              ({String(o.holiday_name || 'Holiday')})
                                            </span>
                                          ) : null}
                                        </td>
                                      );
                                    case 'total_amount':
                                      return (
                                        <td key={col.id} className="px-3 py-2 whitespace-nowrap font-medium text-[11px]">
                                          <FinancialCell value={o.total_amount} canView={canViewFinance} />
                                        </td>
                                      );
                                    default:
                                      return <td key={col.id} className="px-3 py-2">—</td>;
                                  }
                                })}
                              </tr>
                            );
                          })}
                        </React.Fragment>
                      )
                    )
                  )}
                </tbody>
              </table>
            </div>

            {/* MID-TABLE ACTION TOOLBAR (Signature Intekey WMS Flat Grey Action Strip) */}
            <div className="no-print px-4 py-2 border-t border-b border-[#E5E7EB] bg-[#FFFFFF] flex flex-wrap items-center justify-between gap-2 text-xs relative">
              {/* Left Utility Actions */}
              <div className="flex flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => setShowExtendedFilters((v) => !v)}
                  className={`px-2.5 py-1 rounded text-[11px] font-medium transition-colors ${
                    showExtendedFilters || activeFilterCount > 0
                      ? 'bg-[#FEF7B8] text-[#111827] border border-[#E5C742]'
                      : 'bg-[#F3F4F6] text-[#374151] hover:bg-[#E5E7EB]'
                  }`}
                >
                  {lang === 'ar' ? 'فلاتر' : 'Filters'}
                  {activeFilterCount > 0 ? ` (${activeFilterCount})` : ''}
                </button>

                <button
                  type="button"
                  onClick={() => setShowColumnMenu((v) => !v)}
                  className="px-2.5 py-1 rounded bg-[#F3F4F6] hover:bg-[#E5E7EB] text-[#374151] text-[11px] font-medium transition-colors"
                >
                  {t.columns}
                </button>

                {showColumnMenu && (
                  <div className="absolute start-4 top-10 z-30 w-56 bg-[#FFFFFF] border border-[#E5E7EB] rounded-lg shadow-lg p-3 space-y-1.5 text-xs">
                    <div className="flex items-center justify-between pb-1.5 border-b border-[#E5E7EB] font-semibold text-[#111827]">
                      <span>{lang === 'ar' ? 'الأعمدة المعروضة' : 'Visible Columns'}</span>
                      <button type="button" onClick={() => setShowColumnMenu(false)} className="text-[#6B7280] hover:text-[#111827]">
                        ×
                      </button>
                    </div>
                    <div className="max-h-60 overflow-y-auto space-y-1">
                      {CONTROL_CENTER_COLUMNS.filter((c) => !c.financeOnly || canViewFinance).map((col) => (
                        <label key={col.id} className="flex items-center gap-2 py-0.5 cursor-pointer hover:text-[#111827]">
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
                  onClick={() => setGroupByHoliday((v) => !v)}
                  className={`inline-flex items-center gap-1 px-2.5 py-1 rounded text-[11px] font-medium transition-colors ${
                    groupByHoliday
                      ? 'bg-[#0F172A] text-white'
                      : 'bg-[#F3F4F6] hover:bg-[#E5E7EB] text-[#374151]'
                  }`}
                >
                  <Layers className="w-3 h-3" />
                  <span>{lang === 'ar' ? 'تجميع حسب العطلة' : 'Group by Holiday'}</span>
                </button>

                <button
                  type="button"
                  onClick={() => exportRowsToCsv('orders_control_center.csv', displayedOrders)}
                  className="px-2.5 py-1 rounded bg-[#F3F4F6] hover:bg-[#E5E7EB] text-[#374151] text-[11px] font-medium transition-colors"
                >
                  CSV
                </button>

                <button
                  type="button"
                  onClick={loadAll}
                  disabled={loading}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-[#F3F4F6] hover:bg-[#E5E7EB] text-[#374151] text-[11px] font-medium transition-colors"
                >
                  {loading ? <ButtonSpinner /> : null}
                  <span>{t.refresh}</span>
                </button>
              </div>

              {/* Right Operational Action Buttons */}
              <div className="flex flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => setActiveOnly((v) => !v)}
                  className={`px-3 py-1 rounded text-[11px] font-medium transition-colors ${
                    activeOnly
                      ? 'bg-[#FEF7B8] text-[#111827] border border-[#E5C742]'
                      : 'bg-[#F3F4F6] hover:bg-[#E5E7EB] text-[#374151]'
                  }`}
                >
                  {activeOnly ? '✓ ' : ''}
                  {lang === 'ar' ? 'النشطة فقط' : 'Active'}
                </button>

                {selectedIds.length > 0 && user.permissions.includes('print.execute') && canViewFinance && (
                  <button
                    type="button"
                    onClick={() => {
                      const refs = getSelectedOrderRefs();
                      onPrintOrder(
                        refs,
                        'customer_invoice',
                        `${lang === 'ar' ? 'طباعة مجمعة للفواتير' : 'Batch Customer Invoices'} (${refs.length})`
                      );
                    }}
                    className="inline-flex items-center gap-1 px-3 py-1 rounded bg-[#0F172A] hover:bg-[#1E293B] text-white text-[11px] font-semibold transition-colors"
                  >
                    <Printer className="w-3 h-3" />
                    <span>
                      {lang === 'ar'
                        ? `طباعة فواتير (${selectedIds.length})`
                        : `Batch Print Invoices (${selectedIds.length})`}
                    </span>
                  </button>
                )}

                {selectedIds.length > 0 && user.permissions.includes('print.execute') && !canViewFinance && (
                  <button
                    type="button"
                    onClick={() => {
                      const refs = getSelectedOrderRefs();
                      onPrintOrder(
                        refs,
                        'picking_list',
                        `${lang === 'ar' ? 'طباعة مجمعة لأذون التجهيز' : 'Batch Picking Lists'} (${refs.length})`
                      );
                    }}
                    className="inline-flex items-center gap-1 px-3 py-1 rounded bg-[#0F172A] hover:bg-[#1E293B] text-white text-[11px] font-semibold transition-colors"
                  >
                    <Printer className="w-3 h-3" />
                    <span>
                      {lang === 'ar'
                        ? `طباعة أذون تجهيز (${selectedIds.length})`
                        : `Batch Print Picks (${selectedIds.length})`}
                    </span>
                  </button>
                )}

                {focusedOrderSummary && (
                  <button
                    type="button"
                    onClick={() => onInspectOrder(String(focusedOrderSummary.id))}
                    className="px-3 py-1 rounded bg-[#F3F4F6] hover:bg-[#E5E7EB] text-[#1F2937] text-[11px] font-medium transition-colors"
                  >
                    {lang === 'ar' ? 'عرض التفاصيل' : 'Inspect'}
                  </button>
                )}

                {user.permissions.includes('orders.write') && (
                  <button
                    type="button"
                    onClick={() => onNavigate('sales')}
                    className="px-3 py-1 rounded bg-[#F3F4F6] hover:bg-[#E5E7EB] text-[#1F2937] text-[11px] font-medium transition-colors"
                  >
                    {lang === 'ar' ? 'إضافة طلب' : 'Add Order'}
                  </button>
                )}

                {user.permissions.includes('operations.review') && (selectedIds.length > 0 || focusedOrderSummary) && (
                  <button
                    type="button"
                    onClick={() =>
                      initiateBulkAction(
                        'approve',
                        lang === 'ar' ? 'اعتماد الطلبات' : 'Approve Orders',
                        selectedIds.length > 0 ? selectedIds : focusedOrderSummary ? [String(focusedOrderSummary.id)] : []
                      )
                    }
                    className="px-3 py-1 rounded bg-[#F3F4F6] hover:bg-[#E5E7EB] text-[#15803D] text-[11px] font-medium transition-colors"
                  >
                    {lang === 'ar' ? 'اعتماد' : 'Approve'}
                  </button>
                )}

                {user.permissions.includes('allocation.execute') && (selectedIds.length > 0 || focusedOrderSummary) && (
                  <button
                    type="button"
                    onClick={() =>
                      initiateBulkAction(
                        'allocate',
                        lang === 'ar' ? 'تخصيص المخزون' : 'Allocate Stock',
                        selectedIds.length > 0 ? selectedIds : focusedOrderSummary ? [String(focusedOrderSummary.id)] : []
                      )
                    }
                    className="px-3 py-1 rounded bg-[#F3F4F6] hover:bg-[#E5E7EB] text-[#1D4ED8] text-[11px] font-medium transition-colors"
                  >
                    {lang === 'ar' ? 'تخصيص' : 'Allocate'}
                  </button>
                )}

                {user.permissions.includes('picking.execute') && focusedOrderSummary && ['Allocated', 'Picking Pending'].includes(String(focusedOrderSummary.status)) && (
                  <button
                    type="button"
                    onClick={() => handleQuickCreatePick(focusedOrderSummary)}
                    className="px-3 py-1 rounded bg-[#F3F4F6] hover:bg-[#E5E7EB] text-[#1F2937] text-[11px] font-medium transition-colors"
                  >
                    {lang === 'ar' ? 'إصدار تجهيز' : 'Create Pick'}
                  </button>
                )}

                {focusedOrderSummary && selectedIds.length === 0 && user.permissions.includes('print.execute') && (
                  <button
                    type="button"
                    onClick={() =>
                      onPrintOrder(
                        String(focusedOrderSummary.order_number),
                        canViewFinance ? 'customer_invoice' : 'picking_list'
                      )
                    }
                    className="inline-flex items-center gap-1 px-3 py-1 rounded bg-[#F3F4F6] hover:bg-[#E5E7EB] text-[#1F2937] text-[11px] font-medium transition-colors"
                  >
                    <Printer className="w-3 h-3" />
                    <span>{canViewFinance ? (lang === 'ar' ? 'طباعة الفاتورة' : 'Print Invoice') : (lang === 'ar' ? 'طباعة التجهيز' : 'Print Pick')}</span>
                  </button>
                )}

                {selectedIds.length > 0 && (
                  <button
                    type="button"
                    onClick={() => setSelectedIds([])}
                    className="px-3 py-1 rounded bg-[#F3F4F6] hover:bg-[#E5E7EB] text-[#B91C1C] text-[11px] font-medium transition-colors"
                  >
                    {lang === 'ar' ? 'إلغاء التحديد' : 'Clear'}
                  </button>
                )}
              </div>
            </div>

            <PaginationBar page={page} pageSize={pageSize} total={total} onPageChange={setPage} lang={lang} />

            {/* LOWER MASTER-DETAIL PANEL (Exact Intekey WMS Sub-Tabs & Outlined Qty/Variance Grid) */}
            <div className="border-t-2 border-[#E5E7EB] bg-[#FFFFFF]">
              {/* Sub-Tab Bar */}
              <div className="no-print px-4 pt-2 border-b border-[#E5E7EB] flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-1 overflow-x-auto no-scrollbar">
                  {(
                    [
                      { id: 'lines', en: 'Document Lines', ar: 'بنود المستند' },
                      { id: 'picking', en: 'Picking Tasks', ar: 'مهام التجهيز' },
                      { id: 'history', en: 'Workflow History', ar: 'سجل الحركات' },
                      { id: 'print_log', en: 'Print Audit', ar: 'سجل الطباعة' },
                    ] as const
                  ).map((tb) => {
                    const active = detailTab === tb.id;
                    return (
                      <button
                        key={tb.id}
                        type="button"
                        onClick={() => setDetailTab(tb.id)}
                        className={`px-3 py-1.5 text-xs whitespace-nowrap rounded-t transition-colors ${
                          active
                            ? 'bg-[#F3F4F6] text-[#111827] font-semibold border-b-2 border-[#111827]'
                            : 'text-[#6B7280] hover:text-[#111827] font-medium'
                        }`}
                      >
                        {lang === 'ar' ? tb.ar : tb.en}
                      </button>
                    );
                  })}
                </div>

                {focusedOrderDetail && (
                  <div className="text-[11px] text-[#6B7280] pb-1.5 flex items-center gap-2 tabular-nums">
                    <span className="font-mono font-semibold text-[#111827]">
                      {String(focusedOrderDetail.order_number)}
                    </span>
                    <span>·</span>
                    <span>
                      {lang === 'ar'
                        ? String(focusedOrderDetail.customer_name_ar || focusedOrderDetail.customer_name)
                        : String(focusedOrderDetail.customer_name)}
                    </span>
                    <span>·</span>
                    <span>{String(focusedOrderDetail.delivery_method || '—')}</span>
                  </div>
                )}
              </div>

              {/* Detail Table Body */}
              <div className="overflow-x-auto w-full min-h-44">
                {!focusedOrderId ? (
                  <div className="px-4 py-10 text-center text-xs text-[#6B7280]">
                    {lang === 'ar' ? 'اختر طلباً من الجدول أعلاه لعرض بنوده وتفاصيله.' : 'Select a document row above to inspect its lines and fulfillment status.'}
                  </div>
                ) : detailLoading ? (
                  <CenteredSpinner size="md" />
                ) : detailTab === 'lines' ? (
                  <table className="w-full text-xs text-start border-collapse">
                    <thead className="border-b border-[#E5E7EB] text-[#1F2937] bg-[#FFFFFF]">
                      <tr>
                        <th className="px-3 py-2 text-start font-semibold text-[11px] w-10">№</th>
                        <th className="px-3 py-2 text-start font-semibold text-[11px]">{lang === 'ar' ? 'اسم الصنف' : 'Item Name'}</th>
                        <th className="px-3 py-2 text-start font-semibold text-[11px]">{lang === 'ar' ? 'الكود' : 'SKU'}</th>
                        <th className="px-3 py-2 text-start font-semibold text-[11px]">{lang === 'ar' ? 'المستودع' : 'Warehouse'}</th>
                        <th className="px-3 py-2 text-start font-semibold text-[11px]">{lang === 'ar' ? 'الحالة' : 'Line Status'}</th>
                        <th className="px-3 py-2 text-center font-semibold text-[11px]">{lang === 'ar' ? 'الكمية المخططة' : 'Planned Qty'}</th>
                        <th className="px-3 py-2 text-center font-semibold text-[11px]">{lang === 'ar' ? 'تم التجهيز' : 'Picked Qty'}</th>
                        <th className="px-3 py-2 text-center font-semibold text-[11px]">{lang === 'ar' ? 'الفروقات / المتبقي' : 'Variance / Rem'}</th>
                        {canViewFinance && (
                          <>
                            <th className="px-3 py-2 text-end font-semibold text-[11px]">{lang === 'ar' ? 'سعر الوحدة' : 'Unit Price'}</th>
                            <th className="px-3 py-2 text-end font-semibold text-[11px]">{lang === 'ar' ? 'الإجمالي' : 'Line Total'}</th>
                          </>
                        )}
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#F1F5F9]">
                      {detailLines.length === 0 ? (
                        <tr>
                          <td colSpan={canViewFinance ? 10 : 8} className="px-4 py-8 text-center text-[#6B7280]">
                            {showVarianceOnly
                              ? lang === 'ar'
                                ? 'لا توجد فروقات كمية لهذا الطلب.'
                                : 'No quantity variances for this document.'
                              : t.noRecords}
                          </td>
                        </tr>
                      ) : (
                        detailLines.map((line, idx) => {
                          const planned = Number(line.ordered_qty || 0);
                          const picked = Number(line.picked_qty || 0);
                          const diff = picked - planned;
                          return (
                            <tr key={String(line.id)} className="hover:bg-[#F9FAFB]">
                              <td className="px-3 py-2 text-[11px] text-[#9CA3AF] tabular-nums">{idx + 1}</td>
                              <td className="px-3 py-2 text-[11px] text-[#1F2937] font-medium">
                                {String(line.item_name || line.item_code)}
                              </td>
                              <td className="px-3 py-2 font-mono text-[11px] text-[#6B7280] whitespace-nowrap">
                                {String(line.item_code)}
                              </td>
                              <td className="px-3 py-2 font-mono text-[11px] text-[#6B7280] whitespace-nowrap">
                                {String(line.warehouse_id)}
                              </td>
                              <td className="px-3 py-2 whitespace-nowrap">
                                <StatusIndicator status={String(line.line_status || 'Open')} />
                              </td>
                              {/* Blue Outlined Planned Qty Box (Matching Screenshot) */}
                              <td className="px-3 py-2 text-center">
                                <span className="inline-flex items-center justify-center min-w-8 px-2 py-0.5 rounded-[4px] border border-[#93C5FD] text-[#1D4ED8] bg-[#EFF6FF]/40 text-[11px] font-medium tabular-nums">
                                  {planned}
                                </span>
                              </td>
                              {/* Green Outlined Picked Qty Box (Matching Screenshot) */}
                              <td className="px-3 py-2 text-center">
                                {picked > 0 ? (
                                  <span className="inline-flex items-center justify-center min-w-8 px-2 py-0.5 rounded-[4px] border border-[#86EFAC] text-[#15803D] bg-[#F0FDF4]/50 text-[11px] font-medium tabular-nums">
                                    {picked}
                                  </span>
                                ) : (
                                  <span className="text-[#9CA3AF] tabular-nums">0</span>
                                )}
                              </td>
                              {/* Red Outlined Variance / Remaining Box (Matching Screenshot) */}
                              <td className="px-3 py-2 text-center">
                                {diff !== 0 ? (
                                  <span className="inline-flex items-center justify-center min-w-8 px-2 py-0.5 rounded-[4px] border border-[#FCA5A5] text-[#B91C1C] bg-[#FEF2F2]/50 text-[11px] font-medium tabular-nums">
                                    {diff}
                                  </span>
                                ) : (
                                  <span className="text-[#9CA3AF] tabular-nums">0</span>
                                )}
                              </td>
                              {canViewFinance && (
                                <>
                                  <td className="px-3 py-2 text-end tabular-nums text-[11px]">
                                    <FinancialCell value={line.unit_price} canView={canViewFinance} />
                                  </td>
                                  <td className="px-3 py-2 text-end tabular-nums text-[11px] font-medium">
                                    <FinancialCell value={line.line_total} canView={canViewFinance} />
                                  </td>
                                </>
                              )}
                            </tr>
                          );
                        })
                      )}
                    </tbody>
                  </table>
                ) : detailTab === 'picking' ? (
                  <table className="w-full text-xs text-start border-collapse">
                    <thead className="border-b border-[#E5E7EB] text-[#1F2937]">
                      <tr>
                        <th className="px-3 py-2 text-start font-semibold text-[11px]">{lang === 'ar' ? 'رقم التجهيز' : 'Pick #'}</th>
                        <th className="px-3 py-2 text-start font-semibold text-[11px]">{t.warehouse}</th>
                        <th className="px-3 py-2 text-start font-semibold text-[11px]">{t.status}</th>
                        <th className="px-3 py-2 text-start font-semibold text-[11px]">{lang === 'ar' ? 'المُجهز' : 'Picker'}</th>
                        <th className="px-3 py-2 text-start font-semibold text-[11px]">{lang === 'ar' ? 'تاريخ الإنشاء' : 'Created'}</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#F1F5F9]">
                      {detailPickingOrders.length === 0 ? (
                        <tr>
                          <td colSpan={5} className="px-4 py-8 text-center text-[#6B7280]">{t.noRecords}</td>
                        </tr>
                      ) : (
                        detailPickingOrders.map((pk) => (
                          <tr key={String(pk.id)} className="hover:bg-[#F9FAFB]">
                            <td className="px-3 py-2 font-mono font-medium text-[#111827]">{String(pk.picking_number)}</td>
                            <td className="px-3 py-2 font-mono text-[#6B7280]">{String(pk.warehouse_id)}</td>
                            <td className="px-3 py-2"><StatusIndicator status={String(pk.status)} /></td>
                            <td className="px-3 py-2 text-[#374151]">{String(pk.assigned_picker_name || '—')}</td>
                            <td className="px-3 py-2 tabular-nums text-[#6B7280]">{String(pk.created_at || '—')}</td>
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                ) : detailTab === 'history' ? (
                  <table className="w-full text-xs text-start border-collapse">
                    <thead className="border-b border-[#E5E7EB] text-[#1F2937]">
                      <tr>
                        <th className="px-3 py-2 text-start font-semibold text-[11px]">{lang === 'ar' ? 'التوقيت' : 'Timestamp'}</th>
                        <th className="px-3 py-2 text-start font-semibold text-[11px]">{lang === 'ar' ? 'الانتقال' : 'Transition'}</th>
                        <th className="px-3 py-2 text-start font-semibold text-[11px]">{lang === 'ar' ? 'بواسطة' : 'Actor'}</th>
                        <th className="px-3 py-2 text-start font-semibold text-[11px]">{lang === 'ar' ? 'السبب' : 'Reason'}</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#F1F5F9]">
                      {detailHistory.length === 0 ? (
                        <tr>
                          <td colSpan={4} className="px-4 py-8 text-center text-[#6B7280]">{t.noRecords}</td>
                        </tr>
                      ) : (
                        detailHistory.map((h) => (
                          <tr key={String(h.id)} className="hover:bg-[#F9FAFB]">
                            <td className="px-3 py-2 tabular-nums text-[#6B7280]">{String(h.changed_at)}</td>
                            <td className="px-3 py-2 font-medium text-[#111827]">
                              {String(h.from_status || '—')} → {String(h.to_status)}
                            </td>
                            <td className="px-3 py-2 text-[#374151]">{String(h.changed_by_name)}</td>
                            <td className="px-3 py-2 text-[#6B7280]">{String(h.reason || '—')}</td>
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                ) : (
                  <table className="w-full text-xs text-start border-collapse">
                    <thead className="border-b border-[#E5E7EB] text-[#1F2937]">
                      <tr>
                        <th className="px-3 py-2 text-start font-semibold text-[11px]">{lang === 'ar' ? 'وقت الطباعة' : 'Printed At'}</th>
                        <th className="px-3 py-2 text-start font-semibold text-[11px]">{lang === 'ar' ? 'المستند' : 'Document'}</th>
                        <th className="px-3 py-2 text-start font-semibold text-[11px]">{lang === 'ar' ? 'المرجع' : 'Ref #'}</th>
                        <th className="px-3 py-2 text-start font-semibold text-[11px]">{lang === 'ar' ? 'الإصدار' : 'Version'}</th>
                        <th className="px-3 py-2 text-start font-semibold text-[11px]">{lang === 'ar' ? 'بواسطة' : 'Printed By'}</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#F1F5F9]">
                      {detailPrintHistory.length === 0 ? (
                        <tr>
                          <td colSpan={5} className="px-4 py-8 text-center text-[#6B7280]">{t.noRecords}</td>
                        </tr>
                      ) : (
                        detailPrintHistory.map((p) => (
                          <tr key={String(p.id)} className="hover:bg-[#F9FAFB]">
                            <td className="px-3 py-2 tabular-nums text-[#6B7280]">{String(p.printed_at)}</td>
                            <td className="px-3 py-2 text-[#111827]">{String(p.document_type)}</td>
                            <td className="px-3 py-2 font-mono text-[#374151]">{String(p.reference_number)}</td>
                            <td className="px-3 py-2 font-mono text-[#6B7280]">v{String(p.document_version || 1)}</td>
                            <td className="px-3 py-2 text-[#374151]">{String(p.printed_by_name)}</td>
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                )}
              </div>

              {/* Clean Footer Action Strip (Matching Bottom Bar in Screenshot) */}
              <div className="no-print px-4 py-2 border-t border-[#E5E7EB] bg-[#FAFAFA] flex flex-wrap items-center justify-between gap-2 text-xs">
                <label className="inline-flex items-center gap-2 cursor-pointer text-[#374151] select-none">
                  <input
                    type="checkbox"
                    checked={showVarianceOnly}
                    onChange={(e) => setShowVarianceOnly(e.target.checked)}
                    className="accent-[#EAB308]"
                  />
                  <span>{lang === 'ar' ? 'إظهار الفروقات فقط' : 'Show variances only'}</span>
                </label>

                <div className="flex items-center gap-2">
                  {focusedOrderSummary && (
                    <button
                      type="button"
                      onClick={() => onInspectOrder(String(focusedOrderSummary.id))}
                      className="px-3 py-1 rounded bg-[#FFFFFF] border border-[#E5E7EB] hover:bg-[#F3F4F6] text-[#1F2937] font-medium transition-colors"
                    >
                      {lang === 'ar' ? 'فتح السجل الكامل' : 'Open Full Record'}
                    </button>
                  )}
                </div>
              </div>
            </div>
          </>
        ) : (
          /* SECONDARY TAB: Warehouse Receiving, Customer Handover & 3PL Shipping Queues */
          <div className="p-4 space-y-4 w-full">
            <div className="no-print flex items-center justify-between gap-3">
              <select
                value={queueStatusFilter}
                onChange={(e) => setQueueStatusFilter(e.target.value)}
                className="px-3 py-1.5 text-xs border border-[#E5E7EB] rounded bg-[#FFFFFF] text-[#1F2937]"
              >
                <option value="All">{lang === 'ar' ? 'جميع الحالات' : 'All Statuses'}</option>
                {['Approved', 'Allocated', 'Picking In Progress', 'Picked', 'Packing In Progress', 'Ready to Ship', 'Shipped', 'Delivered', 'Received', 'On Hold'].map((st) => (
                  <option key={st} value={st}>{st}</option>
                ))}
              </select>
              <button
                type="button"
                onClick={loadAll}
                className="px-3 py-1.5 text-xs rounded bg-[#F3F4F6] hover:bg-[#E5E7EB] text-[#1F2937] font-medium"
              >
                {t.refresh}
              </button>
            </div>

            {/* 1. Warehouse Receiving */}
            <section className="border border-[#E5E7EB] rounded-lg overflow-hidden w-full">
              <div className="px-4 py-2.5 border-b border-[#E5E7EB] flex items-center justify-between bg-[#FAFAFA]">
                <h2 className="text-xs font-semibold text-[#111827]">{t.secWarehouseReceiving}</h2>
                <div className="no-print flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => exportRowsToCsv('warehouse_receiving.csv', receiving)}
                    className="px-2.5 py-1 text-[11px] rounded bg-[#F3F4F6] hover:bg-[#E5E7EB] text-[#1F2937]"
                  >
                    CSV
                  </button>
                  <button
                    type="button"
                    onClick={() => onNavigate('purchasing')}
                    className="px-2.5 py-1 text-[11px] font-medium text-[#1D4ED8] hover:underline"
                  >
                    {lang === 'ar' ? 'فتح الاستلام' : 'Open Receiving'}
                  </button>
                </div>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-xs text-start">
                  <thead className="border-b border-[#E5E7EB] text-[#1F2937] bg-[#FFFFFF]">
                    <tr>
                      <th className="px-3 py-2 text-start font-semibold text-[11px]">{t.invoiceNo}</th>
                      <th className="px-3 py-2 text-start font-semibold text-[11px]">{lang === 'ar' ? 'المورد' : 'Supplier'}</th>
                      <th className="px-3 py-2 text-start font-semibold text-[11px]">{t.date}</th>
                      <th className="px-3 py-2 text-start font-semibold text-[11px]">{t.warehouse}</th>
                      <th className="px-3 py-2 text-start font-semibold text-[11px]">{lang === 'ar' ? 'المستلم' : 'Received'}</th>
                      <th className="px-3 py-2 text-start font-semibold text-[11px]">{lang === 'ar' ? 'المتبقي' : 'Pending'}</th>
                      <th className="px-3 py-2 text-start font-semibold text-[11px]">{t.status}</th>
                      <th className="px-3 py-2 text-start font-semibold text-[11px]">{lang === 'ar' ? 'المسؤول' : 'Responsible'}</th>
                      <th className="px-3 py-2 text-start font-semibold text-[11px]">{t.amount}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#F1F5F9]">
                    {receiving.length === 0 ? (
                      <tr><td colSpan={9} className="px-4 py-6 text-center text-[#6B7280]">{t.noRecords}</td></tr>
                    ) : (
                      receiving.map((r) => (
                        <tr key={String(r.id)} className="hover:bg-[#F9FAFB]">
                          <td className="px-3 py-2 font-mono font-medium text-[#111827]">{String(r.invoice_ref)}</td>
                          <td className="px-3 py-2 text-[#1F2937]">{lang === 'ar' ? String(r.partner_name_ar) : String(r.partner_name)}</td>
                          <td className="px-3 py-2 tabular-nums text-[#6B7280]">{String(r.received_date)}</td>
                          <td className="px-3 py-2 font-mono text-[#4B5563]">{String(r.warehouse_id)}</td>
                          <td className="px-3 py-2 tabular-nums font-medium">{String(r.received_qty)}</td>
                          <td className="px-3 py-2 tabular-nums font-medium">{String(r.pending_qty)}</td>
                          <td className="px-3 py-2"><StatusIndicator status={String(r.receiving_status)} /></td>
                          <td className="px-3 py-2 text-[#6B7280]">{String(r.responsible_user)}</td>
                          <td className="px-3 py-2"><FinancialCell value={r.total_amount} canView={canViewFinance} /></td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </section>

            {/* 2. Customer Warehouse Handover */}
            <section className="border border-[#E5E7EB] rounded-lg overflow-hidden w-full">
              <div className="px-4 py-2.5 border-b border-[#E5E7EB] flex items-center justify-between bg-[#FAFAFA]">
                <h2 className="text-xs font-semibold text-[#111827]">{t.secCustomerHandover}</h2>
                <button
                  type="button"
                  onClick={() => exportRowsToCsv('customer_handover.csv', handover)}
                  className="no-print px-2.5 py-1 text-[11px] rounded bg-[#F3F4F6] hover:bg-[#E5E7EB] text-[#1F2937]"
                >
                  CSV
                </button>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-xs text-start">
                  <thead className="border-b border-[#E5E7EB] text-[#1F2937] bg-[#FFFFFF]">
                    <tr>
                      <th className="px-3 py-2 text-start font-semibold text-[11px]">{t.orderNo}</th>
                      <th className="px-3 py-2 text-start font-semibold text-[11px]">{t.customer}</th>
                      <th className="px-3 py-2 text-start font-semibold text-[11px]">{t.warehouse}</th>
                      <th className="px-3 py-2 text-start font-semibold text-[11px]">{lang === 'ar' ? 'حالة التجهيز' : 'Picking'}</th>
                      <th className="px-3 py-2 text-start font-semibold text-[11px]">{lang === 'ar' ? 'الحالة' : 'Status'}</th>
                      <th className="px-3 py-2 text-start font-semibold text-[11px]">{lang === 'ar' ? 'الموظف / المشرف' : 'Staff / Supervisor'}</th>
                      <th className="px-3 py-2 text-start font-semibold text-[11px]">{t.amount}</th>
                      <th className="no-print px-3 py-2 text-end font-semibold text-[11px]">{t.actions}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#F1F5F9]">
                    {handover.length === 0 ? (
                      <tr><td colSpan={8} className="px-4 py-6 text-center text-[#6B7280]">{t.noRecords}</td></tr>
                    ) : (
                      handover.map((row) => (
                        <tr key={String(row.id)} className="hover:bg-[#F9FAFB]">
                          <td className="px-3 py-2 font-mono font-semibold text-[#1D4ED8]">
                            <button type="button" onClick={() => onInspectOrder(String(row.id))} className="hover:underline">
                              {String(row.order_number)}
                            </button>
                          </td>
                          <td className="px-3 py-2 text-[#1F2937]">{lang === 'ar' ? String(row.customer_name_ar) : String(row.customer_name)}</td>
                          <td className="px-3 py-2 font-mono text-[#6B7280]">{String(row.warehouse_id)}</td>
                          <td className="px-3 py-2"><StatusIndicator status={String(row.picking_status)} /></td>
                          <td className="px-3 py-2"><StatusIndicator status={String(row.delivery_status)} /></td>
                          <td className="px-3 py-2 text-[#6B7280]">{String(row.employee_name)} · {String(row.supervisor_name)}</td>
                          <td className="px-3 py-2"><FinancialCell value={row.total_amount} canView={canViewFinance} /></td>
                          <td className="no-print px-3 py-2 text-end space-x-1 rtl:space-x-reverse">
                            <button type="button" onClick={() => onInspectOrder(String(row.id))} className="px-2 py-0.5 rounded bg-[#F3F4F6] hover:bg-[#E5E7EB] text-[11px]">
                              {t.inspect}
                            </button>
                            {user.permissions.includes('print.execute') && (
                              <button
                                type="button"
                                onClick={() =>
                                  onPrintOrder(
                                    String(row.order_number),
                                    ['Delivered', 'Partially Delivered', 'Closed'].includes(String(row.delivery_status))
                                      ? 'pod'
                                      : 'delivery_permission'
                                  )
                                }
                                className="px-2 py-0.5 rounded bg-[#F3F4F6] hover:bg-[#E5E7EB] text-[11px]"
                              >
                                {['Delivered', 'Partially Delivered', 'Closed'].includes(String(row.delivery_status))
                                  ? 'POD'
                                  : lang === 'ar'
                                  ? 'إذن تسليم'
                                  : 'Permission'}
                              </button>
                            )}
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </section>

            {/* 3. Shipping Companies */}
            <section className="border border-[#E5E7EB] rounded-lg overflow-hidden w-full">
              <div className="px-4 py-2.5 border-b border-[#E5E7EB] flex items-center justify-between bg-[#FAFAFA]">
                <h2 className="text-xs font-semibold text-[#111827]">{t.secShippingCompanies}</h2>
                <button
                  type="button"
                  onClick={() => exportRowsToCsv('shipping_companies.csv', shipping)}
                  className="no-print px-2.5 py-1 text-[11px] rounded bg-[#F3F4F6] hover:bg-[#E5E7EB] text-[#1F2937]"
                >
                  CSV
                </button>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-xs text-start">
                  <thead className="border-b border-[#E5E7EB] text-[#1F2937] bg-[#FFFFFF]">
                    <tr>
                      <th className="px-3 py-2 text-start font-semibold text-[11px]">{t.orderNo}</th>
                      <th className="px-3 py-2 text-start font-semibold text-[11px]">{lang === 'ar' ? 'شركة الشحن' : 'Carrier'}</th>
                      <th className="px-3 py-2 text-start font-semibold text-[11px]">{lang === 'ar' ? 'بوليصة / تتبع' : 'BOL / Shipment'}</th>
                      <th className="px-3 py-2 text-start font-semibold text-[11px]">{t.customer}</th>
                      <th className="px-3 py-2 text-start font-semibold text-[11px]">{lang === 'ar' ? 'الطرود' : 'Cartons'}</th>
                      <th className="px-3 py-2 text-start font-semibold text-[11px]">{lang === 'ar' ? 'التحميل' : 'Dispatch'}</th>
                      <th className="px-3 py-2 text-start font-semibold text-[11px]">{lang === 'ar' ? 'الحالة' : 'Status'}</th>
                      <th className="px-3 py-2 text-start font-semibold text-[11px]">{t.amount}</th>
                      <th className="no-print px-3 py-2 text-end font-semibold text-[11px]">{t.actions}</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#F1F5F9]">
                    {shipping.length === 0 ? (
                      <tr><td colSpan={9} className="px-4 py-6 text-center text-[#6B7280]">{t.noRecords}</td></tr>
                    ) : (
                      shipping.map((row) => (
                        <tr key={String(row.id)} className="hover:bg-[#F9FAFB]">
                          <td className="px-3 py-2 font-mono font-semibold text-[#1D4ED8]">
                            <button type="button" onClick={() => onInspectOrder(String(row.id))} className="hover:underline">
                              {String(row.order_number)}
                            </button>
                          </td>
                          <td className="px-3 py-2 font-medium text-[#1F2937]">{String(row.shipping_company)}</td>
                          <td className="px-3 py-2 font-mono text-[#6B7280]">{String(row.bol_number)} · {String(row.shipment_number)}</td>
                          <td className="px-3 py-2 text-[#1F2937]">{lang === 'ar' ? String(row.customer_name_ar) : String(row.customer_name)}</td>
                          <td className="px-3 py-2 tabular-nums font-medium">{String(row.total_cartons)}</td>
                          <td className="px-3 py-2"><StatusIndicator status={String(row.loading_status)} /></td>
                          <td className="px-3 py-2"><StatusIndicator status={String(row.delivery_status)} /></td>
                          <td className="px-3 py-2"><FinancialCell value={row.total_amount} canView={canViewFinance} /></td>
                          <td className="no-print px-3 py-2 text-end">
                            <button type="button" onClick={() => onPrintOrder(String(row.order_number), 'bill_of_lading')} className="px-2 py-0.5 rounded bg-[#F3F4F6] hover:bg-[#E5E7EB] text-[11px]">
                              Print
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
      </div>

      {/* Bulk Pre-Execution Validation Modal */}
      {bulkValidationModal && (
        <div className="no-print fixed inset-0 z-50 flex items-center justify-center bg-slate-900/35 p-4">
          <div className="w-full max-w-lg bg-[#FFFFFF] border border-[#E5E7EB] rounded-lg shadow-lg overflow-hidden text-xs">
            <div className="px-5 py-3 border-b border-[#E5E7EB] flex items-center justify-between">
              <h3 className="text-sm font-semibold text-[#111827]">{bulkValidationModal.label}</h3>
              <button type="button" onClick={() => setBulkValidationModal(null)} className="text-[#6B7280] hover:text-[#111827]">
                {t.close}
              </button>
            </div>
            <div className="p-5 space-y-4 max-h-[70vh] overflow-y-auto">
              <div className="grid grid-cols-2 gap-3">
                <div className="p-3 rounded border border-[#BBF7D0] bg-[#F0FDF4]">
                  <div className="text-[#15803D] font-semibold">
                    {lang === 'ar' ? 'طلبات صالحة للتنفيذ' : 'Eligible Orders'}
                  </div>
                  <div className="text-xl font-bold text-[#15803D] tabular-nums mt-0.5">
                    {bulkValidationModal.eligible.length}
                  </div>
                </div>
                <div className="p-3 rounded border border-[#FECACA] bg-[#FEF2F2]">
                  <div className="text-[#B91C1C] font-semibold">
                    {lang === 'ar' ? 'طلبات محجوبة' : 'Blocked Orders'}
                  </div>
                  <div className="text-xl font-bold text-[#B91C1C] tabular-nums mt-0.5">
                    {bulkValidationModal.blocked.length}
                  </div>
                </div>
              </div>

              {bulkValidationModal.eligible.length > 0 && (
                <div>
                  <div className="font-semibold text-[#111827] mb-1">
                    {lang === 'ar' ? 'سيتم التنفيذ على:' : 'Will execute on:'}
                  </div>
                  <div className="font-mono text-[#15803D] bg-[#F9FAFB] border border-[#E5E7EB] rounded p-2">
                    {bulkValidationModal.eligible.map((e) => e.orderNumber).join(', ')}
                  </div>
                </div>
              )}

              {bulkValidationModal.blocked.length > 0 && (
                <div>
                  <div className="font-semibold text-[#B91C1C] mb-1">
                    {lang === 'ar' ? 'أسباب الرفض:' : 'Block Reasons:'}
                  </div>
                  <div className="border border-[#E5E7EB] rounded divide-y divide-[#E5E7EB]">
                    {bulkValidationModal.blocked.map((b) => (
                      <div key={b.orderId} className="px-3 py-2 flex items-start justify-between gap-2">
                        <span className="font-mono font-semibold text-[#111827]">{b.orderNumber}</span>
                        <span className="text-[#B91C1C] text-end">{b.reason}</span>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
            <div className="px-5 py-3 border-t border-[#E5E7EB] flex justify-end gap-2 bg-[#FAFAFA]">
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
                className="px-4 py-1.5 rounded bg-[#1F2937] text-white font-medium hover:bg-[#111827] disabled:opacity-40"
              >
                {lang === 'ar'
                  ? `تنفيذ (${bulkValidationModal.eligible.length})`
                  : `Execute (${bulkValidationModal.eligible.length})`}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
