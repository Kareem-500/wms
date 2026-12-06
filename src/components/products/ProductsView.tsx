import React, { useEffect, useState } from 'react';
import { Plus, RefreshCw, Search, X } from 'lucide-react';
import { apiRequest } from '../../services/api';
import { useTranslation } from '../../services/i18n';
import { AuthUser, Language } from '../../types';
import { FinancialCell } from '../ui/FinancialCell';

interface ProductsViewProps {
  user: AuthUser;
  lang: Language;
}

export const ProductsView: React.FC<ProductsViewProps> = ({ user, lang }) => {
  const t = useTranslation(lang);
  const [products, setProducts] = useState<Array<Record<string, unknown>>>([]);
  const [categories, setCategories] = useState<Array<Record<string, unknown>>>([]);
  const [search, setSearch] = useState('');
  const [loading, setLoading] = useState(true);
  const [modalOpen, setModalOpen] = useState(false);
  const [error, setError] = useState('');
  const [form, setForm] = useState({
    searchName: '',
    nameAr: '',
    categoryId: 'CAT-ELEC',
    unitOfMeasure: 'PCS',
    standardCost: 500,
    sellingPrice: 800,
    barcode: '',
    weightKg: 1.5,
    reorderPoint: 30,
  });

  const canViewFinance =
    !['Warehouse', 'Packing', 'Shipping'].includes(user.departmentCode) &&
    (user.permissions.includes('finance.read') || user.departmentCode === 'Sales' || user.departmentCode === 'Administration' || user.departmentCode === 'Management');

  const load = async () => {
    setLoading(true);
    try {
      const res = await apiRequest<{ products: Array<Record<string, unknown>>; categories: Array<Record<string, unknown>> }>(
        `/products${search.trim() ? `?search=${encodeURIComponent(search.trim())}` : ''}`
      );
      setProducts(res.products || []);
      setCategories(res.categories || []);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load();
  }, [search]);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    try {
      await apiRequest('/products', { method: 'POST', body: form });
      setModalOpen(false);
      load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to create product');
    }
  };

  return (
    <div className="space-y-4 w-full">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold tracking-tight text-[#0F172A]">{t.navProducts}</h1>
          <p className="text-xs text-[#64748B]">
            {lang === 'ar'
              ? 'دليل الأصناف والباركود والمواصفات اللوجستية (Item000001 وما بعده)'
              : 'Centralized Item Master with SKU codes (Item000001+), barcodes, and bin defaults'}
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button type="button" onClick={load} className="inline-flex items-center gap-1.5 h-9 px-3 text-xs font-medium border border-[#E5E7EB] rounded-lg bg-[#FFFFFF] hover:bg-[#F8FAFC]">
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            <span>{t.refresh}</span>
          </button>
          {user.permissions.includes('products.write') && (
            <button
              type="button"
              onClick={() => setModalOpen(true)}
              className="inline-flex items-center gap-1.5 h-9 px-4 text-xs font-semibold rounded-lg bg-[#0F172A] text-white hover:bg-[#1E293B]"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>{lang === 'ar' ? 'إضافة صنف' : 'New Product'}</span>
            </button>
          )}
        </div>
      </div>

      <div className="bg-[#FFFFFF] border border-[#E5E7EB] rounded-xl p-3">
        <div className="relative w-full sm:w-80">
          <Search className="w-3.5 h-3.5 text-[#94A3B8] absolute start-3 top-2.5" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder={lang === 'ar' ? 'بحث بالكود، الاسم، الباركود...' : 'Search Item code, name, or barcode...'}
            className="w-full h-9 ps-9 pe-3 text-xs bg-[#F4F6F9] border border-transparent rounded-lg focus:bg-[#FFFFFF] focus:border-[#CBD5E1] focus:outline-none"
          />
        </div>
      </div>

      <div className="bg-[#FFFFFF] border border-[#E5E7EB] rounded-xl overflow-hidden w-full">
        <div className="overflow-x-auto w-full">
          <table className="w-full text-xs">
            <thead className="bg-[#F1F5F9] text-[#475569] border-b border-[#E5E7EB]">
              <tr>
                <th className="px-4 py-3 text-start font-semibold text-[11px]">{t.itemCode}</th>
                <th className="px-4 py-3 text-start font-semibold text-[11px]">{t.itemName}</th>
                <th className="px-4 py-3 text-start font-semibold text-[11px]">{lang === 'ar' ? 'التصنيف' : 'Category'}</th>
                <th className="px-4 py-3 text-start font-semibold text-[11px]">{t.barcode}</th>
                <th className="px-4 py-3 text-start font-semibold text-[11px]">{lang === 'ar' ? 'الوحدة' : 'UOM'}</th>
                <th className="px-4 py-3 text-start font-semibold text-[11px]">{lang === 'ar' ? 'الوزن' : 'Weight'}</th>
                <th className="px-4 py-3 text-start font-semibold text-[11px]">{lang === 'ar' ? 'سعر البيع' : 'Selling Price'}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#E5E7EB]">
              {products.map((p) => (
                <tr key={String(p.id)} className="hover:bg-[#F7F8FA]">
                  <td className="px-4 py-2.5 font-mono font-semibold text-[#172033]">{String(p.code)}</td>
                  <td className="px-4 py-2.5">
                    <div className="font-medium text-[#172033]">{lang === 'ar' ? String(p.name_ar) : String(p.search_name)}</div>
                    <div className="text-[11px] text-[#64748B] font-mono">{String(p.default_location_code || '')}</div>
                  </td>
                  <td className="px-4 py-2.5 text-[#64748B]">{lang === 'ar' ? String(p.category_name_ar) : String(p.category_name)}</td>
                  <td className="px-4 py-2.5 font-mono text-[#172033]">{String(p.barcode || '—')}</td>
                  <td className="px-4 py-2.5">{String(p.unit_of_measure)}</td>
                  <td className="px-4 py-2.5 tabular-nums">{String(p.weight_kg)} kg</td>
                  <td className="px-4 py-2.5"><FinancialCell value={p.selling_price} canView={canViewFinance} /></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {modalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/35 p-4">
          <div className="w-full max-w-lg bg-[#FFFFFF] border border-[#E5E7EB] rounded-lg shadow-lg">
            <div className="px-5 py-3.5 border-b border-[#E5E7EB] flex items-center justify-between">
              <h3 className="text-sm font-semibold">{lang === 'ar' ? 'إضافة صنف جديد' : 'Create Item'}</h3>
              <button type="button" onClick={() => setModalOpen(false)}><X className="w-4 h-4 text-[#64748B]" /></button>
            </div>
            <form onSubmit={handleCreate} className="p-5 space-y-3 text-xs">
              {error && <div className="p-2 rounded bg-red-50 text-[#DC2626]">{error}</div>}
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block font-medium mb-1">Search Name (EN)</label>
                  <input required value={form.searchName} onChange={(e) => setForm({ ...form, searchName: e.target.value })} className="w-full px-3 py-1.5 border border-[#E5E7EB] rounded" />
                </div>
                <div>
                  <label className="block font-medium mb-1">Arabic Name</label>
                  <input required value={form.nameAr} onChange={(e) => setForm({ ...form, nameAr: e.target.value })} className="w-full px-3 py-1.5 border border-[#E5E7EB] rounded" />
                </div>
                <div>
                  <label className="block font-medium mb-1">Category</label>
                  <select value={form.categoryId} onChange={(e) => setForm({ ...form, categoryId: e.target.value })} className="w-full px-3 py-1.5 border border-[#E5E7EB] rounded">
                    {categories.map((c) => (
                      <option key={String(c.id)} value={String(c.id)}>{String(c.name)}</option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block font-medium mb-1">Primary Barcode</label>
                  <input required value={form.barcode} onChange={(e) => setForm({ ...form, barcode: e.target.value })} placeholder="6221000000094" className="w-full px-3 py-1.5 border border-[#E5E7EB] rounded font-mono" />
                </div>
                <div>
                  <label className="block font-medium mb-1">Standard Cost</label>
                  <input type="number" value={form.standardCost} onChange={(e) => setForm({ ...form, standardCost: Number(e.target.value) })} className="w-full px-3 py-1.5 border border-[#E5E7EB] rounded tabular-nums" />
                </div>
                <div>
                  <label className="block font-medium mb-1">Selling Price</label>
                  <input type="number" value={form.sellingPrice} onChange={(e) => setForm({ ...form, sellingPrice: Number(e.target.value) })} className="w-full px-3 py-1.5 border border-[#E5E7EB] rounded tabular-nums" />
                </div>
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button type="button" onClick={() => setModalOpen(false)} className="px-3 py-1.5 border border-[#E5E7EB] rounded">{t.cancel}</button>
                <button type="submit" className="px-4 py-1.5 bg-[#2563EB] text-white rounded font-medium">{t.save}</button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
