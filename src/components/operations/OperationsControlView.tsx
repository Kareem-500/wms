import React, { useEffect, useState } from 'react';
import { ArrowRightLeft, CheckCircle2, Layers, PauseCircle, RefreshCw, XCircle } from 'lucide-react';
import { apiRequest } from '../../services/api';
import { useTranslation } from '../../services/i18n';
import { AuthUser, Language, NavModule } from '../../types';
import { StatusIndicator } from '../ui/StatusIndicator';

interface OperationsControlViewProps {
  user: AuthUser;
  lang: Language;
  activeWarehouseId: string;
  onNavigate?: (mod: NavModule) => void;
}

export const OperationsControlView: React.FC<OperationsControlViewProps> = ({
  user,
  lang,
  activeWarehouseId,
  onNavigate,
}) => {
  const t = useTranslation(lang);
  const [orders, setOrders] = useState<Array<Record<string, unknown>>>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [msg, setMsg] = useState('');
  const [shortageInfo, setShortageInfo] = useState<{
    orderNumber: string;
    shortages: Array<{
      itemCode: string;
      requestedWarehouseId: string;
      shortageQty: number;
      otherWarehouses: Array<{ warehouseId: string; warehouseName: string; availableQty: number }>;
    }>;
  } | null>(null);
  const [holdChecked, setHoldChecked] = useState<Record<string, boolean>>({});
  const [docsChecked, setDocsChecked] = useState<Record<string, boolean>>({});
  const [reasons, setReasons] = useState<Record<string, string>>({});

  const load = async () => {
    setLoading(true);
    try {
      const wh = activeWarehouseId ? `&warehouseId=${activeWarehouseId}` : '';
      const res = await apiRequest<{ orders: Array<Record<string, unknown>> }>(`/orders?page=1&pageSize=50${wh}`);
      setOrders(res.orders || []);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load();
  }, [activeWarehouseId]);

  const handleReview = async (order: Record<string, unknown>, decision: 'Approve' | 'Hold' | 'Reject') => {
    setError('');
    setMsg('');
    setShortageInfo(null);
    const oid = String(order.id);
    try {
      await apiRequest('/operations/review', {
        method: 'POST',
        body: {
          orderId: oid,
          decision,
          customerHoldChecked: !!holdChecked[oid],
          documentsChecked: !!docsChecked[oid],
          rejectionReason: reasons[oid] || '',
          notes: reasons[oid] || '',
          expectedVersion: order.version,
        },
      });
      setMsg(`${String(order.order_number)}: ${decision} recorded.`);
      load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Review failed');
    }
  };

  const handleAllocate = async (order: Record<string, unknown>) => {
    setError('');
    setMsg('');
    setShortageInfo(null);
    try {
      await apiRequest('/operations/allocate', {
        method: 'POST',
        body: { orderId: order.id, expectedVersion: order.version },
      });
      setMsg(`${String(order.order_number)} allocated across warehouse bin locations.`);
      load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Allocation failed');
      // Fetch cross-warehouse availability without auto-transferring
      try {
        const shRes = await apiRequest<{
          shortages: Array<{
            itemCode: string;
            requestedWarehouseId: string;
            shortageQty: number;
            otherWarehouses: Array<{ warehouseId: string; warehouseName: string; availableQty: number }>;
          }>;
        }>(`/operations/shortages/${order.id}`);
        if (shRes.shortages?.length > 0) {
          setShortageInfo({ orderNumber: String(order.order_number), shortages: shRes.shortages });
        }
      } catch {
        // ignore secondary lookup error
      }
    }
  };

  const reviewQueue = orders.filter((o) => ['Pending Review', 'On Hold'].includes(String(o.status)));
  const allocationQueue = orders.filter((o) => o.status === 'Approved');

  return (
    <div className="space-y-5 w-full">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-xl font-bold tracking-tight text-[#0F172A]">{t.navOperations}</h1>
          <p className="text-xs text-[#64748B]">
            {lang === 'ar'
              ? 'مراجعة قيود العملاء والمستندات، الاعتماد أو التعليق، ثم تخصيص المخزون متعدد المستودعات (أنشاص 1–4)'
              : 'Verify customer credit/compliance holds, validate documents, approve orders, and execute bin-level allocations'}
          </p>
        </div>
        <button type="button" onClick={load} className="inline-flex items-center gap-1.5 h-9 px-3 text-xs font-medium border border-[#E5E7EB] rounded-lg bg-[#FFFFFF] hover:bg-[#F8FAFC]">
          <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
          <span>{t.refresh}</span>
        </button>
      </div>

      {error && <div className="p-3 rounded-lg border border-red-200 bg-red-50 text-xs text-[#DC2626] font-medium">{error}</div>}
      {msg && <div className="p-3 rounded-lg border border-green-200 bg-green-50 text-xs text-[#16A34A] font-medium">{msg}</div>}

      {shortageInfo && (
        <div className="bg-[#FFFFFF] border border-amber-300 rounded-xl p-4 space-y-2 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="font-semibold text-[#D97706]">
              {lang === 'ar'
                ? `عجز مخزني للطلب ${shortageInfo.orderNumber} — التوافر في مستودعات أنشاص الأخرى (يلزم تحويل مخزني رسمي):`
                : `Stock Shortage on ${shortageInfo.orderNumber} — Cross-Warehouse Availability (Formal Transfer Required):`}
            </div>
            {onNavigate && (
              <button
                type="button"
                onClick={() => onNavigate('transfers')}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-[#0F172A] text-white font-medium"
              >
                <ArrowRightLeft className="w-3.5 h-3.5" />
                <span>{lang === 'ar' ? 'إنشاء تحويل مخزني' : 'Create Stock Transfer'}</span>
              </button>
            )}
          </div>
          <div className="divide-y divide-[#E5E7EB] border border-[#E5E7EB] rounded-lg">
            {shortageInfo.shortages.map((s) => (
              <div key={`${s.itemCode}-${s.requestedWarehouseId}`} className="px-3 py-2 flex flex-wrap items-center justify-between gap-2">
                <div>
                  <span className="font-mono font-bold text-[#0F172A]">{s.itemCode}</span>
                  <span className="text-[#DC2626] ms-2">Short {s.shortageQty} units in {s.requestedWarehouseId}</span>
                </div>
                <div className="text-[#16A34A] font-medium">
                  {s.otherWarehouses.length > 0
                    ? s.otherWarehouses.map((ow) => `${ow.warehouseName} (${ow.warehouseId}): ${ow.availableQty} avail`).join(' · ')
                    : 'No surplus stock in other Anshas warehouses'}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Review Queue */}
      <section className="bg-[#FFFFFF] border border-[#E5E7EB] rounded-xl overflow-hidden w-full">
        <div className="px-4 py-3 border-b border-[#E5E7EB] bg-[#F8FAFC]">
          <h2 className="text-sm font-semibold text-[#0F172A]">
            {lang === 'ar' ? '1. قائمة المراجعة والاعتماد' : '1. Operations Review Queue'} ({reviewQueue.length})
          </h2>
        </div>
        <div className="divide-y divide-[#E5E7EB]">
          {reviewQueue.length === 0 ? (
            <div className="p-6 text-center text-xs text-[#64748B]">{t.noRecords}</div>
          ) : (
            reviewQueue.map((o) => {
              const oid = String(o.id);
              const onHold = Number(o.customer_on_hold) === 1;
              return (
                <div key={oid} className="p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
                  <div className="space-y-1">
                    <div className="flex items-center gap-3">
                      <span className="font-mono font-bold text-sm text-[#172033]">{String(o.order_number)}</span>
                      <StatusIndicator status={String(o.status)} />
                      {onHold && (
                        <span className="text-xs font-semibold text-[#DC2626]">
                          Customer Hold: {String(o.customer_hold_reason || 'Active')}
                        </span>
                      )}
                    </div>
                    <div className="text-xs text-[#64748B]">
                      {lang === 'ar' ? String(o.customer_name_ar) : String(o.customer_name)} · {String(o.delivery_method)} · {String(o.warehouse_id)}
                    </div>
                    <div className="flex flex-wrap items-center gap-4 pt-1 text-xs text-[#172033]">
                      <label className="inline-flex items-center gap-1.5">
                        <input
                          type="checkbox"
                          checked={!!holdChecked[oid]}
                          onChange={(e) => setHoldChecked({ ...holdChecked, [oid]: e.target.checked })}
                        />
                        <span>{lang === 'ar' ? 'تم التحقق من عدم وجود إيقاف عميل' : 'Customer Hold Verified'}</span>
                      </label>
                      <label className="inline-flex items-center gap-1.5">
                        <input
                          type="checkbox"
                          checked={!!docsChecked[oid]}
                          onChange={(e) => setDocsChecked({ ...docsChecked, [oid]: e.target.checked })}
                        />
                        <span>{lang === 'ar' ? 'تم التحقق من صحة المستندات' : 'Order Documents Verified'}</span>
                      </label>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <input
                      type="text"
                      value={reasons[oid] || ''}
                      onChange={(e) => setReasons({ ...reasons, [oid]: e.target.value })}
                      placeholder={lang === 'ar' ? 'ملاحظات أو سبب التعليق/الرفض...' : 'Notes or Hold/Reject reason...'}
                      className="px-2.5 py-1.5 text-xs border border-[#E5E7EB] rounded w-56"
                    />
                    {user.permissions.includes('operations.review') && (
                      <>
                        <button
                          type="button"
                          onClick={() => handleReview(o, 'Approve')}
                          className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-medium rounded bg-[#16A34A] text-white hover:bg-green-700"
                        >
                          <CheckCircle2 className="w-3.5 h-3.5" />
                          <span>{lang === 'ar' ? 'اعتماد' : 'Approve'}</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => handleReview(o, 'Hold')}
                          className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-medium rounded border border-[#E5E7EB] text-[#D97706] hover:bg-amber-50"
                        >
                          <PauseCircle className="w-3.5 h-3.5" />
                          <span>{lang === 'ar' ? 'تعليق' : 'Hold'}</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => handleReview(o, 'Reject')}
                          className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-medium rounded border border-[#E5E7EB] text-[#DC2626] hover:bg-red-50"
                        >
                          <XCircle className="w-3.5 h-3.5" />
                          <span>{lang === 'ar' ? 'رفض' : 'Reject'}</span>
                        </button>
                      </>
                    )}
                  </div>
                </div>
              );
            })
          )}
        </div>
      </section>

      {/* Allocation Queue */}
      <section className="bg-[#FFFFFF] border border-[#E5E7EB] rounded-xl overflow-hidden shadow-xs">
        <div className="px-4 py-3 border-b border-[#E5E7EB]">
          <h2 className="text-sm font-semibold text-[#0F172A]">
            {lang === 'ar' ? '2. قائمة التخصيص وحجز المواقع بالمستودعات' : '2. Approved Orders Ready for Bin Allocation'} ({allocationQueue.length})
          </h2>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-xs">
            <thead className="bg-[#F1F5F9] text-[#64748B] border-b border-[#E5E7EB]">
              <tr>
                <th className="px-4 py-2.5 text-start font-semibold">{t.orderNo}</th>
                <th className="px-4 py-2.5 text-start font-semibold">{t.customer}</th>
                <th className="px-4 py-2.5 text-start font-semibold">{lang === 'ar' ? 'عدد البنود' : 'Lines'}</th>
                <th className="px-4 py-2.5 text-start font-semibold">{t.warehouse}</th>
                <th className="px-4 py-2.5 text-start font-semibold">{t.actions}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#E5E7EB]">
              {allocationQueue.length === 0 ? (
                <tr>
                  <td colSpan={5} className="px-4 py-6 text-center text-[#64748B]">{t.noRecords}</td>
                </tr>
              ) : (
                allocationQueue.map((o) => (
                  <tr key={String(o.id)} className="hover:bg-[#F8FAFC]">
                    <td className="px-4 py-2.5 font-mono font-semibold text-[#0F172A]">{String(o.order_number)}</td>
                    <td className="px-4 py-2.5">{lang === 'ar' ? String(o.customer_name_ar) : String(o.customer_name)}</td>
                    <td className="px-4 py-2.5 tabular-nums">{Array.isArray(o.lines) ? o.lines.length : 0}</td>
                    <td className="px-4 py-2.5">{String(o.warehouse_id)}</td>
                    <td className="px-4 py-2.5">
                      {user.permissions.includes('allocation.execute') && (
                        <button
                          type="button"
                          onClick={() => handleAllocate(o)}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg bg-[#0F172A] text-white hover:bg-[#1E293B]"
                        >
                          <Layers className="w-3.5 h-3.5" />
                          <span>{lang === 'ar' ? 'تخصيص المخزون الآن' : 'Allocate Bin Stock'}</span>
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
    </div>
  );
};
