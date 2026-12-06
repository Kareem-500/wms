import React, { useEffect, useState } from 'react';
import { Printer, RefreshCw, Truck, X } from 'lucide-react';
import { apiRequest } from '../../services/api';
import { useTranslation } from '../../services/i18n';
import { AuthUser, Language } from '../../types';
import { StatusIndicator } from '../ui/StatusIndicator';

interface ShippingViewProps {
  user: AuthUser;
  lang: Language;
  onPrintBol: (orderNumber: string) => void;
}

export const ShippingView: React.FC<ShippingViewProps> = ({ user, lang, onPrintBol }) => {
  const t = useTranslation(lang);
  const [readyOrders, setReadyOrders] = useState<Array<Record<string, unknown>>>([]);
  const [shippingOrders, setShippingOrders] = useState<Array<Record<string, unknown>>>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [dispatchTarget, setDispatchTarget] = useState<Record<string, unknown> | null>(null);
  const [form, setForm] = useState({
    deliveryType: 'Customer Warehouse Delivery',
    shippingCompany: 'APT Internal Fleet',
    driverName: '',
    driverPhone: '',
    vehiclePlate: '',
    trackingNumber: '',
    notes: '',
  });

  const load = async () => {
    setLoading(true);
    try {
      const res = await apiRequest<{ readyOrders: Array<Record<string, unknown>>; shippingOrders: Array<Record<string, unknown>> }>('/shipping');
      setReadyOrders(res.readyOrders || []);
      setShippingOrders(res.shippingOrders || []);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load();
  }, []);

  const openDispatch = (o: Record<string, unknown>) => {
    setDispatchTarget(o);
    const dm = String(o.delivery_method || 'Customer Warehouse Delivery');
    setForm({
      deliveryType: dm,
      shippingCompany: dm === 'Shipping Company' ? 'Aramex Express Egypt' : 'APT Internal Fleet',
      driverName: 'Mahmoud Hassan',
      driverPhone: '+20 100 554 2210',
      vehiclePlate: 'CAI-8841',
      trackingNumber: `TRK-${Date.now().toString().slice(-6)}`,
      notes: '',
    });
  };

  const handleDispatch = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!dispatchTarget) return;
    setError('');
    try {
      await apiRequest('/shipping/dispatch', {
        method: 'POST',
        body: { orderId: dispatchTarget.id, ...form, supervisorApprovedBy: user.name },
      });
      setDispatchTarget(null);
      load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Dispatch failed');
    }
  };

  const awaitingDispatch = readyOrders.filter((o) => o.status === 'Packed' || o.status === 'Ready to Ship');

  return (
    <div className="space-y-5 w-full">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-xl font-bold tracking-tight text-[#0F172A]">{t.navShipping}</h1>
          <p className="text-xs text-[#64748B]">{t.ruleShipNotice}</p>
        </div>
        <button type="button" onClick={load} className="inline-flex items-center gap-1.5 h-9 px-3 text-xs font-medium border border-[#E5E7EB] rounded-lg bg-[#FFFFFF] hover:bg-[#F8FAFC]">
          <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
          <span>{t.refresh}</span>
        </button>
      </div>

      {error && <div className="p-3 rounded-lg border border-red-200 bg-red-50 text-xs text-[#DC2626]">{error}</div>}

      {/* Awaiting Dispatch */}
      <section className="bg-[#FFFFFF] border border-[#E5E7EB] rounded-xl overflow-hidden w-full">
        <div className="px-4 py-3 border-b border-[#E5E7EB]">
          <h2 className="text-sm font-semibold text-[#0F172A]">
            {lang === 'ar' ? 'طلبات جاهزة للشحن (Ready to Ship)' : 'Staged Orders Awaiting Dispatch'} ({awaitingDispatch.length})
          </h2>
        </div>
        <div className="overflow-x-auto w-full">
          <table className="w-full text-xs">
            <thead className="bg-[#F1F5F9] text-[#475569] border-b border-[#E5E7EB]">
              <tr>
                <th className="px-4 py-3 text-start font-semibold text-[11px]">{t.orderNo}</th>
                <th className="px-4 py-3 text-start font-semibold text-[11px]">{t.customer}</th>
                <th className="px-4 py-3 text-start font-semibold text-[11px]">{lang === 'ar' ? 'طريقة التسليم' : 'Delivery Type'}</th>
                <th className="px-4 py-3 text-start font-semibold text-[11px]">Cartons</th>
                <th className="px-4 py-3 text-start font-semibold text-[11px]">{t.status}</th>
                <th className="px-4 py-3 text-start font-semibold text-[11px]">{t.actions}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#E5E7EB]">
              {awaitingDispatch.length === 0 ? (
                <tr><td colSpan={6} className="px-4 py-6 text-center text-[#64748B]">{t.noRecords}</td></tr>
              ) : (
                awaitingDispatch.map((o) => (
                  <tr key={String(o.id)} className="hover:bg-[#F8FAFC]">
                    <td className="px-4 py-3 font-mono font-semibold text-[#0F172A]">{String(o.order_number)}</td>
                    <td className="px-4 py-3">{lang === 'ar' ? String(o.customer_name_ar) : String(o.customer_name)}</td>
                    <td className="px-4 py-3 text-[#64748B]">{String(o.delivery_method)}</td>
                    <td className="px-4 py-3 tabular-nums font-medium">{String(o.carton_count || (o.cartons as unknown[])?.length || 1)}</td>
                    <td className="px-4 py-3"><StatusIndicator status={String(o.status)} /></td>
                    <td className="px-4 py-3">
                      {user.permissions.includes('shipping.execute') && (
                        <button
                          type="button"
                          onClick={() => openDispatch(o)}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#0F172A] text-white font-medium hover:bg-[#1E293B]"
                        >
                          <Truck className="w-3.5 h-3.5" />
                          <span>{lang === 'ar' ? 'تسجيل انطلاق الشحنة' : 'Dispatch Shipment'}</span>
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

      {/* Active & Dispatched Shipments */}
      <section className="bg-[#FFFFFF] border border-[#E5E7EB] rounded-xl overflow-hidden w-full">
        <div className="px-4 py-3 border-b border-[#E5E7EB]">
          <h2 className="text-sm font-semibold text-[#0F172A]">{lang === 'ar' ? 'بوالص الشحن وسجل الخروج' : 'Dispatched Shipments & Bills of Lading'}</h2>
        </div>
        <div className="overflow-x-auto w-full">
          <table className="w-full text-xs">
            <thead className="bg-[#F1F5F9] text-[#475569] border-b border-[#E5E7EB]">
              <tr>
                <th className="px-4 py-3 text-start font-semibold text-[11px]">BOL / Shipment</th>
                <th className="px-4 py-3 text-start font-semibold text-[11px]">{t.orderNo}</th>
                <th className="px-4 py-3 text-start font-semibold text-[11px]">Carrier / Fleet</th>
                <th className="px-4 py-3 text-start font-semibold text-[11px]">Driver / Vehicle</th>
                <th className="px-4 py-3 text-start font-semibold text-[11px]">Weight / Cartons</th>
                <th className="px-4 py-3 text-start font-semibold text-[11px]">{t.status}</th>
                <th className="px-4 py-3 text-start font-semibold text-[11px]">{t.actions}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#E5E7EB]">
              {shippingOrders.map((sh) => (
                <tr key={String(sh.id)} className="hover:bg-[#F7F8FA]">
                  <td className="px-4 py-2.5 font-mono font-semibold">
                    <div>{String(sh.bol_number)}</div>
                    <div className="text-[11px] text-[#64748B]">{String(sh.shipment_number)}</div>
                  </td>
                  <td className="px-4 py-2.5 font-mono text-[#2563EB]">{String(sh.sales_order_number)}</td>
                  <td className="px-4 py-2.5">
                    <div className="font-medium">{String(sh.shipping_company)}</div>
                    <div className="text-[11px] text-[#64748B]">{String(sh.delivery_type)}</div>
                  </td>
                  <td className="px-4 py-2.5 text-[#64748B]">{String(sh.driver_name)} · {String(sh.vehicle_plate)}</td>
                  <td className="px-4 py-2.5 tabular-nums">{String(sh.total_weight_kg)} kg · {String(sh.total_cartons)} ctns</td>
                  <td className="px-4 py-2.5"><StatusIndicator status={String(sh.status)} /></td>
                  <td className="px-4 py-2.5">
                    <button
                      type="button"
                      onClick={() => onPrintBol(String(sh.sales_order_number))}
                      className="inline-flex items-center gap-1 px-2.5 py-1 border border-[#E5E7EB] rounded hover:bg-[#FFFFFF]"
                    >
                      <Printer className="w-3 h-3" />
                      <span>BOL</span>
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      {dispatchTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/35 p-4">
          <div className="w-full max-w-lg bg-[#FFFFFF] border border-[#E5E7EB] rounded-lg shadow-lg">
            <div className="px-5 py-3.5 border-b border-[#E5E7EB] flex items-center justify-between">
              <h3 className="text-sm font-semibold">{lang === 'ar' ? 'تسجيل شحن وبوليصة' : 'Dispatch Shipment'} — {String(dispatchTarget.order_number)}</h3>
              <button type="button" onClick={() => setDispatchTarget(null)}><X className="w-4 h-4 text-[#64748B]" /></button>
            </div>
            <form onSubmit={handleDispatch} className="p-5 space-y-3 text-xs">
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block font-medium mb-1">Delivery Type</label>
                  <select value={form.deliveryType} onChange={(e) => setForm({ ...form, deliveryType: e.target.value })} className="w-full px-2.5 py-1.5 border border-[#E5E7EB] rounded">
                    <option value="Warehouse Delivery">Warehouse Delivery</option>
                    <option value="Customer Warehouse Delivery">Customer Warehouse Delivery</option>
                    <option value="Shipping Company">Shipping Company</option>
                    <option value="Store Pickup">Store Pickup</option>
                  </select>
                </div>
                <div>
                  <label className="block font-medium mb-1">Shipping Company / Fleet</label>
                  <input required value={form.shippingCompany} onChange={(e) => setForm({ ...form, shippingCompany: e.target.value })} className="w-full px-2.5 py-1.5 border border-[#E5E7EB] rounded" />
                </div>
                <div>
                  <label className="block font-medium mb-1">Driver Name</label>
                  <input value={form.driverName} onChange={(e) => setForm({ ...form, driverName: e.target.value })} className="w-full px-2.5 py-1.5 border border-[#E5E7EB] rounded" />
                </div>
                <div>
                  <label className="block font-medium mb-1">Vehicle Plate</label>
                  <input value={form.vehiclePlate} onChange={(e) => setForm({ ...form, vehiclePlate: e.target.value })} className="w-full px-2.5 py-1.5 border border-[#E5E7EB] rounded font-mono" />
                </div>
                <div className="col-span-2">
                  <label className="block font-medium mb-1">Tracking Number</label>
                  <input value={form.trackingNumber} onChange={(e) => setForm({ ...form, trackingNumber: e.target.value })} className="w-full px-2.5 py-1.5 border border-[#E5E7EB] rounded font-mono" />
                </div>
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button type="button" onClick={() => setDispatchTarget(null)} className="px-3 py-1.5 border border-[#E5E7EB] rounded">{t.cancel}</button>
                <button type="submit" className="px-4 py-1.5 bg-[#2563EB] text-white rounded font-medium">{lang === 'ar' ? 'تأكيد الانطلاق' : 'Confirm Dispatch'}</button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
