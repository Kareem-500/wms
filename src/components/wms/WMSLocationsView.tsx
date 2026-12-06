import React, { useEffect, useState } from 'react';
import { Lock, Plus, RefreshCw, Unlock, X } from 'lucide-react';
import { apiRequest } from '../../services/api';
import { useTranslation } from '../../services/i18n';
import { AuthUser, Language } from '../../types';
import { StatusIndicator } from '../ui/StatusIndicator';

interface WMSLocationsViewProps {
  user: AuthUser;
  lang: Language;
  activeWarehouseId: string;
}

export const WMSLocationsView: React.FC<WMSLocationsViewProps> = ({ user, lang, activeWarehouseId }) => {
  const t = useTranslation(lang);
  const [warehouses, setWarehouses] = useState<Array<Record<string, unknown>>>([]);
  const [locations, setLocations] = useState<Array<Record<string, unknown>>>([]);
  const [loading, setLoading] = useState(true);
  const [modalOpen, setModalOpen] = useState(false);
  const [form, setForm] = useState({ warehouseId: 'WH-ANS1', zone: 'Fast-Pick', aisle: 'A03', rack: 'R01', shelf: 'S1', bin: 'B01', maxWeightKg: 1000 });

  const load = async () => {
    setLoading(true);
    try {
      const res = await apiRequest<{ warehouses: Array<Record<string, unknown>>; locations: Array<Record<string, unknown>> }>('/warehouses');
      setWarehouses(res.warehouses || []);
      setLocations(res.locations || []);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load();
  }, []);

  const visibleLocations = activeWarehouseId ? locations.filter((l) => l.warehouse_id === activeWarehouseId) : locations;

  const handleCreateLoc = async (e: React.FormEvent) => {
    e.preventDefault();
    await apiRequest('/locations', { method: 'POST', body: form });
    setModalOpen(false);
    load();
  };

  const toggleBlock = async (loc: Record<string, unknown>) => {
    const nextBlocked = Number(loc.is_blocked) !== 1;
    await apiRequest(`/locations/${loc.id}/block`, {
      method: 'PATCH',
      body: { isBlocked: nextBlocked, blockReason: nextBlocked ? 'Warehouse Supervisor Lock' : null },
    });
    load();
  };

  return (
    <div className="space-y-5 w-full">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-xl font-bold tracking-tight text-[#0F172A]">{t.navWMS}</h1>
          <p className="text-xs text-[#64748B]">
            {lang === 'ar'
              ? 'الهيكل المكاني للمستودعات: المنطقة - الممر - الرف - المستوى - الخانة'
              : 'Multi-warehouse spatial hierarchy: Warehouse → Zone → Aisle → Rack → Shelf → Bin'}
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button type="button" onClick={load} className="inline-flex items-center gap-1.5 h-9 px-3 text-xs font-medium border border-[#E5E7EB] rounded-lg bg-[#FFFFFF] hover:bg-[#F8FAFC]">
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            <span>{t.refresh}</span>
          </button>
          {user.permissions.includes('warehouse.write') && (
            <button
              type="button"
              onClick={() => setModalOpen(true)}
              className="inline-flex items-center gap-1.5 h-9 px-4 text-xs font-semibold rounded-lg bg-[#0F172A] text-white hover:bg-[#1E293B]"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>{lang === 'ar' ? 'إضافة موقع تخزيني' : 'Add Bin Location'}</span>
            </button>
          )}
        </div>
      </div>

      {/* Warehouses Grid */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        {warehouses.map((w) => (
          <div key={String(w.id)} className="bg-[#FFFFFF] border border-[#E5E7EB] rounded-xl p-4 space-y-2">
            <div className="flex items-center justify-between">
              <span className="font-mono text-xs font-bold text-[#2563EB]">{String(w.code)}</span>
              <StatusIndicator status="Active" />
            </div>
            <div className="text-sm font-semibold text-[#0F172A]">{lang === 'ar' ? String(w.name_ar) : String(w.name)}</div>
            <div className="text-xs text-[#64748B]">{String(w.address)}</div>
            <div className="pt-2 border-t border-[#E5E7EB] flex items-center justify-between text-xs text-[#64748B]">
              <span>{lang === 'ar' ? 'المدير:' : 'Manager:'} {String(w.manager_name)}</span>
              <span className="tabular-nums font-semibold text-[#0F172A]">{String(w.current_utilization_pct)}% Utilized</span>
            </div>
          </div>
        ))}
      </div>

      {/* Locations Table */}
      <div className="bg-[#FFFFFF] border border-[#E5E7EB] rounded-xl overflow-hidden w-full">
        <div className="px-4 py-3 border-b border-[#E5E7EB]">
          <h2 className="text-sm font-semibold text-[#0F172A]">{lang === 'ar' ? 'مواقع التخزين والخانات' : 'Spatial Bin Locations'}</h2>
        </div>
        <div className="overflow-x-auto w-full">
          <table className="w-full text-xs">
            <thead className="bg-[#F1F5F9] text-[#475569] border-b border-[#E5E7EB]">
              <tr>
                <th className="px-4 py-3 text-start font-semibold text-[11px]">Location Code</th>
                <th className="px-4 py-3 text-start font-semibold text-[11px]">{t.warehouse}</th>
                <th className="px-4 py-3 text-start font-semibold text-[11px]">Zone</th>
                <th className="px-4 py-3 text-start font-semibold text-[11px]">Aisle / Rack / Shelf / Bin</th>
                <th className="px-4 py-3 text-start font-semibold text-[11px]">Max Weight</th>
                <th className="px-4 py-3 text-start font-semibold text-[11px]">{t.status}</th>
                <th className="px-4 py-3 text-start font-semibold text-[11px]">{t.actions}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#E5E7EB]">
              {visibleLocations.map((loc) => {
                const blocked = Number(loc.is_blocked) === 1;
                return (
                  <tr key={String(loc.id)} className="hover:bg-[#F7F8FA]">
                    <td className="px-4 py-2.5 font-mono font-semibold text-[#172033]">{String(loc.code)}</td>
                    <td className="px-4 py-2.5">{String(loc.warehouse_id)}</td>
                    <td className="px-4 py-2.5">{String(loc.zone)}</td>
                    <td className="px-4 py-2.5 font-mono text-[#64748B]">
                      {String(loc.aisle)} / {String(loc.rack)} / {String(loc.shelf)} / {String(loc.bin)}
                    </td>
                    <td className="px-4 py-2.5 tabular-nums">{String(loc.max_weight_kg)} kg</td>
                    <td className="px-4 py-2.5">
                      <StatusIndicator status={blocked ? 'Blocked' : 'Active'} />
                    </td>
                    <td className="px-4 py-2.5">
                      {user.permissions.includes('warehouse.write') && (
                        <button
                          type="button"
                          onClick={() => toggleBlock(loc)}
                          className={`inline-flex items-center gap-1 px-2.5 py-1 border border-[#E5E7EB] rounded ${blocked ? 'text-[#16A34A]' : 'text-[#DC2626]'}`}
                        >
                          {blocked ? <Unlock className="w-3 h-3" /> : <Lock className="w-3 h-3" />}
                          <span>{blocked ? (lang === 'ar' ? 'تفعيل' : 'Unblock') : lang === 'ar' ? 'حظر' : 'Block'}</span>
                        </button>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>

      {modalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/35 p-4">
          <div className="w-full max-w-md bg-[#FFFFFF] border border-[#E5E7EB] rounded-lg shadow-lg">
            <div className="px-5 py-3.5 border-b border-[#E5E7EB] flex items-center justify-between">
              <h3 className="text-sm font-semibold">{lang === 'ar' ? 'إنشاء موقع تخزيني' : 'Create Warehouse Bin'}</h3>
              <button type="button" onClick={() => setModalOpen(false)}><X className="w-4 h-4 text-[#64748B]" /></button>
            </div>
            <form onSubmit={handleCreateLoc} className="p-5 space-y-3 text-xs">
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block font-medium mb-1">Warehouse</label>
                  <select value={form.warehouseId} onChange={(e) => setForm({ ...form, warehouseId: e.target.value })} className="w-full px-2.5 py-1.5 border border-[#E5E7EB] rounded">
                    {warehouses.map((w) => (
                      <option key={String(w.id)} value={String(w.id)}>{String(w.code)}</option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block font-medium mb-1">Zone</label>
                  <input required value={form.zone} onChange={(e) => setForm({ ...form, zone: e.target.value })} className="w-full px-2.5 py-1.5 border border-[#E5E7EB] rounded" />
                </div>
                <div>
                  <label className="block font-medium mb-1">Aisle</label>
                  <input required value={form.aisle} onChange={(e) => setForm({ ...form, aisle: e.target.value })} className="w-full px-2.5 py-1.5 border border-[#E5E7EB] rounded font-mono" />
                </div>
                <div>
                  <label className="block font-medium mb-1">Rack</label>
                  <input required value={form.rack} onChange={(e) => setForm({ ...form, rack: e.target.value })} className="w-full px-2.5 py-1.5 border border-[#E5E7EB] rounded font-mono" />
                </div>
                <div>
                  <label className="block font-medium mb-1">Shelf</label>
                  <input required value={form.shelf} onChange={(e) => setForm({ ...form, shelf: e.target.value })} className="w-full px-2.5 py-1.5 border border-[#E5E7EB] rounded font-mono" />
                </div>
                <div>
                  <label className="block font-medium mb-1">Bin</label>
                  <input required value={form.bin} onChange={(e) => setForm({ ...form, bin: e.target.value })} className="w-full px-2.5 py-1.5 border border-[#E5E7EB] rounded font-mono" />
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
