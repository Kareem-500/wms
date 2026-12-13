import React, { useEffect, useState } from 'react';
import { Calendar, CalendarOff, Lock, Printer, X } from 'lucide-react';
import { apiRequest } from '../../services/api';
import { useTranslation } from '../../services/i18n';
import { AuthUser, Language } from '../../types';
import { FinancialCell } from '../ui/FinancialCell';
import { CenteredSpinner } from '../ui/LoadingSpinner';
import { StatusIndicator } from '../ui/StatusIndicator';

interface OrderDetailModalProps {
  orderId: string | null;
  user: AuthUser;
  lang: Language;
  onClose: () => void;
  onPrintOrder: (orderNumber: string, docType: string) => void;
}

export const OrderDetailModal: React.FC<OrderDetailModalProps> = ({
  orderId,
  user,
  lang,
  onClose,
  onPrintOrder,
}) => {
  const t = useTranslation(lang);
  const [order, setOrder] = useState<Record<string, any> | null>(null);
  const [loading, setLoading] = useState(false);
  const [tab, setTab] = useState<'lines' | 'picking' | 'printing' | 'history'>('lines');
  const [printMenuOpen, setPrintMenuOpen] = useState(false);

  const canViewFinance =
    !['Warehouse', 'Packing', 'Shipping'].includes(user.departmentCode) &&
    (user.permissions.includes('finance.read') ||
      user.departmentCode === 'Sales' ||
      user.departmentCode === 'Administration' ||
      user.departmentCode === 'Management');

  useEffect(() => {
    if (!orderId) {
      setOrder(null);
      return;
    }
    setLoading(true);
    setTab('lines');
    setPrintMenuOpen(false);
    apiRequest<{ order: Record<string, any> }>(`/orders/${orderId}`)
      .then((res) => setOrder(res.order))
      .catch(() => setOrder(null))
      .finally(() => setLoading(false));
    const onEsc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onEsc);
    return () => window.removeEventListener('keydown', onEsc);
  }, [orderId]);

  if (!orderId) return null;

  const lines = (order?.lines as Array<Record<string, any>>) || [];
  const history = (order?.history as Array<Record<string, any>>) || [];
  const pickingOrders = (order?.pickingOrders as Array<Record<string, any>>) || [];
  const pickingTransactions = (order?.pickingTransactions as Array<Record<string, any>>) || [];
  const assignmentHistory = (order?.pickingAssignmentHistory as Array<Record<string, any>>) || [];
  const printHistory = (order?.printHistory as Array<Record<string, any>>) || [];
  const calMeta = order?.calendarMeta as Record<string, any> | undefined;
  const specialNonDeliveryDates = Array.isArray(order?.customer_special_non_delivery_dates)
    ? (order.customer_special_non_delivery_dates as string[])
    : [];

  const podReady = Boolean(
    order?.pod && ['Delivered', 'Partially Delivered', 'Closed'].includes(String(order?.status || ''))
  );

  const triggerPrint = (docType: string) => {
    if (!order) return;
    setPrintMenuOpen(false);
    onPrintOrder(String(order.order_number), docType);
  };

  return (
    <div
      className="no-print fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4"
      onClick={onClose}
    >
      <div
        className="w-full max-w-5xl bg-[#FFFFFF] border border-[#E2E8F0] rounded-xl shadow-xl max-h-[90vh] flex flex-col overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="px-5 py-3 border-b border-[#E2E8F0] bg-[#F8FAFC] flex items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2.5">
            <h3 className="text-sm font-bold text-[#0F172A]">
              {order ? `${String(order.order_number)} (v${String(order.version)})` : lang === 'ar' ? 'تفاصيل الطلب' : 'Order Record'}
            </h3>
            {order && <StatusIndicator status={String(order.status)} />}
            {order?.picking_status && <StatusIndicator status={String(order.picking_status)} />}
            {calMeta?.isHoliday ? (
              <span className="text-[11px] font-semibold text-[#991B1B]">
                {String(calMeta.holidayName || 'Holiday')}
              </span>
            ) : calMeta?.isNonWorkingWeekday ? (
              <span className="text-[11px] font-semibold text-[#92400E]">Non-Working Day</span>
            ) : null}
          </div>

          <div className="flex items-center gap-2 relative">
            {order && user.permissions.includes('print.execute') && (
              <div className="relative">
                <button
                  type="button"
                  onClick={() => setPrintMenuOpen((v) => !v)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg bg-[#0F172A] text-white hover:bg-[#1E293B]"
                >
                  <Printer className="w-3.5 h-3.5" />
                  <span>{lang === 'ar' ? 'طباعة مستند' : 'Print Document'}</span>
                </button>
                {printMenuOpen && (
                  <div className="absolute end-0 top-9 z-50 w-56 bg-[#FFFFFF] border border-[#E2E8F0] rounded-lg shadow-xl py-1 text-xs">
                    <button
                      type="button"
                      onClick={() => triggerPrint('sales_order')}
                      className="w-full text-start px-3 py-1.5 hover:bg-[#F8FAFC] text-[#0F172A]"
                    >
                      {lang === 'ar' ? 'أمر البيع (Sales Order)' : 'Sales Order'}
                    </button>
                    {canViewFinance && (
                      <>
                        <button
                          type="button"
                          onClick={() => triggerPrint('customer_invoice')}
                          className="w-full text-start px-3 py-1.5 hover:bg-[#F8FAFC] text-[#0F172A]"
                        >
                          {lang === 'ar' ? 'فاتورة العميل (Invoice)' : 'Customer Invoice'}
                        </button>
                        <button
                          type="button"
                          onClick={() => triggerPrint('proforma_invoice')}
                          className="w-full text-start px-3 py-1.5 hover:bg-[#F8FAFC] text-[#0F172A]"
                        >
                          {lang === 'ar' ? 'فاتورة مبدئية (Pro Forma)' : 'Pro Forma Invoice'}
                        </button>
                      </>
                    )}
                    <div className="my-1 border-t border-[#E2E8F0]" />
                    <button
                      type="button"
                      onClick={() => triggerPrint('picking_list')}
                      className="w-full text-start px-3 py-1.5 hover:bg-[#F8FAFC] text-[#0F172A]"
                    >
                      {lang === 'ar' ? 'إذن تجهيز (Picking List)' : 'Picking List'}
                    </button>
                    <button
                      type="button"
                      onClick={() => triggerPrint('packing_list')}
                      className="w-full text-start px-3 py-1.5 hover:bg-[#F8FAFC] text-[#0F172A]"
                    >
                      {lang === 'ar' ? 'قائمة تعبئة (Packing List)' : 'Packing List'}
                    </button>
                    <button
                      type="button"
                      onClick={() => triggerPrint('delivery_permission')}
                      className="w-full text-start px-3 py-1.5 hover:bg-[#F8FAFC] text-[#0F172A]"
                    >
                      {lang === 'ar' ? 'إذن تسليم (Delivery Permission)' : 'Delivery Permission'}
                    </button>
                    <button
                      type="button"
                      onClick={() => triggerPrint('bill_of_lading')}
                      className="w-full text-start px-3 py-1.5 hover:bg-[#F8FAFC] text-[#0F172A]"
                    >
                      {lang === 'ar' ? 'بوليصة شحن (BOL)' : 'Bill of Lading'}
                    </button>
                    <div className="my-1 border-t border-[#E2E8F0]" />
                    {podReady ? (
                      <button
                        type="button"
                        onClick={() => triggerPrint('pod')}
                        className="w-full text-start px-3 py-1.5 hover:bg-[#DCFCE7] text-[#166534] font-semibold"
                      >
                        {lang === 'ar' ? 'إثبات التسليم (POD)' : 'Proof of Delivery (POD)'}
                      </button>
                    ) : (
                      <div
                        className="px-3 py-1.5 text-[#94A3B8] flex items-center gap-1.5 cursor-not-allowed"
                        title={lang === 'ar' ? 'يتاح بعد تأكيد التسليم الفعلي فقط' : 'Locked until delivery confirmation'}
                      >
                        <Lock className="w-3 h-3" />
                        <span>{lang === 'ar' ? 'POD (بعد تأكيد التسليم)' : 'POD (Confirm Delivery First)'}</span>
                      </div>
                    )}
                  </div>
                )}
              </div>
            )}
            <button
              type="button"
              onClick={onClose}
              className="p-1.5 rounded-lg text-[#64748B] hover:text-[#0F172A] hover:bg-[#E2E8F0]"
              aria-label={t.close}
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        <div className="p-5 overflow-y-auto space-y-4 text-xs">
          {loading || !order ? (
            <CenteredSpinner size="lg" />
          ) : (
            <>
              <div className="grid grid-cols-2 sm:grid-cols-5 gap-3 bg-[#F8FAFC] border border-[#E2E8F0] rounded-lg p-3">
                <div>
                  <div className="text-[#64748B]">{t.customer}</div>
                  <div className="font-semibold text-[#0F172A] mt-0.5">
                    {lang === 'ar' ? String(order.customer_name_ar) : String(order.customer_name)}
                  </div>
                </div>
                <div>
                  <div className="text-[#64748B]">{t.warehouse}</div>
                  <div className="font-semibold text-[#0F172A] mt-0.5 font-mono">{String(order.warehouse_id)}</div>
                </div>
                <div>
                  <div className="text-[#64748B]">{lang === 'ar' ? 'طريقة التسليم' : 'Delivery Method'}</div>
                  <div className="font-semibold text-[#0F172A] mt-0.5">{String(order.delivery_method)}</div>
                </div>
                <div>
                  <div className="text-[#64748B]">{lang === 'ar' ? 'المسؤول' : 'Assigned / WH Resp'}</div>
                  <div className="font-semibold text-[#0F172A] mt-0.5">
                    {String(order.assigned_user_name || order.sales_rep_name || '—')}
                    {order.warehouse_responsible_name ? ` · ${order.warehouse_responsible_name}` : ''}
                  </div>
                </div>
                <div>
                  <div className="text-[#64748B]">{t.total}</div>
                  <div className="mt-0.5">
                    <FinancialCell value={order.total_amount} canView={canViewFinance} />
                  </div>
                </div>
              </div>

              {/* Associated Customer Holiday Banner (Read-Only, Never Modifies Order Dates) */}
              <div className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2.5 rounded-lg border border-[#E2E8F0] bg-[#FFFFFF]">
                <div className="flex flex-wrap items-center gap-3">
                  <span className="inline-flex items-center gap-1.5 font-semibold text-[#0F172A]">
                    <Calendar className="w-3.5 h-3.5 text-[#64748B]" />
                    <span>{lang === 'ar' ? 'عطلة العميل الأسبوعية:' : 'Customer Weekly Holiday:'}</span>
                    <span className="px-2 py-0.5 rounded bg-[#F1F5F9] text-[#0F172A]">
                      {String(order.customer_weekly_holiday || 'Friday')}
                    </span>
                  </span>
                  {specialNonDeliveryDates.length > 0 && (
                    <span className="inline-flex items-center gap-1 text-[#92400E] bg-[#FEF3C7] border border-[#FDE68A] px-2 py-0.5 rounded font-mono text-[11px]">
                      <CalendarOff className="w-3 h-3" />
                      <span>
                        {lang === 'ar' ? 'تواريخ عدم التسليم:' : 'Non-Delivery Dates:'}{' '}
                        {specialNonDeliveryDates.join(', ')}
                      </span>
                    </span>
                  )}
                </div>
                {order.customer_delivery_restrictions && (
                  <span className="text-[11px] text-[#64748B]">
                    {String(order.customer_delivery_restrictions)}
                  </span>
                )}
              </div>

              {/* Detail Sub-Tabs */}
              <div className="flex flex-wrap gap-2 border-b border-[#E2E8F0] pb-2">
                {[
                  { id: 'lines', label: `${lang === 'ar' ? 'الأصناف والكميات' : 'Order Lines'} (${lines.length})` },
                  { id: 'picking', label: `${lang === 'ar' ? 'سجل التجهيز والجلسات' : 'Picking Sessions & Ledger'} (${pickingTransactions.length})` },
                  { id: 'printing', label: `${lang === 'ar' ? 'سجل الطباعة' : 'Print History'} (${printHistory.length})` },
                  { id: 'history', label: `${lang === 'ar' ? 'سجل الحالات' : 'State Transitions'} (${history.length})` },
                ].map((tb) => (
                  <button
                    key={tb.id}
                    type="button"
                    onClick={() => setTab(tb.id as typeof tab)}
                    className={`px-3 py-1.5 rounded-lg font-medium transition-colors ${
                      tab === tb.id ? 'bg-[#0F172A] text-white' : 'bg-[#F1F5F9] text-[#334155] hover:bg-[#E2E8F0]'
                    }`}
                  >
                    {tb.label}
                  </button>
                ))}
              </div>

              {tab === 'lines' && (
                <div className="border border-[#E2E8F0] rounded-lg overflow-hidden">
                  <table className="w-full text-xs">
                    <thead className="bg-[#F1F5F9] text-[#475569] border-b border-[#E2E8F0]">
                      <tr>
                        <th className="px-3 py-2 text-start">SKU</th>
                        <th className="px-3 py-2 text-start">Item</th>
                        <th className="px-3 py-2 text-start">Warehouse</th>
                        <th className="px-3 py-2 text-start">Ordered</th>
                        <th className="px-3 py-2 text-start">Allocated</th>
                        <th className="px-3 py-2 text-start">Picked</th>
                        <th className="px-3 py-2 text-start">Remaining</th>
                        <th className="px-3 py-2 text-start">Packed</th>
                        <th className="px-3 py-2 text-start">Shipped</th>
                        {canViewFinance && <th className="px-3 py-2 text-start">Total</th>}
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#E2E8F0]">
                      {lines.map((l) => (
                        <tr key={String(l.id)}>
                          <td className="px-3 py-2 font-mono font-semibold">{String(l.item_code)}</td>
                          <td className="px-3 py-2">{lang === 'ar' ? String(l.name_ar) : String(l.search_name)}</td>
                          <td className="px-3 py-2 font-medium">{String(l.warehouse_name || l.warehouse_id)}</td>
                          <td className="px-3 py-2 tabular-nums">{String(l.ordered_qty)}</td>
                          <td className="px-3 py-2 tabular-nums">{String(l.allocated_qty)}</td>
                          <td className="px-3 py-2 tabular-nums font-semibold text-[#166534]">{String(l.picked_qty)}</td>
                          <td className="px-3 py-2 tabular-nums font-semibold text-[#92400E]">{String(l.remaining_pick_qty)}</td>
                          <td className="px-3 py-2 tabular-nums">{String(l.packed_qty)}</td>
                          <td className="px-3 py-2 tabular-nums">{String(l.shipped_qty)}</td>
                          {canViewFinance && (
                            <td className="px-3 py-2">
                              <FinancialCell value={l.line_total} canView={canViewFinance} />
                            </td>
                          )}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}

              {tab === 'picking' && (
                <div className="space-y-4">
                  <div className="border border-[#E2E8F0] rounded-lg overflow-hidden">
                    <div className="px-3 py-2 bg-[#F1F5F9] border-b border-[#E2E8F0] font-semibold">
                      {lang === 'ar' ? 'أذون التجهيز حسب المستودع' : 'Warehouse Picking Tasks'}
                    </div>
                    <table className="w-full text-xs">
                      <thead className="bg-[#F8FAFC] text-[#64748B] border-b border-[#E2E8F0]">
                        <tr>
                          <th className="px-3 py-2 text-start">Pick #</th>
                          <th className="px-3 py-2 text-start">Warehouse</th>
                          <th className="px-3 py-2 text-start">Assigned Picker</th>
                          <th className="px-3 py-2 text-start">Status</th>
                          <th className="px-3 py-2 text-start">Created</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[#E2E8F0]">
                        {pickingOrders.length === 0 ? (
                          <tr>
                            <td colSpan={5} className="px-3 py-4 text-center text-[#64748B]">
                              {lang === 'ar' ? 'لا توجد أذون تجهيز بعد.' : 'No picking lists created yet.'}
                            </td>
                          </tr>
                        ) : (
                          pickingOrders.map((pk) => (
                            <tr key={String(pk.id)}>
                              <td className="px-3 py-2 font-mono font-semibold">{String(pk.picking_number)}</td>
                              <td className="px-3 py-2">{String(pk.warehouse_name || pk.warehouse_id)}</td>
                              <td className="px-3 py-2">{String(pk.assigned_picker_name || pk.picker_name)}</td>
                              <td className="px-3 py-2"><StatusIndicator status={String(pk.status)} /></td>
                              <td className="px-3 py-2 tabular-nums text-[#64748B]">{String(pk.created_at)}</td>
                            </tr>
                          ))
                        )}
                      </tbody>
                    </table>
                  </div>

                  <div className="border border-[#E2E8F0] rounded-lg overflow-hidden">
                    <div className="px-3 py-2 bg-[#F1F5F9] border-b border-[#E2E8F0] font-semibold">
                      {lang === 'ar' ? 'حركات التجهيز الفعلية والعكس' : 'Immutable Picking Transactions'}
                    </div>
                    <table className="w-full text-xs">
                      <thead className="bg-[#F8FAFC] text-[#64748B] border-b border-[#E2E8F0]">
                        <tr>
                          <th className="px-3 py-2 text-start">Tx #</th>
                          <th className="px-3 py-2 text-start">Warehouse</th>
                          <th className="px-3 py-2 text-start">Item</th>
                          <th className="px-3 py-2 text-start">Delta</th>
                          <th className="px-3 py-2 text-start">Cumulative</th>
                          <th className="px-3 py-2 text-start">Operator</th>
                          <th className="px-3 py-2 text-start">Timestamp</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[#E2E8F0]">
                        {pickingTransactions.length === 0 ? (
                          <tr>
                            <td colSpan={7} className="px-3 py-4 text-center text-[#64748B]">
                              {lang === 'ar' ? 'لا توجد حركات تجهيز فعلية بعد.' : 'No floor pick transactions yet.'}
                            </td>
                          </tr>
                        ) : (
                          pickingTransactions.map((tx) => (
                            <tr key={String(tx.id)}>
                              <td className="px-3 py-2 font-mono">{String(tx.tx_number)}</td>
                              <td className="px-3 py-2">{String(tx.warehouse_id)}</td>
                              <td className="px-3 py-2 font-mono">{String(tx.item_code)}</td>
                              <td className={`px-3 py-2 tabular-nums font-bold ${Number(tx.qty_delta) < 0 ? 'text-[#991B1B]' : 'text-[#166534]'}`}>
                                {Number(tx.qty_delta) > 0 ? `+${tx.qty_delta}` : tx.qty_delta}
                              </td>
                              <td className="px-3 py-2 tabular-nums">
                                {String(tx.prev_picked_qty)} → {String(tx.new_picked_qty)} (Rem: {String(tx.remaining_after_qty)})
                              </td>
                              <td className="px-3 py-2">{String(tx.user_name)}</td>
                              <td className="px-3 py-2 tabular-nums text-[#64748B]">{String(tx.created_at)}</td>
                            </tr>
                          ))
                        )}
                      </tbody>
                    </table>
                  </div>

                  {assignmentHistory.length > 0 && (
                    <div className="border border-[#E2E8F0] rounded-lg divide-y divide-[#E2E8F0]">
                      <div className="px-3 py-2 bg-[#F1F5F9] font-semibold">Picker Reassignment Audit</div>
                      {assignmentHistory.map((ah) => (
                        <div key={String(ah.id)} className="px-3 py-2 flex items-center justify-between gap-2">
                          <span>
                            <strong>{String(ah.from_user_name || 'Unassigned')}</strong> → <strong>{String(ah.to_user_name)}</strong> ({String(ah.reason)})
                          </span>
                          <span className="text-[#64748B] tabular-nums">{String(ah.reassigned_by_name)} · {String(ah.reassigned_at)}</span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}

              {tab === 'printing' && (
                <div className="border border-[#E2E8F0] rounded-lg overflow-hidden">
                  <table className="w-full text-xs">
                    <thead className="bg-[#F1F5F9] text-[#475569] border-b border-[#E2E8F0]">
                      <tr>
                        <th className="px-3 py-2 text-start">Job #</th>
                        <th className="px-3 py-2 text-start">Document Type</th>
                        <th className="px-3 py-2 text-start">Print #</th>
                        <th className="px-3 py-2 text-start">Copies</th>
                        <th className="px-3 py-2 text-start">Printed By</th>
                        <th className="px-3 py-2 text-start">Timestamp</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#E2E8F0]">
                      {printHistory.length === 0 ? (
                        <tr>
                          <td colSpan={6} className="px-3 py-4 text-center text-[#64748B]">
                            {lang === 'ar' ? 'لم تُطبع مستندات لهذا الطلب بعد.' : 'No documents printed for this order yet.'}
                          </td>
                        </tr>
                      ) : (
                        printHistory.map((pj) => (
                          <tr key={String(pj.id)}>
                            <td className="px-3 py-2 font-mono">{String(pj.id)}</td>
                            <td className="px-3 py-2">{String(pj.document_type)}</td>
                            <td className="px-3 py-2 font-mono tabular-nums">#{String(pj.document_version || 1)}</td>
                            <td className="px-3 py-2 tabular-nums">{String(pj.copies)}x</td>
                            <td className="px-3 py-2">{String(pj.printed_by_name)}</td>
                            <td className="px-3 py-2 tabular-nums text-[#64748B]">{String(pj.printed_at)}</td>
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                </div>
              )}

              {tab === 'history' && (
                <div className="border border-[#E2E8F0] rounded-lg divide-y divide-[#E2E8F0]">
                  {history.map((h) => (
                    <div key={String(h.id)} className="px-3 py-2 flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <span className="font-semibold text-[#0F172A]">{String(h.from_status || 'START')} → {String(h.to_status)}</span>
                        <span className="mx-2 text-[#64748B]">·</span>
                        <span className="text-[#64748B]">{String(h.reason || '')}</span>
                      </div>
                      <div className="text-[#64748B] tabular-nums">{String(h.changed_by_name)} · {String(h.changed_at)}</div>
                    </div>
                  ))}
                </div>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
};
