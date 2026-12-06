import React, { useEffect, useState } from 'react';
import { PackagePlus, Plus, RefreshCw, X } from 'lucide-react';
import { apiRequest } from '../../services/api';
import { useTranslation } from '../../services/i18n';
import { AuthUser, Language } from '../../types';
import { FinancialCell } from '../ui/FinancialCell';
import { StatusIndicator } from '../ui/StatusIndicator';

interface PurchasingViewProps {
  user: AuthUser;
  lang: Language;
}

export const PurchasingView: React.FC<PurchasingViewProps> = ({ user, lang }) => {
  const t = useTranslation(lang);
  const [pos, setPos] = useState<Array<Record<string, unknown>>>([]);
  const [suppliers, setSuppliers] = useState<Array<Record<string, unknown>>>([]);
  const [products, setProducts] = useState<Array<Record<string, unknown>>>([]);
  const [warehouses, setWarehouses] = useState<Array<Record<string, unknown>>>([]);
  const [loading, setLoading] = useState(true);
  const [modalOpen, setModalOpen] = useState(false);
  const [form, setForm] = useState({ supplierId: 'SUP-001', warehouseId: 'WH-ANS1', productId: 'ITEM-001', quantity: 25 });

  const canViewFinance =
    !['Warehouse', 'Packing', 'Shipping'].includes(user.departmentCode) &&
    (user.permissions.includes('finance.read') || user.departmentCode === 'Sales' || user.departmentCode === 'Administration' || user.departmentCode === 'Management');

  const load = async () => {
    setLoading(true);
    try {
      const [poRes, pRes, wRes] = await Promise.all([
        apiRequest<{ purchaseOrders: Array<Record<string, unknown>>; suppliers: Array<Record<string, unknown>> }>('/purchasing'),
        apiRequest<{ products: Array<Record<string, unknown>> }>('/products'),
        apiRequest<{ warehouses: Array<Record<string, unknown>> }>('/warehouses'),
      ]);
      setPos(poRes.purchaseOrders || []);
      setSuppliers(poRes.suppliers || []);
      setProducts(pRes.products || []);
      setWarehouses(wRes.warehouses || []);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load();
  }, []);

  const handleCreatePO = async (e: React.FormEvent) => {
    e.preventDefault();
    await apiRequest('/purchasing', {
      method: 'POST',
      body: { supplierId: form.supplierId, warehouseId: form.warehouseId, lines: [{ productId: form.productId, quantity: form.quantity }] },
    });
    setModalOpen(false);
    load();
  };

  const handleReceive = async (poId: string) => {
    await apiRequest(`/purchasing/${poId}/receive`, { method: 'POST' });
    load();
  };

  return (
    <div className="w-full space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-[#0F172A] tracking-tight">{t.navPurchasing}</h1>
          <p className="text-xs text-[#64748B] mt-0.5">
            {lang === 'ar'
              ? 'أوامر الشراء واستلام البضائع بالمستودعات مع التسكين التلقائي وتحديث دفتر المخزون'
              : 'Purchase Orders & Warehouse Goods Receiving (GRN) with automatic Inventory Ledger putaway'}
          </p>
        </div>
        <div className="flex items-center gap-2">
          {user.permissions.includes('purchasing.execute') && (
            <button
              type="button"
              onClick={() => setModalOpen(true)}
              className="inline-flex items-center gap-1.5 px-3.5 h-9 text-xs font-medium rounded-lg bg-[#0F172A] text-white hover:bg-[#1E293B] shadow-xs"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>{lang === 'ar' ? 'أمر شراء جديد' : 'Create Purchase Order'}</span>
            </button>
          )}
          <button type="button" onClick={load} className="inline-flex items-center gap-1.5 px-3 h-9 text-xs font-medium border border-[#E5E7EB] rounded-lg bg-[#FFFFFF] hover:bg-[#F8FAFC]">
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            <span>{t.refresh}</span>
          </button>
        </div>
      </div>

      <div className="bg-[#FFFFFF] border border-[#E5E7EB] rounded-xl overflow-hidden shadow-xs">
        <div className="overflow-x-auto w-full">
          <table className="w-full text-xs">
            <thead className="bg-[#F1F5F9] text-[#64748B] border-b border-[#E5E7EB]">
              <tr>
                <th className="px-4 py-2.5 text-start font-semibold">PO #</th>
                <th className="px-4 py-2.5 text-start font-semibold">{lang === 'ar' ? 'المورد' : 'Supplier'}</th>
                <th className="px-4 py-2.5 text-start font-semibold">{t.warehouse}</th>
                <th className="px-4 py-2.5 text-start font-semibold">{t.date}</th>
                <th className="px-4 py-2.5 text-start font-semibold">{t.amount}</th>
                <th className="px-4 py-2.5 text-start font-semibold">{t.status}</th>
                <th className="px-4 py-2.5 text-start font-semibold">{t.actions}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#E5E7EB]">
              {pos.map((po) => (
                <tr key={String(po.id)} className="hover:bg-[#F8FAFC]">
                  <td className="px-4 py-2.5 font-mono font-semibold text-[#0F172A]">{String(po.po_number)}</td>
                  <td className="px-4 py-2.5">{lang === 'ar' ? String(po.supplier_name_ar) : String(po.supplier_name)}</td>
                  <td className="px-4 py-2.5">{String(po.warehouse_id)}</td>
                  <td className="px-4 py-2.5 tabular-nums text-[#64748B]">{String(po.order_date)}</td>
                  <td className="px-4 py-2.5"><FinancialCell value={po.total_amount} canView={canViewFinance} /></td>
                  <td className="px-4 py-2.5"><StatusIndicator status={String(po.status)} /></td>
                  <td className="px-4 py-2.5">
                    {po.status !== 'Received' && user.permissions.includes('purchasing.execute') && (
                      <button
                        type="button"
                        onClick={() => handleReceive(String(po.id))}
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-[#16A34A] text-white font-medium hover:bg-green-700"
                      >
                        <PackagePlus className="w-3 h-3" />
                        <span>{lang === 'ar' ? 'استلام بالمستودع (GRN)' : 'Receive Goods'}</span>
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {modalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/35 p-4">
          <div className="w-full max-w-md bg-[#FFFFFF] border border-[#E5E7EB] rounded-lg shadow-lg">
            <div className="px-5 py-3.5 border-b border-[#E5E7EB] flex items-center justify-between">
              <h3 className="text-sm font-semibold">{lang === 'ar' ? 'إنشاء أمر شراء' : 'Create Purchase Order'}</h3>
              <button type="button" onClick={() => setModalOpen(false)}><X className="w-4 h-4 text-[#64748B]" /></button>
            </div>
            <form onSubmit={handleCreatePO} className="p-5 space-y-3 text-xs">
              <div>
                <label className="block font-medium mb-1">Supplier</label>
                <select value={form.supplierId} onChange={(e) => setForm({ ...form, supplierId: e.target.value })} className="w-full px-2.5 py-1.5 border border-[#E5E7EB] rounded">
                  {suppliers.map((s) => <option key={String(s.id)} value={String(s.id)}>{String(s.name)}</option>)}
                </select>
              </div>
              <div>
                <label className="block font-medium mb-1">Receiving Warehouse</label>
                <select value={form.warehouseId} onChange={(e) => setForm({ ...form, warehouseId: e.target.value })} className="w-full px-2.5 py-1.5 border border-[#E5E7EB] rounded">
                  {warehouses.map((w) => <option key={String(w.id)} value={String(w.id)}>{String(w.code)}</option>)}
                </select>
              </div>
              <div>
                <label className="block font-medium mb-1">Product</label>
                <select value={form.productId} onChange={(e) => setForm({ ...form, productId: e.target.value })} className="w-full px-2.5 py-1.5 border border-[#E5E7EB] rounded">
                  {products.map((p) => <option key={String(p.id)} value={String(p.id)}>{String(p.code)} — {String(p.search_name)}</option>)}
                </select>
              </div>
              <div>
                <label className="block font-medium mb-1">Order Qty</label>
                <input type="number" min={1} value={form.quantity} onChange={(e) => setForm({ ...form, quantity: Number(e.target.value) })} className="w-full px-2.5 py-1.5 border border-[#E5E7EB] rounded tabular-nums" />
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button type="button" onClick={() => setModalOpen(false)} className="px-3 py-1.5 border border-[#E5E7EB] rounded">{t.cancel}</button>
                <button type="submit" className="px-4 py-1.5 bg-[#2563EB] text-white rounded font-medium">{t.create}</button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
