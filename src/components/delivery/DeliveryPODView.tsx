import React, { useEffect, useState } from 'react';
import { CheckSquare, Printer, RefreshCw, X } from 'lucide-react';
import { apiRequest } from '../../services/api';
import { useTranslation } from '../../services/i18n';
import { AuthUser, Language } from '../../types';
import { StatusIndicator } from '../ui/StatusIndicator';

interface DeliveryPODViewProps {
  user: AuthUser;
  lang: Language;
  onPrintPod: (orderNumber: string) => void;
}

export const DeliveryPODView: React.FC<DeliveryPODViewProps> = ({ user, lang, onPrintPod }) => {
  const t = useTranslation(lang);
  const [orders, setOrders] = useState<Array<Record<string, unknown>>>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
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
    try {
      const res = await apiRequest<{ orders: Array<Record<string, unknown>> }>('/delivery');
      setOrders(res.orders || []);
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
    if (!podTarget) return;
    setError('');
    try {
      await apiRequest('/delivery/confirm', {
        method: 'POST',
        body: { orderId: podTarget.id, ...form },
      });
      setPodTarget(null);
      load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'POD recording failed');
    }
  };

  return (
    <div className="space-y-4 w-full">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-xl font-bold tracking-tight text-[#0F172A]">{t.navDelivery}</h1>
          <p className="text-xs text-[#64748B]">
            {lang === 'ar'
              ? 'تسجيل إثبات التسليم الفعلي للعميل (تسليم كامل / جزئي / مرتجع) وتوليد الفاتورة التلقائية'
              : 'Record signed Proof of Delivery (POD) with recipient verification, partial exceptions, and automated invoicing'}
          </p>
        </div>
        <button type="button" onClick={load} className="inline-flex items-center gap-1.5 h-9 px-3 text-xs font-medium border border-[#E5E7EB] rounded-lg bg-[#FFFFFF] hover:bg-[#F8FAFC]">
          <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
          <span>{t.refresh}</span>
        </button>
      </div>

      {error && <div className="p-3 rounded-lg border border-red-200 bg-red-50 text-xs text-[#DC2626]">{error}</div>}

      <div className="bg-[#FFFFFF] border border-[#E5E7EB] rounded-xl overflow-hidden w-full">
        <div className="overflow-x-auto w-full">
          <table className="w-full text-xs">
            <thead className="bg-[#F1F5F9] text-[#475569] border-b border-[#E5E7EB]">
              <tr>
                <th className="px-4 py-3 text-start font-semibold text-[11px]">{t.orderNo}</th>
                <th className="px-4 py-3 text-start font-semibold text-[11px]">BOL / Shipment</th>
                <th className="px-4 py-3 text-start font-semibold text-[11px]">{t.customer}</th>
                <th className="px-4 py-3 text-start font-semibold text-[11px]">Recipient / POD</th>
                <th className="px-4 py-3 text-start font-semibold text-[11px]">{t.status}</th>
                <th className="px-4 py-3 text-start font-semibold text-[11px]">{t.actions}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#E5E7EB]">
              {orders.length === 0 ? (
                <tr><td colSpan={6} className="px-4 py-6 text-center text-[#64748B]">{t.noRecords}</td></tr>
              ) : (
                orders.map((o) => {
                  const pod = o.pod as Record<string, unknown> | null;
                  const canConfirm = (o.status === 'Shipped' || o.status === 'Partially Delivered') && user.permissions.includes('delivery.confirm');
                  return (
                    <tr key={String(o.id)} className="hover:bg-[#F7F8FA]">
                      <td className="px-4 py-2.5 font-mono font-semibold text-[#172033]">{String(o.order_number)}</td>
                      <td className="px-4 py-2.5 font-mono text-[#64748B]">{String(o.bol_number || '—')}</td>
                      <td className="px-4 py-2.5">{lang === 'ar' ? String(o.customer_name_ar) : String(o.customer_name)}</td>
                      <td className="px-4 py-2.5 text-[#64748B]">
                        {pod ? `${String(pod.received_by)} (${String(pod.delivery_date)})` : 'Awaiting Customer Signature'}
                      </td>
                      <td className="px-4 py-2.5"><StatusIndicator status={String(o.status)} /></td>
                      <td className="px-4 py-2.5">
                        <div className="flex items-center gap-1.5">
                          {user.permissions.includes('print.execute') && (
                            <button
                              type="button"
                              onClick={() => onPrintPod(String(o.order_number))}
                              className="inline-flex items-center gap-1 px-2 py-1 border border-[#E5E7EB] rounded hover:bg-[#FFFFFF]"
                            >
                              <Printer className="w-3 h-3" />
                              <span>{lang === 'ar' ? 'إشعار تسليم' : 'Delivery Note'}</span>
                            </button>
                          )}
                          {canConfirm && (
                            <button
                              type="button"
                              onClick={() => openPodModal(o)}
                              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded bg-[#16A34A] text-white font-medium hover:bg-green-700"
                            >
                              <CheckSquare className="w-3.5 h-3.5" />
                              <span>{lang === 'ar' ? 'تسجيل إثبات التسليم' : 'Record POD'}</span>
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
      </div>

      {podTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/35 p-4">
          <div className="w-full max-w-lg bg-[#FFFFFF] border border-[#E5E7EB] rounded-lg shadow-lg">
            <div className="px-5 py-3.5 border-b border-[#E5E7EB] flex items-center justify-between">
              <h3 className="text-sm font-semibold">{lang === 'ar' ? 'تأكيد التسليم (POD)' : 'Confirm Proof of Delivery'} — {String(podTarget.order_number)}</h3>
              <button type="button" onClick={() => setPodTarget(null)}><X className="w-4 h-4 text-[#64748B]" /></button>
            </div>
            <form onSubmit={handleSubmit} className="p-5 space-y-3 text-xs">
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block font-medium mb-1">Delivery Outcome</label>
                  <select value={form.outcome} onChange={(e) => setForm({ ...form, outcome: e.target.value })} className="w-full px-2.5 py-1.5 border border-[#E5E7EB] rounded">
                    <option value="Full Delivery">Full Delivery</option>
                    <option value="Partial Delivery">Partial Delivery</option>
                    <option value="Returned">Returned</option>
                  </select>
                </div>
                <div>
                  <label className="block font-medium mb-1">Received By (Customer Signee)</label>
                  <input required value={form.receivedBy} onChange={(e) => setForm({ ...form, receivedBy: e.target.value })} placeholder="Eng. Tarek (Site Receiver)" className="w-full px-2.5 py-1.5 border border-[#E5E7EB] rounded" />
                </div>
                <div>
                  <label className="block font-medium mb-1">Delivered Qty</label>
                  <input type="number" min={0} value={form.deliveredQty} onChange={(e) => setForm({ ...form, deliveredQty: Number(e.target.value) })} className="w-full px-2.5 py-1.5 border border-[#E5E7EB] rounded tabular-nums" />
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label className="block font-medium mb-1">Missing</label>
                    <input type="number" min={0} value={form.missingQty} onChange={(e) => setForm({ ...form, missingQty: Number(e.target.value) })} className="w-full px-2 py-1.5 border border-[#E5E7EB] rounded tabular-nums" />
                  </div>
                  <div>
                    <label className="block font-medium mb-1">Damaged</label>
                    <input type="number" min={0} value={form.damagedQty} onChange={(e) => setForm({ ...form, damagedQty: Number(e.target.value) })} className="w-full px-2 py-1.5 border border-[#E5E7EB] rounded tabular-nums" />
                  </div>
                </div>
              </div>
              <div>
                <label className="block font-medium mb-1">POD Notes</label>
                <input value={form.notes} onChange={(e) => setForm({ ...form, notes: e.target.value })} className="w-full px-2.5 py-1.5 border border-[#E5E7EB] rounded" />
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button type="button" onClick={() => setPodTarget(null)} className="px-3 py-1.5 border border-[#E5E7EB] rounded">{t.cancel}</button>
                <button type="submit" className="px-4 py-1.5 bg-[#16A34A] text-white rounded font-medium">{lang === 'ar' ? 'اعتماد التسليم' : 'Submit POD'}</button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
