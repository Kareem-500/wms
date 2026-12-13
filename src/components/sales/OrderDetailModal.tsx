import React, { useEffect, useState } from 'react';
import { apiRequest } from '../../services/api';
import { useTranslation } from '../../services/i18n';
import { AuthUser, Language } from '../../types';
import { FinancialCell } from '../ui/FinancialCell';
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

  return (
    <div
      className="no-print fixed inset-0 z-50 flex items-center justify-center bg-slate-900/35 p-4"
      onClick={onClose}
    >
      <div
        className="w-full max-w-5xl bg-[#FFFFFF] border border-[#E5E7EB] rounded-lg shadow-lg max-h-[90vh] flex flex-col"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="px-5 py-3 border-b border-[#E5E7EB] flex items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2.5">
            <h3 className="text-sm font-bold text-[#111827]">
              {order ? `${String(order.order_number)} (v${String(order.version)})` : t.loading}
            </h3>
            {order && <StatusIndicator status={String(order.status)} />}
            {order?.picking_status && <StatusIndicator status={String(order.picking_status)} />}
            {calMeta?.isHoliday ? (
              <span className="text-[11px] font-semibold text-[#B91C1C]">
                {String(calMeta.holidayName || 'Holiday')}
              </span>
            ) : calMeta?.isNonWorkingWeekday ? (
              <span className="text-[11px] font-semibold text-[#B45309]">Non-Working Day</span>
            ) : null}
          </div>
          <div className="flex items-center gap-2">
            {order && user.permissions.includes('print.execute') && (
              <button
                type="button"
                onClick={() => onPrintOrder(String(order.order_number), 'sales_order')}
                className="px-3 py-1 text-xs font-medium rounded bg-[#F3F4F6] hover:bg-[#E5E7EB] text-[#111827]"
              >
                Print
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              className="px-2.5 py-1 text-xs font-medium rounded text-[#6B7280] hover:text-[#111827] hover:bg-[#F3F4F6]"
            >
              {t.close}
            </button>
          </div>
        </div>

        <div className="p-5 overflow-y-auto space-y-4 text-xs">
          {loading || !order ? (
            <div className="text-center py-8 text-[#64748B]">{t.loading}</div>
          ) : (
            <>
              <div className="grid grid-cols-2 sm:grid-cols-5 gap-3 bg-[#F7F8FA] border border-[#E5E7EB] rounded p-3">
                <div>
                  <div className="text-[#64748B]">{t.customer}</div>
                  <div className="font-semibold text-[#172033] mt-0.5">
                    {lang === 'ar' ? String(order.customer_name_ar) : String(order.customer_name)}
                  </div>
                </div>
                <div>
                  <div className="text-[#64748B]">{t.warehouse}</div>
                  <div className="font-semibold text-[#172033] mt-0.5">{String(order.warehouse_id)}</div>
                </div>
                <div>
                  <div className="text-[#64748B]">{lang === 'ar' ? 'طريقة التسليم' : 'Delivery Method'}</div>
                  <div className="font-semibold text-[#172033] mt-0.5">{String(order.delivery_method)}</div>
                </div>
                <div>
                  <div className="text-[#64748B]">{lang === 'ar' ? 'المسؤول' : 'Assigned / WH Resp'}</div>
                  <div className="font-semibold text-[#172033] mt-0.5">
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

              {/* Detail Sub-Tabs */}
              <div className="flex flex-wrap gap-2 border-b border-[#E5E7EB] pb-2">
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
                    className={`px-3 py-1 rounded font-medium ${
                      tab === tb.id ? 'bg-[#2563EB] text-white' : 'bg-[#F7F8FA] text-[#172033] hover:bg-[#E5E7EB]/60'
                    }`}
                  >
                    {tb.label}
                  </button>
                ))}
              </div>

              {tab === 'lines' && (
                <div className="border border-[#E5E7EB] rounded overflow-hidden">
                  <table className="w-full text-xs">
                    <thead className="bg-[#F7F8FA] text-[#64748B] border-b border-[#E5E7EB]">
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
                        <th className="px-3 py-2 text-start">Total</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#E5E7EB]">
                      {lines.map((l) => (
                        <tr key={String(l.id)}>
                          <td className="px-3 py-2 font-mono font-semibold">{String(l.item_code)}</td>
                          <td className="px-3 py-2">{lang === 'ar' ? String(l.name_ar) : String(l.search_name)}</td>
                          <td className="px-3 py-2 font-medium">{String(l.warehouse_name || l.warehouse_id)}</td>
                          <td className="px-3 py-2 tabular-nums">{String(l.ordered_qty)}</td>
                          <td className="px-3 py-2 tabular-nums">{String(l.allocated_qty)}</td>
                          <td className="px-3 py-2 tabular-nums font-semibold text-[#16A34A]">{String(l.picked_qty)}</td>
                          <td className="px-3 py-2 tabular-nums font-semibold text-[#D97706]">{String(l.remaining_pick_qty)}</td>
                          <td className="px-3 py-2 tabular-nums">{String(l.packed_qty)}</td>
                          <td className="px-3 py-2 tabular-nums">{String(l.shipped_qty)}</td>
                          <td className="px-3 py-2">
                            <FinancialCell value={l.line_total} canView={canViewFinance} />
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}

              {tab === 'picking' && (
                <div className="space-y-4">
                  <div className="border border-[#E5E7EB] rounded overflow-hidden">
                    <div className="px-3 py-2 bg-[#F7F8FA] border-b border-[#E5E7EB] font-semibold">
                      {lang === 'ar' ? 'أذون التجهيز حسب المستودع' : 'Warehouse Picking Tasks'}
                    </div>
                    <table className="w-full text-xs">
                      <thead className="bg-[#F7F8FA] text-[#64748B] border-b border-[#E5E7EB]">
                        <tr>
                          <th className="px-3 py-2 text-start">Pick #</th>
                          <th className="px-3 py-2 text-start">Warehouse</th>
                          <th className="px-3 py-2 text-start">Assigned Picker</th>
                          <th className="px-3 py-2 text-start">Status</th>
                          <th className="px-3 py-2 text-start">Created</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[#E5E7EB]">
                        {pickingOrders.length === 0 ? (
                          <tr><td colSpan={5} className="px-3 py-4 text-center text-[#64748B]">No picking lists created yet.</td></tr>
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

                  <div className="border border-[#E5E7EB] rounded overflow-hidden">
                    <div className="px-3 py-2 bg-[#F7F8FA] border-b border-[#E5E7EB] font-semibold">
                      {lang === 'ar' ? 'حركات التجهيز الفعلية والعكس' : 'Immutable Picking Transactions'}
                    </div>
                    <table className="w-full text-xs">
                      <thead className="bg-[#F7F8FA] text-[#64748B] border-b border-[#E5E7EB]">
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
                      <tbody className="divide-y divide-[#E5E7EB]">
                        {pickingTransactions.length === 0 ? (
                          <tr><td colSpan={7} className="px-3 py-4 text-center text-[#64748B]">No floor pick transactions yet.</td></tr>
                        ) : (
                          pickingTransactions.map((tx) => (
                            <tr key={String(tx.id)}>
                              <td className="px-3 py-2 font-mono">{String(tx.tx_number)}</td>
                              <td className="px-3 py-2">{String(tx.warehouse_id)}</td>
                              <td className="px-3 py-2 font-mono">{String(tx.item_code)}</td>
                              <td className={`px-3 py-2 tabular-nums font-bold ${Number(tx.qty_delta) < 0 ? 'text-[#DC2626]' : 'text-[#16A34A]'}`}>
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
                    <div className="border border-[#E5E7EB] rounded divide-y divide-[#E5E7EB]">
                      <div className="px-3 py-2 bg-[#F7F8FA] font-semibold">Picker Reassignment Audit</div>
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
                <div className="border border-[#E5E7EB] rounded overflow-hidden">
                  <table className="w-full text-xs">
                    <thead className="bg-[#F7F8FA] text-[#64748B] border-b border-[#E5E7EB]">
                      <tr>
                        <th className="px-3 py-2 text-start">Job #</th>
                        <th className="px-3 py-2 text-start">Document Type</th>
                        <th className="px-3 py-2 text-start">Version</th>
                        <th className="px-3 py-2 text-start">Paper / Copies</th>
                        <th className="px-3 py-2 text-start">Printed By</th>
                        <th className="px-3 py-2 text-start">Timestamp</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#E5E7EB]">
                      {printHistory.length === 0 ? (
                        <tr><td colSpan={6} className="px-3 py-4 text-center text-[#64748B]">No documents printed for this order yet.</td></tr>
                      ) : (
                        printHistory.map((pj) => (
                          <tr key={String(pj.id)}>
                            <td className="px-3 py-2 font-mono">{String(pj.id)}</td>
                            <td className="px-3 py-2">{String(pj.document_type)}</td>
                            <td className="px-3 py-2 font-mono">
                              v{String(pj.document_version || 1)} {Number(pj.is_reprint) === 1 ? '(REPRINT)' : '(ORIGINAL)'}
                            </td>
                            <td className="px-3 py-2">{String(pj.paper_size)} · {String(pj.copies)}x</td>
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
                <div className="border border-[#E5E7EB] rounded divide-y divide-[#E5E7EB]">
                  {history.map((h) => (
                    <div key={String(h.id)} className="px-3 py-2 flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <span className="font-semibold text-[#172033]">{String(h.from_status || 'START')} → {String(h.to_status)}</span>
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
