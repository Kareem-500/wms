import React, { useEffect, useState } from 'react';
import { CheckCircle2, Plus, Printer, RefreshCw, X } from 'lucide-react';
import { apiRequest } from '../../services/api';
import { useTranslation } from '../../services/i18n';
import { AuthUser, Language } from '../../types';
import { StatusIndicator } from '../ui/StatusIndicator';

interface ReturnsViewProps {
  user: AuthUser;
  lang: Language;
  onPrintRma: (rmaNumber: string) => void;
}

export const ReturnsView: React.FC<ReturnsViewProps> = ({ user, lang, onPrintRma }) => {
  const t = useTranslation(lang);
  const [returns, setReturns] = useState<Array<Record<string, unknown>>>([]);
  const [orders, setOrders] = useState<Array<Record<string, unknown>>>([]);
  const [products, setProducts] = useState<Array<Record<string, unknown>>>([]);
  const [loading, setLoading] = useState(true);
  const [createOpen, setCreateOpen] = useState(false);
  const [inspectTarget, setInspectTarget] = useState<Record<string, unknown> | null>(null);
  const [form, setForm] = useState({ salesOrderId: '', reasonCategory: 'Damaged in Transit', productId: 'ITEM-001', quantity: 1, notes: '' });
  const [inspectForm, setInspectForm] = useState({ condition: 'Intact Sealed Packaging', disposition: 'Restock', notes: '' });

  const load = async () => {
    setLoading(true);
    try {
      const [rRes, oRes, pRes] = await Promise.all([
        apiRequest<{ returns: Array<Record<string, unknown>> }>('/returns'),
        apiRequest<{ orders: Array<Record<string, unknown>> }>('/orders?page=1&pageSize=30'),
        apiRequest<{ products: Array<Record<string, unknown>> }>('/products'),
      ]);
      setReturns(rRes.returns || []);
      setOrders(oRes.orders || []);
      setProducts(pRes.products || []);
      if (!form.salesOrderId && oRes.orders?.length) {
        setForm((f) => ({ ...f, salesOrderId: String(oRes.orders[0].id) }));
      }
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load();
  }, []);

  const handleCreateRma = async (e: React.FormEvent) => {
    e.preventDefault();
    await apiRequest('/returns', {
      method: 'POST',
      body: {
        salesOrderId: form.salesOrderId,
        reasonCategory: form.reasonCategory,
        notes: form.notes,
        lines: [{ productId: form.productId, quantity: form.quantity }],
      },
    });
    setCreateOpen(false);
    load();
  };

  const handleInspect = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!inspectTarget) return;
    await apiRequest(`/returns/${inspectTarget.id}/inspect`, {
      method: 'POST',
      body: inspectForm,
    });
    setInspectTarget(null);
    load();
  };

  return (
    <div className="space-y-4 w-full">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-xl font-bold tracking-tight text-[#0F172A]">{t.navReturns}</h1>
          <p className="text-xs text-[#64748B]">
            {lang === 'ar'
              ? 'إدارة المرتجعات والحجر المخزني (LOC-C05) والفحص قبل إعادة التخزين أو الإعدام'
              : 'RMA Quarantine Hold (LOC-C05) isolating returned goods until QA Inspection determines Restock, Scrap, or Supplier Return'}
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button type="button" onClick={load} className="inline-flex items-center gap-1.5 h-9 px-3 text-xs font-medium border border-[#E5E7EB] rounded-lg bg-[#FFFFFF] hover:bg-[#F8FAFC]">
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            <span>{t.refresh}</span>
          </button>
          {user.permissions.includes('returns.execute') && (
            <button
              type="button"
              onClick={() => setCreateOpen(true)}
              className="inline-flex items-center gap-1.5 h-9 px-4 text-xs font-semibold rounded-lg bg-[#0F172A] text-white hover:bg-[#1E293B]"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>{lang === 'ar' ? 'تسجيل مرتجع جديد' : 'Create RMA'}</span>
            </button>
          )}
        </div>
      </div>

      <div className="bg-[#FFFFFF] border border-[#E5E7EB] rounded-xl overflow-hidden w-full">
        <div className="overflow-x-auto w-full">
          <table className="w-full text-xs">
            <thead className="bg-[#F1F5F9] text-[#475569] border-b border-[#E5E7EB]">
              <tr>
                <th className="px-4 py-3 text-start font-semibold text-[11px]">RMA #</th>
                <th className="px-4 py-3 text-start font-semibold text-[11px]">{t.orderNo}</th>
                <th className="px-4 py-3 text-start font-semibold text-[11px]">{t.customer}</th>
                <th className="px-4 py-3 text-start font-semibold text-[11px]">Reason</th>
                <th className="px-4 py-3 text-start font-semibold text-[11px]">Disposition</th>
                <th className="px-4 py-3 text-start font-semibold text-[11px]">{t.status}</th>
                <th className="px-4 py-3 text-start font-semibold text-[11px]">{t.actions}</th>
              </tr>
            </thead>
          <tbody className="divide-y divide-[#E5E7EB]">
            {returns.map((r) => (
              <tr key={String(r.id)} className="hover:bg-[#F7F8FA]">
                <td className="px-4 py-2.5 font-mono font-semibold">{String(r.rma_number)}</td>
                <td className="px-4 py-2.5 font-mono text-[#2563EB]">{String(r.sales_order_number)}</td>
                <td className="px-4 py-2.5">{lang === 'ar' ? String(r.customer_name_ar) : String(r.customer_name)}</td>
                <td className="px-4 py-2.5 text-[#64748B]">{String(r.reason_category)}</td>
                <td className="px-4 py-2.5 font-medium">{String(r.disposition || 'Quarantine Hold')}</td>
                <td className="px-4 py-2.5"><StatusIndicator status={String(r.status)} /></td>
                <td className="px-4 py-2.5">
                  <div className="flex items-center gap-1.5">
                    {user.permissions.includes('print.execute') && (
                      <button
                        type="button"
                        onClick={() => onPrintRma(String(r.rma_number))}
                        className="inline-flex items-center gap-1 px-2 py-1 border border-[#E5E7EB] rounded hover:bg-[#FFFFFF]"
                      >
                        <Printer className="w-3 h-3" />
                        <span>RMA</span>
                      </button>
                    )}
                    {r.status !== 'Closed' && user.permissions.includes('returns.execute') && (
                      <button
                        type="button"
                        onClick={() => setInspectTarget(r)}
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-[#16A34A] text-white font-medium"
                      >
                        <CheckCircle2 className="w-3 h-3" />
                        <span>{lang === 'ar' ? 'فحص وتحديد المصير' : 'QA Inspect'}</span>
                      </button>
                    )}
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        </div>
      </div>

      {createOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/35 p-4">
          <div className="w-full max-w-md bg-[#FFFFFF] border border-[#E5E7EB] rounded-lg shadow-lg">
            <div className="px-5 py-3.5 border-b border-[#E5E7EB] flex items-center justify-between">
              <h3 className="text-sm font-semibold">{lang === 'ar' ? 'إنشاء طلب مرتجع (حجر مخزني)' : 'Create RMA into Quarantine'}</h3>
              <button type="button" onClick={() => setCreateOpen(false)}><X className="w-4 h-4 text-[#64748B]" /></button>
            </div>
            <form onSubmit={handleCreateRma} className="p-5 space-y-3 text-xs">
              <div>
                <label className="block font-medium mb-1">Sales Order</label>
                <select value={form.salesOrderId} onChange={(e) => setForm({ ...form, salesOrderId: e.target.value })} className="w-full px-2.5 py-1.5 border border-[#E5E7EB] rounded">
                  {orders.map((o) => <option key={String(o.id)} value={String(o.id)}>{String(o.order_number)}</option>)}
                </select>
              </div>
              <div>
                <label className="block font-medium mb-1">Product</label>
                <select value={form.productId} onChange={(e) => setForm({ ...form, productId: e.target.value })} className="w-full px-2.5 py-1.5 border border-[#E5E7EB] rounded">
                  {products.map((p) => <option key={String(p.id)} value={String(p.id)}>{String(p.code)} — {String(p.search_name)}</option>)}
                </select>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block font-medium mb-1">Return Qty</label>
                  <input type="number" min={1} value={form.quantity} onChange={(e) => setForm({ ...form, quantity: Number(e.target.value) })} className="w-full px-2.5 py-1.5 border border-[#E5E7EB] rounded tabular-nums" />
                </div>
                <div>
                  <label className="block font-medium mb-1">Reason Category</label>
                  <select value={form.reasonCategory} onChange={(e) => setForm({ ...form, reasonCategory: e.target.value })} className="w-full px-2.5 py-1.5 border border-[#E5E7EB] rounded">
                    <option value="Damaged in Transit">Damaged in Transit</option>
                    <option value="Wrong Spec Ordered">Wrong Spec Ordered</option>
                    <option value="Quality Defect">Quality Defect</option>
                  </select>
                </div>
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button type="button" onClick={() => setCreateOpen(false)} className="px-3 py-1.5 border border-[#E5E7EB] rounded">{t.cancel}</button>
                <button type="submit" className="px-4 py-1.5 bg-[#2563EB] text-white rounded font-medium">{t.submit}</button>
              </div>
            </form>
          </div>
        </div>
      )}

      {inspectTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/35 p-4">
          <div className="w-full max-w-md bg-[#FFFFFF] border border-[#E5E7EB] rounded-lg shadow-lg">
            <div className="px-5 py-3.5 border-b border-[#E5E7EB] flex items-center justify-between">
              <h3 className="text-sm font-semibold">QA Inspection — {String(inspectTarget.rma_number)}</h3>
              <button type="button" onClick={() => setInspectTarget(null)}><X className="w-4 h-4 text-[#64748B]" /></button>
            </div>
            <form onSubmit={handleInspect} className="p-5 space-y-3 text-xs">
              <div>
                <label className="block font-medium mb-1">Physical Condition</label>
                <input required value={inspectForm.condition} onChange={(e) => setInspectForm({ ...inspectForm, condition: e.target.value })} className="w-full px-2.5 py-1.5 border border-[#E5E7EB] rounded" />
              </div>
              <div>
                <label className="block font-medium mb-1">Disposition Decision</label>
                <select value={inspectForm.disposition} onChange={(e) => setInspectForm({ ...inspectForm, disposition: e.target.value })} className="w-full px-2.5 py-1.5 border border-[#E5E7EB] rounded">
                  <option value="Restock">Restock (Move to Active Stock)</option>
                  <option value="Scrap">Scrap (Mark Damaged)</option>
                  <option value="Supplier Return">Supplier Return (Deduct Stock)</option>
                </select>
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button type="button" onClick={() => setInspectTarget(null)} className="px-3 py-1.5 border border-[#E5E7EB] rounded">{t.cancel}</button>
                <button type="submit" className="px-4 py-1.5 bg-[#16A34A] text-white rounded font-medium">{lang === 'ar' ? 'اعتماد الفحص' : 'Complete Inspection'}</button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
