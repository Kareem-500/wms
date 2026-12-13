import React, { useEffect, useState } from 'react';
import { CheckCircle2, CheckSquare, FileCheck2, Lock, Printer, RefreshCw, X } from 'lucide-react';
import { apiRequest } from '../../services/api';
import { useTranslation } from '../../services/i18n';
import { AuthUser, Language } from '../../types';
import { ButtonSpinner, TableSkeleton } from '../ui/LoadingSpinner';
import { StatusIndicator } from '../ui/StatusIndicator';

interface DeliveryPODViewProps {
  user: AuthUser;
  lang: Language;
  onPrintPod: (orderNumber: string) => void;
  onPrintDeliveryPermission?: (orderNumber: string) => void;
}

export const DeliveryPODView: React.FC<DeliveryPODViewProps> = ({
  user,
  lang,
  onPrintPod,
  onPrintDeliveryPermission,
}) => {
  const t = useTranslation(lang);
  const [orders, setOrders] = useState<Array<Record<string, unknown>>>([]);
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  const [successMsg, setSuccessMsg] = useState('');
  const [podTarget, setPodTarget] = useState<Record<string, unknown> | null>(null);
  const [form, setForm] = useState({
    outcome: 'Full Delivery',
    receivedBy: '',
    deliveryRep: user.name,
    supervisorName: '',
    deliveredQty: 0,
    missingQty: 0,
    damagedQty: 0,
    notes: '',
  });

  const load = async () => {
    setLoading(true);
    setError('');
    try {
      const res = await apiRequest<{ orders: Array<Record<string, unknown>> }>('/delivery');
      setOrders(res.orders || []);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load delivery queue');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load();
  }, []);

  const openPodModal = (o: Record<string, unknown>) => {
    const lines = (o.lines as Array<Record<string, unknown>>) || [];
    const totalShipped = lines.reduce((s, l) => s + Number(l.shipped_qty || l.ordered_qty), 0);
    setPodTarget(o);
    setError('');
    setForm({
      outcome: 'Full Delivery',
      receivedBy: '',
      deliveryRep: String(o.driver_name || user.name),
      supervisorName: user.name,
      deliveredQty: totalShipped,
      missingQty: 0,
      damagedQty: 0,
      notes: '',
    });
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!podTarget || submitting) return;
    setSubmitting(true);
    setError('');
    setSuccessMsg('');
    const idempotencyKey = `POD-CONFIRM-${String(podTarget.id)}-${Date.now()}`;
    try {
      await apiRequest('/delivery/confirm', {
        method: 'POST',
        idempotencyKey,
        body: { orderId: podTarget.id, ...form, idempotencyKey },
      });
      const confirmedOrderNo = String(podTarget.order_number);
      setPodTarget(null);
      setSuccessMsg(
        lang === 'ar'
          ? `تم تأكيد التسليم للطلب ${confirmedOrderNo}. يمكنك الآن طباعة مستند إثبات التسليم (POD).`
          : `Delivery confirmed for ${confirmedOrderNo}. Proof of Delivery (POD) document is now unlocked for printing.`
      );
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Delivery confirmation failed');
    } finally {
      setSubmitting(false);
    }
  };

  const canPrint = user.permissions.includes('print.execute');

  return (
    <div className="space-y-4 w-full">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold tracking-tight text-[#0F172A]">{t.navDelivery}</h1>
          <p className="text-xs text-[#64748B]">
            {lang === 'ar'
              ? 'سير عمل التسليم المعتمد: تأكيد التسليم أولاً ثم توليد وطباعة إثبات التسليم (POD) مع تتبع سجل الطباعة'
              : 'Controlled delivery workflow: confirm delivery first, then generate and print Proof of Delivery (POD)'}
          </p>
        </div>
        <button
          type="button"
          onClick={load}
          disabled={loading}
          className="inline-flex items-center gap-1.5 h-9 px-3 text-xs font-medium border border-[#E2E8F0] rounded-lg bg-[#FFFFFF] hover:bg-[#F8FAFC] text-[#334155]"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
          <span>{t.refresh}</span>
        </button>
      </div>

      {/* Workflow Sequence Strip */}
      <div className="bg-[#FFFFFF] border border-[#E2E8F0] rounded-xl px-4 py-3 flex flex-wrap items-center gap-2 text-[11px] text-[#475569]">
        <span className="font-semibold text-[#0F172A]">
          {lang === 'ar' ? 'تسلسل إثبات التسليم:' : 'Controlled POD Sequence:'}
        </span>
        <span className="px-2 py-0.5 rounded bg-[#F1F5F9] border border-[#E2E8F0]">1. Shipped</span>
        <span>→</span>
        <span className="px-2 py-0.5 rounded bg-[#FEF3C7] border border-[#FDE68A] text-[#92400E] font-medium">2. Delivery Confirmation</span>
        <span>→</span>
        <span className="px-2 py-0.5 rounded bg-[#DCFCE7] border border-[#BBF7D0] text-[#166534] font-medium">3. POD Generated</span>
        <span>→</span>
        <span className="px-2 py-0.5 rounded bg-[#F1F5F9] border border-[#E2E8F0] font-medium">4. POD Printed & Logged</span>
      </div>

      {error && <div className="p-3 rounded-lg border border-[#FECACA] bg-[#FEE2E2] text-xs text-[#991B1B] font-medium">{error}</div>}
      {successMsg && <div className="p-3 rounded-lg border border-[#BBF7D0] bg-[#DCFCE7] text-xs text-[#166534] font-medium">{successMsg}</div>}

      <div className="bg-[#FFFFFF] border border-[#E2E8F0] rounded-xl overflow-hidden w-full">
        {loading && orders.length === 0 ? (
          <TableSkeleton rows={5} cols={6} standalone />
        ) : (
          <div className="overflow-x-auto w-full">
            <table className="w-full text-xs">
              <thead className="bg-[#F1F5F9] text-[#475569] border-b border-[#E2E8F0]">
                <tr>
                  <th className="px-4 py-3 text-start font-semibold text-[11px]">{t.orderNo}</th>
                  <th className="px-4 py-3 text-start font-semibold text-[11px]">BOL / Shipment</th>
                  <th className="px-4 py-3 text-start font-semibold text-[11px]">{t.customer}</th>
                  <th className="px-4 py-3 text-start font-semibold text-[11px]">
                    {lang === 'ar' ? 'تأكيد الاستلام (POD)' : 'Delivery Confirmation'}
                  </th>
                  <th className="px-4 py-3 text-start font-semibold text-[11px]">{t.status}</th>
                  <th className="px-4 py-3 text-start font-semibold text-[11px]">{t.actions}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E2E8F0]">
                {orders.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="px-4 py-8 text-center text-[#64748B]">
                      {t.noRecords}
                    </td>
                  </tr>
                ) : (
                  orders.map((o) => {
                    const pod = o.pod as Record<string, unknown> | null;
                    const podReady = Boolean(o.pod_ready_for_print || (pod && ['Delivered', 'Partially Delivered', 'Closed'].includes(String(o.status))));
                    const podPrintCount = Number(o.pod_print_count || 0);
                    const canConfirm =
                      (o.status === 'Shipped' || o.status === 'Partially Delivered') &&
                      !['Delivered', 'Closed'].includes(String(o.status)) &&
                      user.permissions.includes('delivery.confirm');

                    return (
                      <tr key={String(o.id)} className="hover:bg-[#F8FAFC]">
                        <td className="px-4 py-3 font-mono font-semibold text-[#0F172A]">{String(o.order_number)}</td>
                        <td className="px-4 py-3 font-mono text-[#64748B]">{String(o.bol_number || '—')}</td>
                        <td className="px-4 py-3">
                          <div className="font-medium text-[#0F172A]">
                            {lang === 'ar' ? String(o.customer_name_ar) : String(o.customer_name)}
                          </div>
                          {Boolean(o.customer_weekly_holiday) && (
                            <div className="text-[11px] text-[#64748B]">
                              {lang === 'ar' ? 'عطلة العميل:' : 'Weekly Holiday:'} {String(o.customer_weekly_holiday)}
                            </div>
                          )}
                        </td>
                        <td className="px-4 py-3 text-[#475569]">
                          {pod ? (
                            <div className="space-y-0.5">
                              <div className="inline-flex items-center gap-1 text-[#166534] font-medium">
                                <CheckCircle2 className="w-3.5 h-3.5" />
                                <span>{String(pod.received_by)}</span>
                              </div>
                              <div className="text-[11px] text-[#64748B] tabular-nums">
                                {String(pod.delivery_date)} · {String(pod.outcome)}
                              </div>
                            </div>
                          ) : (
                            <span className="inline-flex items-center gap-1 text-[#92400E]">
                              <Lock className="w-3 h-3" />
                              <span>{lang === 'ar' ? 'بانتظار تأكيد التسليم' : 'Pending Delivery Confirmation'}</span>
                            </span>
                          )}
                        </td>
                        <td className="px-4 py-3">
                          <StatusIndicator status={String(o.status)} />
                        </td>
                        <td className="px-4 py-3">
                          <div className="flex flex-wrap items-center gap-2">
                            {canConfirm && (
                              <button
                                type="button"
                                onClick={() => openPodModal(o)}
                                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#0F172A] text-white font-medium hover:bg-[#334155]"
                              >
                                <CheckSquare className="w-3.5 h-3.5" />
                                <span>{lang === 'ar' ? 'تأكيد التسليم' : 'Confirm Delivery'}</span>
                              </button>
                            )}

                            {!podReady && canPrint && onPrintDeliveryPermission && (
                              <button
                                type="button"
                                onClick={() => onPrintDeliveryPermission(String(o.order_number))}
                                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-[#E2E8F0] bg-white text-[#334155] hover:bg-[#F8FAFC]"
                              >
                                <FileCheck2 className="w-3.5 h-3.5" />
                                <span>{lang === 'ar' ? 'إذن تسليم' : 'Delivery Permission'}</span>
                              </button>
                            )}

                            {podReady && canPrint ? (
                              <button
                                type="button"
                                onClick={() => onPrintPod(String(o.order_number))}
                                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-[#BBF7D0] bg-[#DCFCE7] text-[#166534] font-semibold hover:bg-green-200/70"
                              >
                                <Printer className="w-3.5 h-3.5" />
                                <span>
                                  {podPrintCount > 0
                                    ? lang === 'ar'
                                      ? `إعادة طباعة POD (${podPrintCount})`
                                      : `Reprint POD (${podPrintCount})`
                                    : lang === 'ar'
                                    ? 'طباعة إثبات التسليم (POD)'
                                    : 'Print POD'}
                                </span>
                              </button>
                            ) : (
                              <span
                                title={lang === 'ar' ? 'تُتاح طباعة POD فقط بعد تأكيد التسليم' : 'POD printing unlocks only after delivery confirmation'}
                                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-[#E2E8F0] bg-[#F8FAFC] text-[#94A3B8] cursor-not-allowed"
                              >
                                <Lock className="w-3 h-3" />
                                <span>{lang === 'ar' ? 'POD مغلق' : 'POD Locked'}</span>
                              </span>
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
        )}
      </div>

      {podTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4" onClick={() => !submitting && setPodTarget(null)}>
          <div className="w-full max-w-lg max-h-[90vh] overflow-y-auto bg-[#FFFFFF] border border-[#E2E8F0] rounded-xl shadow-xl" onClick={(e) => e.stopPropagation()}>
            <div className="px-5 py-3.5 border-b border-[#E2E8F0] flex items-center justify-between">
              <h3 className="text-sm font-semibold text-[#0F172A]">
                {lang === 'ar' ? 'تأكيد التسليم وتوليد إثبات التسليم (POD)' : 'Confirm Delivery & Unlock POD'} — {String(podTarget.order_number)}
              </h3>
              <button type="button" disabled={submitting} onClick={() => setPodTarget(null)}>
                <X className="w-4 h-4 text-[#64748B]" />
              </button>
            </div>
            <form onSubmit={handleSubmit} className="p-5 space-y-3.5 text-xs">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block font-medium text-[#334155] mb-1">Delivery Outcome</label>
                  <select
                    value={form.outcome}
                    onChange={(e) => setForm({ ...form, outcome: e.target.value })}
                    className="w-full px-2.5 py-2 border border-[#E2E8F0] rounded-lg"
                  >
                    <option value="Full Delivery">Full Delivery</option>
                    <option value="Partial Delivery">Partial Delivery</option>
                    <option value="Returned">Returned</option>
                  </select>
                </div>
                <div>
                  <label className="block font-medium text-[#334155] mb-1">Received By (Customer Signee)</label>
                  <input
                    required
                    value={form.receivedBy}
                    onChange={(e) => setForm({ ...form, receivedBy: e.target.value })}
                    placeholder="Eng. Tarek (Site Receiver)"
                    className="w-full px-2.5 py-2 border border-[#E2E8F0] rounded-lg"
                  />
                </div>
                <div>
                  <label className="block font-medium text-[#334155] mb-1">Delivered Qty</label>
                  <input
                    type="number"
                    min={0}
                    value={form.deliveredQty}
                    onChange={(e) => setForm({ ...form, deliveredQty: Number(e.target.value) })}
                    className="w-full px-2.5 py-2 border border-[#E2E8F0] rounded-lg tabular-nums"
                  />
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label className="block font-medium text-[#334155] mb-1">Missing</label>
                    <input
                      type="number"
                      min={0}
                      value={form.missingQty}
                      onChange={(e) => setForm({ ...form, missingQty: Number(e.target.value) })}
                      className="w-full px-2.5 py-2 border border-[#E2E8F0] rounded-lg tabular-nums"
                    />
                  </div>
                  <div>
                    <label className="block font-medium text-[#334155] mb-1">Damaged</label>
                    <input
                      type="number"
                      min={0}
                      value={form.damagedQty}
                      onChange={(e) => setForm({ ...form, damagedQty: Number(e.target.value) })}
                      className="w-full px-2.5 py-2 border border-[#E2E8F0] rounded-lg tabular-nums"
                    />
                  </div>
                </div>
              </div>
              <div>
                <label className="block font-medium text-[#334155] mb-1">Delivery Notes</label>
                <input
                  value={form.notes}
                  onChange={(e) => setForm({ ...form, notes: e.target.value })}
                  placeholder="Optional site confirmation notes"
                  className="w-full px-2.5 py-2 border border-[#E2E8F0] rounded-lg"
                />
              </div>
              <div className="flex justify-end gap-2 pt-3 border-t border-[#E2E8F0]">
                <button
                  type="button"
                  disabled={submitting}
                  onClick={() => setPodTarget(null)}
                  className="px-3.5 py-2 border border-[#E2E8F0] rounded-lg text-[#475569] hover:bg-[#F8FAFC]"
                >
                  {t.cancel}
                </button>
                <button
                  type="submit"
                  disabled={submitting}
                  className="inline-flex items-center gap-1.5 px-4 py-2 bg-[#0F172A] text-white rounded-lg font-medium hover:bg-[#334155] disabled:opacity-50"
                >
                  {submitting && <ButtonSpinner light />}
                  <span>{lang === 'ar' ? 'تأكيد التسليم وإتاحة POD' : 'Confirm Delivery'}</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
