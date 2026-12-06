import React, { useEffect, useState } from 'react';
import { ArrowRight, RefreshCw } from 'lucide-react';
import { apiRequest } from '../../services/api';
import { useTranslation } from '../../services/i18n';
import { AuthUser, Language, NavModule } from '../../types';
import { StatusIndicator } from '../ui/StatusIndicator';

interface DashboardViewProps {
  user: AuthUser;
  lang: Language;
  activeWarehouseId: string;
  onNavigate: (mod: NavModule) => void;
  onInspectOrder: (orderId: string) => void;
}

export const DashboardView: React.FC<DashboardViewProps> = ({
  user,
  lang,
  activeWarehouseId,
  onNavigate,
  onInspectOrder,
}) => {
  const t = useTranslation(lang);
  const [kpis, setKpis] = useState<Record<string, number>>({});
  const [recentOrders, setRecentOrders] = useState<Array<Record<string, unknown>>>([]);
  const [statusRows, setStatusRows] = useState<Array<Record<string, unknown>>>([]);
  const [loading, setLoading] = useState(true);

  const load = async () => {
    setLoading(true);
    try {
      const wh = activeWarehouseId ? `&warehouseId=${activeWarehouseId}` : '';
      const [home, ord, rep] = await Promise.all([
        apiRequest<{ kpis: Record<string, number> }>(`/home/invoices-all?${activeWarehouseId ? `warehouseId=${activeWarehouseId}` : ''}`),
        apiRequest<{ orders: Array<Record<string, unknown>> }>(`/orders?page=1&pageSize=8${wh}`),
        user.permissions.includes('reports.read')
          ? apiRequest<{ rows: Array<Record<string, unknown>> }>(`/reports/orders_by_status?${activeWarehouseId ? `warehouseId=${activeWarehouseId}` : ''}`)
          : Promise.resolve({ rows: [] }),
      ]);
      setKpis(home.kpis || {});
      setRecentOrders(ord.orders || []);
      setStatusRows(rep.rows || []);
    } catch {
      // ignore
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load();
  }, [activeWarehouseId]);

  return (
    <div className="space-y-5 w-full">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-xl font-bold tracking-tight text-[#0F172A]">{t.navDashboard}</h1>
          <p className="text-xs text-[#64748B] mt-0.5">
            {lang === 'ar'
              ? 'متابعة حية لدورة التشغيل الموحدة من أمر البيع حتى التسليم والفوترة'
              : 'Real-time operational overview from Sales Order entry to POD Delivery & Settlement'}
          </p>
        </div>
        <button
          type="button"
          onClick={load}
          className="inline-flex items-center gap-1.5 h-9 px-3 text-xs font-medium rounded-lg border border-[#E5E7EB] bg-[#FFFFFF] hover:bg-[#F8FAFC]"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
          <span>{t.refresh}</span>
        </button>
      </div>

      {/* Business Rule Reminder */}
      <div className="bg-[#FFFFFF] border border-[#E5E7EB] rounded-xl px-4 py-3 text-xs text-[#64748B] flex flex-wrap gap-x-6 gap-y-1">
        <span>• {t.rulePickNotice}</span>
        <span>• {t.ruleShipNotice}</span>
      </div>

      {/* Divided Workflow Stage Strip */}
      <div className="bg-[#FFFFFF] border border-[#E5E7EB] rounded-xl overflow-hidden grid grid-cols-2 sm:grid-cols-4 divide-y sm:divide-y-0 sm:divide-x rtl:divide-x-reverse divide-[#E5E7EB]">
        {[
          { label: lang === 'ar' ? 'انتظار التجهيز' : 'Awaiting Pick', count: kpis.pendingPicking || 0, mod: 'picking' as NavModule },
          { label: lang === 'ar' ? 'قيد التجهيز' : 'Picking Floor', count: kpis.pickingInProgress || 0, mod: 'picking' as NavModule },
          { label: lang === 'ar' ? 'التعبئة والباركود' : 'Packing Station', count: (kpis.pickedOrders || 0) + (kpis.packingOrders || 0), mod: 'packing' as NavModule },
          { label: lang === 'ar' ? 'الشحن والتسليم' : 'Shipping & POD', count: (kpis.readyToShip || 0) + (kpis.shipped || 0), mod: 'shipping' as NavModule },
        ].map((stage) => (
          <button
            key={stage.label}
            type="button"
            onClick={() => onNavigate(stage.mod)}
            className="text-start px-5 py-4 hover:bg-[#F8FAFC] transition-colors"
          >
            <div className="text-xs font-medium text-[#64748B]">{stage.label}</div>
            <div className="mt-1.5 flex items-baseline justify-between">
              <span className="text-2xl font-bold text-[#0F172A] tabular-nums">{stage.count}</span>
              <ArrowRight className="w-4 h-4 text-[#2563EB]" />
            </div>
          </button>
        ))}
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
        <div className="lg:col-span-2 bg-[#FFFFFF] border border-[#E5E7EB] rounded-xl overflow-hidden">
          <div className="px-4 py-3 border-b border-[#E5E7EB] flex items-center justify-between">
            <h2 className="text-sm font-semibold text-[#0F172A]">
              {lang === 'ar' ? 'أحدث أوامر البيع' : 'Latest Sales Orders'}
            </h2>
            <button type="button" onClick={() => onNavigate('sales')} className="text-xs text-[#2563EB] font-medium hover:underline">
              {lang === 'ar' ? 'عرض الكل' : 'View All'}
            </button>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead className="bg-[#F1F5F9] text-[#475569] border-b border-[#E5E7EB]">
                <tr>
                  <th className="px-4 py-3 text-start font-semibold text-[11px]">{t.orderNo}</th>
                  <th className="px-4 py-3 text-start font-semibold text-[11px]">{t.customer}</th>
                  <th className="px-4 py-3 text-start font-semibold text-[11px]">{t.warehouse}</th>
                  <th className="px-4 py-3 text-start font-semibold text-[11px]">{t.status}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E5E7EB]">
                {recentOrders.map((o) => (
                  <tr key={String(o.id)} className="hover:bg-[#F8FAFC]">
                    <td className="px-4 py-3 font-mono font-semibold text-[#2563EB]">
                      <button type="button" onClick={() => onInspectOrder(String(o.id))} className="hover:underline">
                        {String(o.order_number)}
                      </button>
                    </td>
                    <td className="px-4 py-3">{lang === 'ar' ? String(o.customer_name_ar) : String(o.customer_name)}</td>
                    <td className="px-4 py-3 text-[#64748B]">{String(o.warehouse_id)}</td>
                    <td className="px-4 py-3">
                      <StatusIndicator status={String(o.status)} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>

        <div className="bg-[#FFFFFF] border border-[#E5E7EB] rounded-xl overflow-hidden">
          <div className="px-4 py-3 border-b border-[#E5E7EB]">
            <h2 className="text-sm font-semibold text-[#0F172A]">
              {lang === 'ar' ? 'توزيع الحالات التشغيلية' : 'Orders by Status'}
            </h2>
          </div>
          <div className="divide-y divide-[#E5E7EB]">
            {statusRows.length === 0 ? (
              <div className="p-4 text-xs text-[#64748B]">{t.noRecords}</div>
            ) : (
              statusRows.map((sr) => (
                <div key={String(sr.status)} className="px-4 py-2.5 flex items-center justify-between text-xs">
                  <StatusIndicator status={String(sr.status)} />
                  <span className="font-semibold text-[#172033] tabular-nums">{String(sr.orders_count)}</span>
                </div>
              ))
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
