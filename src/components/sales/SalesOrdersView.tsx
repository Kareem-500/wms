import React, { useEffect, useState } from 'react';
import { Bookmark, Calendar, Edit3, Eye, Plus, RefreshCw, Search, Trash2, X, XCircle } from 'lucide-react';
import { apiRequest } from '../../services/api';
import { useTranslation } from '../../services/i18n';
import { AuthUser, Language } from '../../types';
import { FinancialCell } from '../ui/FinancialCell';
import { ButtonSpinner, TableSkeleton } from '../ui/LoadingSpinner';
import { PaginationBar } from '../ui/PaginationBar';
import { StatusIndicator } from '../ui/StatusIndicator';

interface SalesOrdersViewProps {
  user: AuthUser;
  lang: Language;
  activeWarehouseId: string;
  onInspectOrder: (orderId: string) => void;
  onPrintOrder: (orderNumber: string, docType?: string) => void;
}

export const SalesOrdersView: React.FC<SalesOrdersViewProps> = ({
  user,
  lang,
  activeWarehouseId,
  onInspectOrder,
  onPrintOrder,
}) => {
  const t = useTranslation(lang);
  const [orders, setOrders] = useState<Array<Record<string, unknown>>>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const pageSize = 12;
  const [status, setStatus] = useState('All');
  const [search, setSearch] = useState('');
  const [sortBy, setSortBy] = useState('order_date');
  const [sortDir, setSortDir] = useState<'ASC' | 'DESC'>('DESC');
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  // Reference lists
  const [customers, setCustomers] = useState<Array<Record<string, unknown>>>([]);
  const [products, setProducts] = useState<Array<Record<string, unknown>>>([]);
  const [warehouses, setWarehouses] = useState<Array<Record<string, unknown>>>([]);
  const [savedFilters, setSavedFilters] = useState<Array<{ id: string; name: string; filter_json: string }>>([]);
  const [filterName, setFilterName] = useState('');

  // Create / Edit Modal
  const [modalOpen, setModalOpen] = useState(false);
  const [editingOrder, setEditingOrder] = useState<Record<string, unknown> | null>(null);
  const [formCustomerId, setFormCustomerId] = useState('');
  const [formWarehouseId, setFormWarehouseId] = useState('WH-ANS1');
  const [formDeliveryMethod, setFormDeliveryMethod] = useState('Customer Warehouse Delivery');
  const [formPriority, setFormPriority] = useState('Normal');
  const [formDeliveryDate, setFormDeliveryDate] = useState('2026-12-07');
  const [formNotes, setFormNotes] = useState('');
  const [formLines, setFormLines] = useState<Array<{ productId: string; warehouseId: string; orderedQty: number; discountPct: number }>>([]);
  const [submitForReview, setSubmitForReview] = useState(true);

  // Cancel confirmation
  const [cancelTarget, setCancelTarget] = useState<Record<string, unknown> | null>(null);
  const [cancelReason, setCancelReason] = useState('');

  const canViewFinance =
    !['Warehouse', 'Packing', 'Shipping'].includes(user.departmentCode) &&
    (user.permissions.includes('finance.read') || user.departmentCode === 'Sales' || user.departmentCode === 'Administration' || user.departmentCode === 'Management');

  const loadOrders = async () => {
    setLoading(true);
    setError('');
    try {
      const qs = new URLSearchParams({
        page: String(page),
        pageSize: String(pageSize),
        sortBy,
        sortDir,
      });
      if (status && status !== 'All') qs.set('status', status);
      if (activeWarehouseId) qs.set('warehouseId', activeWarehouseId);
      if (search.trim()) qs.set('search', search.trim());

      const res = await apiRequest<{ orders: Array<Record<string, unknown>>; total: number }>(`/orders?${qs.toString()}`);
      setOrders(res.orders || []);
      setTotal(res.total || 0);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load orders');
    } finally {
      setLoading(false);
    }
  };

  const loadRefs = async () => {
    try {
      const [cRes, pRes, wRes, fRes] = await Promise.all([
        user.permissions.includes('customers.read') ? apiRequest<{ customers: Array<Record<string, unknown>> }>('/customers') : Promise.resolve({ customers: [] }),
        apiRequest<{ products: Array<Record<string, unknown>> }>('/products'),
        apiRequest<{ warehouses: Array<Record<string, unknown>> }>('/warehouses'),
        apiRequest<{ filters: Array<{ id: string; name: string; filter_json: string }> }>('/saved-filters?page=sales'),
      ]);
      setCustomers(cRes.customers || []);
      setProducts(pRes.products || []);
      setWarehouses(wRes.warehouses || []);
      setSavedFilters(fRes.filters || []);
    } catch {
      // ignore
    }
  };

  useEffect(() => {
    loadOrders();
  }, [page, status, activeWarehouseId, sortBy, sortDir]);

  useEffect(() => {
    loadRefs();
  }, []);

  const openCreateModal = () => {
    setEditingOrder(null);
    setFormCustomerId(customers[0] ? String(customers[0].id) : '');
    setFormWarehouseId(activeWarehouseId || 'WH-ANS1');
    setFormDeliveryMethod('Customer Warehouse Delivery');
    setFormPriority('Normal');
    setFormDeliveryDate('2026-12-07');
    setFormNotes('');
    setSubmitForReview(true);
    setFormLines([
      {
        productId: products[0] ? String(products[0].id) : '',
        warehouseId: activeWarehouseId || 'WH-ANS1',
        orderedQty: 5,
        discountPct: 0,
      },
    ]);
    setModalOpen(true);
  };

  const openEditModal = (order: Record<string, unknown>) => {
    setEditingOrder(order);
    setFormCustomerId(String(order.customer_id));
    setFormWarehouseId(String(order.warehouse_id));
    setFormDeliveryMethod(String(order.delivery_method));
    setFormPriority(String(order.priority));
    setFormDeliveryDate(String(order.required_delivery_date || '2026-12-07'));
    setFormNotes(String(order.notes || ''));
    setSubmitForReview(order.status === 'Draft');
    const existingLines = (order.lines as Array<Record<string, unknown>>) || [];
    setFormLines(
      existingLines.map((l) => ({
        productId: String(l.product_id),
        warehouseId: String(l.warehouse_id),
        orderedQty: Number(l.ordered_qty),
        discountPct: Number(l.discount_pct || 0),
      }))
    );
    setModalOpen(true);
  };

  const handleSaveOrder = async (e: React.FormEvent) => {
    e.preventDefault();
    if (saving) return;
    setSaving(true);
    setError('');
    try {
      if (editingOrder) {
        await apiRequest(`/orders/${editingOrder.id}`, {
          method: 'PUT',
          body: {
            deliveryMethod: formDeliveryMethod,
            priority: formPriority,
            requiredDeliveryDate: formDeliveryDate,
            notes: formNotes,
            lines: formLines,
            expectedVersion: editingOrder.version,
            submitForReview,
          },
        });
      } else {
        await apiRequest('/orders', {
          method: 'POST',
          body: {
            customerId: formCustomerId,
            warehouseId: formWarehouseId,
            deliveryMethod: formDeliveryMethod,
            priority: formPriority,
            requiredDeliveryDate: formDeliveryDate,
            notes: formNotes,
            lines: formLines,
            submitForReview,
          },
        });
      }
      setModalOpen(false);
      loadOrders();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save order');
    } finally {
      setSaving(false);
    }
  };

  const handleCancelOrder = async () => {
    if (!cancelTarget || !cancelReason.trim()) return;
    try {
      await apiRequest(`/orders/${cancelTarget.id}/cancel`, {
        method: 'POST',
        body: { reason: cancelReason.trim(), expectedVersion: cancelTarget.version },
      });
      setCancelTarget(null);
      setCancelReason('');
      loadOrders();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to cancel order');
      setCancelTarget(null);
    }
  };

  const toggleSort = (col: string) => {
    if (sortBy === col) {
      setSortDir((d) => (d === 'ASC' ? 'DESC' : 'ASC'));
    } else {
      setSortBy(col);
      setSortDir('DESC');
    }
  };

  return (
    <div className="w-full space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-[#0F172A] tracking-tight">{t.navSales}</h1>
          <p className="text-xs text-[#64748B] mt-0.5">
            {lang === 'ar'
              ? 'إدارة أوامر البيع مع التحقق من التزامن التفاؤلي وحفظ الفلاتر'
              : 'Paginated sales orders with optimistic version concurrency locking & multi-warehouse lines'}
          </p>
        </div>
        <div className="flex items-center gap-2">
          {user.permissions.includes('orders.write') && (
            <button
              type="button"
              onClick={openCreateModal}
              className="inline-flex items-center gap-1.5 px-3.5 h-9 text-xs font-medium rounded-lg bg-[#0F172A] text-white hover:bg-[#1E293B] shadow-xs"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>{lang === 'ar' ? 'أمر بيع جديد' : 'Create Sales Order'}</span>
            </button>
          )}
          <button
            type="button"
            onClick={loadOrders}
            className="inline-flex items-center gap-1.5 px-3 h-9 text-xs font-medium rounded-lg border border-[#E5E7EB] bg-[#FFFFFF] hover:bg-[#F8FAFC]"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            <span>{t.refresh}</span>
          </button>
        </div>
      </div>

      {error && (
        <div className="p-3 rounded border border-red-200 bg-red-50 text-xs text-[#DC2626] font-medium">{error}</div>
      )}

      {/* Search & Filters */}
      <div className="bg-[#FFFFFF] border border-[#E5E7EB] rounded-xl p-3 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <div className="relative w-64">
            <Search className="w-3.5 h-3.5 text-[#94A3B8] absolute start-2.5 top-2.5" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && loadOrders()}
              placeholder={lang === 'ar' ? 'رقم الطلب أو اسم العميل...' : 'Order # or customer name...'}
              className="w-full h-9 ps-8 pe-3 text-xs bg-[#F4F6F9] border border-transparent rounded-lg focus:bg-[#FFFFFF] focus:border-[#CBD5E1] focus:outline-none"
            />
          </div>
          <select
            value={status}
            onChange={(e) => {
              setStatus(e.target.value);
              setPage(1);
            }}
            className="h-9 px-3 text-xs border border-[#E5E7EB] rounded-lg bg-[#FFFFFF]"
          >
            <option value="All">{lang === 'ar' ? 'كل الحالات' : 'All Statuses'}</option>
            {['Draft', 'Pending Review', 'Approved', 'On Hold', 'Allocated', 'Picking Pending', 'Picking In Progress', 'Partially Picked', 'Picked', 'Packing In Progress', 'Packed', 'Ready to Ship', 'Shipped', 'Delivered', 'Returned', 'Cancelled', 'Closed'].map((s) => (
              <option key={s} value={s}>
                {s}
              </option>
            ))}
          </select>
          <button
            type="button"
            onClick={() => {
              setPage(1);
              loadOrders();
            }}
            className="h-9 px-3.5 text-xs font-medium rounded-lg border border-[#E5E7EB] bg-[#FFFFFF] hover:bg-[#F8FAFC]"
          >
            {t.filter}
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <input
            type="text"
            value={filterName}
            onChange={(e) => setFilterName(e.target.value)}
            placeholder={lang === 'ar' ? 'حفظ الفلتر باسم...' : 'Save filter as...'}
            className="h-9 px-2.5 text-xs border border-[#E5E7EB] rounded-lg w-36"
          />
          <button
            type="button"
            onClick={async () => {
              if (!filterName.trim()) return;
              await apiRequest('/saved-filters', {
                method: 'POST',
                body: { page: 'sales', name: filterName.trim(), filterJson: { status, search } },
              });
              setFilterName('');
              loadRefs();
            }}
            className="inline-flex items-center gap-1 h-9 px-3 text-xs border border-[#E5E7EB] rounded-lg bg-[#FFFFFF] hover:bg-[#F8FAFC]"
          >
            <Bookmark className="w-3.5 h-3.5 text-[#2563EB]" />
            <span>{t.saveFilter}</span>
          </button>
          {savedFilters.map((f) => (
            <button
              key={f.id}
              type="button"
              onClick={() => {
                const parsed = JSON.parse(f.filter_json);
                setStatus(parsed.status || 'All');
                setSearch(parsed.search || '');
                setPage(1);
              }}
              className="px-2.5 py-1.5 text-xs border border-[#E5E7EB] rounded-lg bg-[#F4F6F9] hover:text-[#2563EB]"
            >
              {f.name}
            </button>
          ))}
        </div>
      </div>

      {/* Table */}
      <div className="bg-[#FFFFFF] border border-[#E5E7EB] rounded-xl overflow-hidden w-full">
        <div className="overflow-x-auto w-full">
          <table className="w-full text-xs text-start">
            <thead className="bg-[#F1F5F9] text-[#475569] border-b border-[#E5E7EB]">
              <tr>
                <th className="px-4 py-3 text-start font-semibold text-[11px] cursor-pointer" onClick={() => toggleSort('order_number')}>
                  {t.orderNo}
                </th>
                <th className="px-4 py-3 text-start font-semibold text-[11px]">{t.customer}</th>
                <th className="px-4 py-3 text-start font-semibold text-[11px]">{lang === 'ar' ? 'عطلة العميل' : 'Customer Holiday'}</th>
                <th className="px-4 py-3 text-start font-semibold text-[11px] cursor-pointer" onClick={() => toggleSort('order_date')}>
                  {t.date}
                </th>
                <th className="px-4 py-3 text-start font-semibold text-[11px]">{t.warehouse}</th>
                <th className="px-4 py-3 text-start font-semibold text-[11px]">{lang === 'ar' ? 'التسليم' : 'Delivery'}</th>
                <th className="px-4 py-3 text-start font-semibold text-[11px] cursor-pointer" onClick={() => toggleSort('status')}>
                  {t.status}
                </th>
                <th className="px-4 py-3 text-start font-semibold text-[11px] cursor-pointer" onClick={() => toggleSort('total_amount')}>
                  {t.total}
                </th>
                <th className="px-4 py-3 text-start font-semibold text-[11px]">v#</th>
                <th className="px-4 py-3 text-start font-semibold text-[11px]">{t.actions}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#E5E7EB]">
              {loading && orders.length === 0 ? (
                <TableSkeleton cols={10} rows={6} />
              ) : orders.length === 0 ? (
                <tr>
                  <td colSpan={10} className="px-4 py-8 text-center text-[#64748B]">
                    {t.noRecords}
                  </td>
                </tr>
              ) : (
                orders.map((o) => {
                  const editable = ['Draft', 'Pending Review', 'On Hold'].includes(String(o.status));
                  const cancellable = ['Draft', 'Pending Review', 'Approved', 'On Hold', 'Allocated'].includes(String(o.status));
                  return (
                    <tr key={String(o.id)} className="hover:bg-[#F7F8FA]">
                      <td className="px-4 py-2.5 font-mono font-semibold text-[#0F172A]">
                        <button type="button" onClick={() => onInspectOrder(String(o.id))} className="hover:underline">
                          {String(o.order_number)}
                        </button>
                      </td>
                      <td className="px-4 py-2.5 font-medium text-[#172033]">
                        {lang === 'ar' ? String(o.customer_name_ar) : String(o.customer_name)}
                      </td>
                      <td className="px-4 py-2.5 text-[#475569] whitespace-nowrap">
                        <span className="inline-flex items-center gap-1">
                          <Calendar className="w-3 h-3 text-[#64748B]" />
                          <span>{String(o.customer_weekly_holiday || 'Friday')}</span>
                        </span>
                      </td>
                      <td className="px-4 py-2.5 tabular-nums text-[#64748B]">{String(o.order_date)}</td>
                      <td className="px-4 py-2.5 text-[#172033] font-mono">{String(o.warehouse_id)}</td>
                      <td className="px-4 py-2.5 text-[#64748B]">{String(o.delivery_method)}</td>
                      <td className="px-4 py-2.5">
                        <StatusIndicator status={String(o.status)} />
                      </td>
                      <td className="px-4 py-2.5">
                        <FinancialCell value={o.total_amount} canView={canViewFinance} />
                      </td>
                      <td className="px-4 py-2.5 font-mono text-[#64748B]">v{String(o.version)}</td>
                      <td className="px-4 py-2.5">
                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => onInspectOrder(String(o.id))}
                            className="p-1 border border-[#E5E7EB] rounded hover:bg-[#FFFFFF]"
                            title="Inspect Details"
                          >
                            <Eye className="w-3.5 h-3.5 text-[#172033]" />
                          </button>
                          {editable && user.permissions.includes('orders.write') && (
                            <button
                              type="button"
                              onClick={() => openEditModal(o)}
                              className="p-1 border border-[#E5E7EB] rounded hover:bg-[#FFFFFF]"
                              title={t.edit}
                            >
                              <Edit3 className="w-3.5 h-3.5 text-[#0F172A]" />
                            </button>
                          )}
                          {cancellable && user.permissions.includes('orders.cancel') && (
                            <button
                              type="button"
                              onClick={() => {
                                setCancelTarget(o);
                                setCancelReason('');
                              }}
                              className="p-1 border border-[#E5E7EB] rounded hover:bg-red-50"
                              title="Cancel Order"
                            >
                              <XCircle className="w-3.5 h-3.5 text-[#DC2626]" />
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

      {/* Create / Edit Modal */}
      {modalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/35 p-4">
          <div className="w-full max-w-3xl bg-[#FFFFFF] border border-[#E5E7EB] rounded-lg shadow-lg max-h-[90vh] flex flex-col">
            <div className="px-5 py-3.5 border-b border-[#E5E7EB] flex items-center justify-between">
              <h3 className="text-sm font-semibold text-[#172033]">
                {editingOrder
                  ? `${lang === 'ar' ? 'تعديل أمر البيع' : 'Edit Sales Order'} — ${String(editingOrder.order_number)} (v${String(editingOrder.version)})`
                  : lang === 'ar'
                  ? 'إنشاء أمر بيع جديد'
                  : 'Create New Sales Order'}
              </h3>
              <button type="button" onClick={() => setModalOpen(false)} className="text-[#64748B] hover:text-[#172033]">
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleSaveOrder} className="p-5 overflow-y-auto space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-[#172033] mb-1">{t.customer}</label>
                  <select
                    disabled={!!editingOrder}
                    value={formCustomerId}
                    onChange={(e) => setFormCustomerId(e.target.value)}
                    className="w-full px-3 py-1.5 text-xs border border-[#E5E7EB] rounded bg-[#FFFFFF] disabled:bg-[#F7F8FA]"
                  >
                    {customers.map((c) => (
                      <option key={String(c.id)} value={String(c.id)}>
                        {String(c.code)} — {lang === 'ar' ? String(c.name_ar) : String(c.name)}
                        {Number(c.is_on_hold) === 1 ? ' [HOLD]' : ''}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-[#172033] mb-1">{t.warehouse}</label>
                  <select
                    value={formWarehouseId}
                    onChange={(e) => setFormWarehouseId(e.target.value)}
                    className="w-full px-3 py-1.5 text-xs border border-[#E5E7EB] rounded bg-[#FFFFFF]"
                  >
                    {warehouses.map((w) => (
                      <option key={String(w.id)} value={String(w.id)}>
                        {String(w.code)} — {lang === 'ar' ? String(w.name_ar) : String(w.name)}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-[#172033] mb-1">{lang === 'ar' ? 'طريقة التسليم' : 'Delivery Method'}</label>
                  <select
                    value={formDeliveryMethod}
                    onChange={(e) => setFormDeliveryMethod(e.target.value)}
                    className="w-full px-3 py-1.5 text-xs border border-[#E5E7EB] rounded bg-[#FFFFFF]"
                  >
                    <option value="Customer Warehouse Delivery">Customer Warehouse Delivery</option>
                    <option value="Warehouse Delivery">Warehouse Delivery</option>
                    <option value="Shipping Company">Shipping Company</option>
                    <option value="Store Pickup">Store Pickup</option>
                  </select>
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label className="block text-xs font-medium text-[#172033] mb-1">{lang === 'ar' ? 'الأولوية' : 'Priority'}</label>
                    <select
                      value={formPriority}
                      onChange={(e) => setFormPriority(e.target.value)}
                      className="w-full px-2.5 py-1.5 text-xs border border-[#E5E7EB] rounded bg-[#FFFFFF]"
                    >
                      <option value="Normal">Normal</option>
                      <option value="Urgent">Urgent</option>
                      <option value="Express">Express</option>
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-[#172033] mb-1">{lang === 'ar' ? 'تاريخ التسليم المطلوب' : 'Required Date'}</label>
                    <input
                      type="date"
                      value={formDeliveryDate}
                      onChange={(e) => setFormDeliveryDate(e.target.value)}
                      className="w-full px-2.5 py-1.5 text-xs border border-[#E5E7EB] rounded"
                    />
                  </div>
                </div>
              </div>

              <div>
                <div className="flex items-center justify-between mb-2">
                  <span className="text-xs font-semibold text-[#172033]">{lang === 'ar' ? 'بنود الطلب' : 'Order Line Items'}</span>
                  <button
                    type="button"
                    onClick={() =>
                      setFormLines((prev) => [
                        ...prev,
                        { productId: products[0] ? String(products[0].id) : '', warehouseId: formWarehouseId, orderedQty: 1, discountPct: 0 },
                      ])
                    }
                    className="inline-flex items-center gap-1 px-2.5 py-1 text-xs border border-[#E5E7EB] rounded bg-[#F7F8FA] hover:bg-[#E5E7EB]/60"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>{lang === 'ar' ? 'إضافة صنف' : 'Add Line'}</span>
                  </button>
                </div>
                <div className="border border-[#E5E7EB] rounded overflow-hidden">
                  <table className="w-full text-xs">
                    <thead className="bg-[#F7F8FA] text-[#64748B] border-b border-[#E5E7EB]">
                      <tr>
                        <th className="px-3 py-2 text-start">{lang === 'ar' ? 'الصنف' : 'Product'}</th>
                        <th className="px-3 py-2 text-start">{t.warehouse}</th>
                        <th className="px-3 py-2 text-start w-24">{t.qty}</th>
                        <th className="px-3 py-2 text-start w-24">{lang === 'ar' ? 'خصم %' : 'Disc %'}</th>
                        <th className="px-3 py-2 w-10"></th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#E5E7EB]">
                      {formLines.map((ln, idx) => (
                        <tr key={idx}>
                          <td className="p-2">
                            <select
                              value={ln.productId}
                              onChange={(e) => {
                                const next = [...formLines];
                                next[idx].productId = e.target.value;
                                setFormLines(next);
                              }}
                              className="w-full px-2 py-1 border border-[#E5E7EB] rounded bg-[#FFFFFF]"
                            >
                              {products.map((p) => (
                                <option key={String(p.id)} value={String(p.id)}>
                                  {String(p.code)} — {lang === 'ar' ? String(p.name_ar) : String(p.search_name)}
                                </option>
                              ))}
                            </select>
                          </td>
                          <td className="p-2">
                            <select
                              value={ln.warehouseId}
                              onChange={(e) => {
                                const next = [...formLines];
                                next[idx].warehouseId = e.target.value;
                                setFormLines(next);
                              }}
                              className="w-full px-2 py-1 border border-[#E5E7EB] rounded bg-[#FFFFFF]"
                            >
                              {warehouses.map((w) => (
                                <option key={String(w.id)} value={String(w.id)}>
                                  {String(w.code)}
                                </option>
                              ))}
                            </select>
                          </td>
                          <td className="p-2">
                            <input
                              type="number"
                              min={1}
                              value={ln.orderedQty}
                              onChange={(e) => {
                                const next = [...formLines];
                                next[idx].orderedQty = Math.max(1, Number(e.target.value));
                                setFormLines(next);
                              }}
                              className="w-full px-2 py-1 border border-[#E5E7EB] rounded tabular-nums"
                            />
                          </td>
                          <td className="p-2">
                            <input
                              type="number"
                              min={0}
                              max={50}
                              value={ln.discountPct}
                              onChange={(e) => {
                                const next = [...formLines];
                                next[idx].discountPct = Math.min(50, Math.max(0, Number(e.target.value)));
                                setFormLines(next);
                              }}
                              className="w-full px-2 py-1 border border-[#E5E7EB] rounded tabular-nums"
                            />
                          </td>
                          <td className="p-2 text-center">
                            {formLines.length > 1 && (
                              <button
                                type="button"
                                onClick={() => setFormLines((prev) => prev.filter((_, i) => i !== idx))}
                                className="text-[#64748B] hover:text-[#DC2626]"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-[#172033] mb-1">{lang === 'ar' ? 'ملاحظات' : 'Order Notes'}</label>
                <input
                  type="text"
                  value={formNotes}
                  onChange={(e) => setFormNotes(e.target.value)}
                  className="w-full px-3 py-1.5 text-xs border border-[#E5E7EB] rounded"
                />
              </div>

              <label className="inline-flex items-center gap-2 text-xs text-[#172033]">
                <input
                  type="checkbox"
                  checked={submitForReview}
                  onChange={(e) => setSubmitForReview(e.target.checked)}
                />
                <span>{lang === 'ar' ? 'إرسال مباشرة لمراجعة العمليات (Pending Review)' : 'Submit directly to Operations Review (Pending Review)'}</span>
              </label>

              <div className="flex justify-end gap-2 pt-3 border-t border-[#E5E7EB]">
                <button type="button" disabled={saving} onClick={() => setModalOpen(false)} className="px-3.5 py-1.5 text-xs border border-[#E5E7EB] rounded-lg">
                  {t.cancel}
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="inline-flex items-center gap-1.5 px-4 py-1.5 text-xs bg-[#0F172A] text-white rounded-lg font-semibold disabled:opacity-60"
                >
                  {saving ? <ButtonSpinner light /> : null}
                  <span>{t.save}</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Cancel Order Modal */}
      {cancelTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/35 p-4">
          <div className="w-full max-w-md bg-[#FFFFFF] border border-[#E5E7EB] rounded-lg shadow-lg p-5 space-y-3">
            <h3 className="text-sm font-semibold text-[#172033]">
              {lang === 'ar' ? 'إلغاء أمر البيع' : 'Cancel Sales Order'} — {String(cancelTarget.order_number)}
            </h3>
            <p className="text-xs text-[#64748B]">
              {lang === 'ar'
                ? 'سيتم فك أي حجوزات مخزنية نشطة وإعادة الكميات للمتاح. يرجى كتابة سبب الإلغاء:'
                : 'Any active inventory reservations will be released back to available stock. Provide a mandatory cancellation reason:'}
            </p>
            <input
              type="text"
              value={cancelReason}
              onChange={(e) => setCancelReason(e.target.value)}
              placeholder={lang === 'ar' ? 'سبب الإلغاء الإلزامي...' : 'Mandatory cancellation reason...'}
              className="w-full px-3 py-2 text-xs border border-[#E5E7EB] rounded"
            />
            <div className="flex justify-end gap-2 pt-2">
              <button type="button" onClick={() => setCancelTarget(null)} className="px-3 py-1.5 text-xs border border-[#E5E7EB] rounded">
                {t.close}
              </button>
              <button
                type="button"
                disabled={!cancelReason.trim()}
                onClick={handleCancelOrder}
                className="px-3 py-1.5 text-xs bg-[#DC2626] text-white rounded font-medium disabled:opacity-40"
              >
                {lang === 'ar' ? 'تأكيد الإلغاء' : 'Confirm Cancellation'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
