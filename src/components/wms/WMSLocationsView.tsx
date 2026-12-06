import React, { useEffect, useMemo, useState } from 'react';
import { ClipboardCheck, Grid, Lock, Plus, RefreshCw, Table2, Unlock, X } from 'lucide-react';
import { apiRequest } from '../../services/api';
import { useTranslation } from '../../services/i18n';
import { executeWithOfflineQueue } from '../../services/offlineQueue';
import { AuthUser, Language } from '../../types';
import { StatusIndicator } from '../ui/StatusIndicator';

interface WMSLocationsViewProps {
  user: AuthUser;
  lang: Language;
  activeWarehouseId: string;
}

const LOCATION_ZONES = ['RECEIVING', 'PICKING', 'STORAGE', 'QUARANTINE', 'STAGING'] as const;

export const WMSLocationsView: React.FC<WMSLocationsViewProps> = ({ user, lang, activeWarehouseId }) => {
  const t = useTranslation(lang);
  const [tab, setTab] = useState<'map' | 'table' | 'cycle_count'>('map');
  const [warehouses, setWarehouses] = useState<Array<Record<string, unknown>>>([]);
  const [locations, setLocations] = useState<Array<Record<string, unknown>>>([]);
  const [products, setProducts] = useState<Array<Record<string, unknown>>>([]);
  const [cycleTasks, setCycleTasks] = useState<Array<Record<string, unknown>>>([]);
  const [countInputs, setCountInputs] = useState<Record<string, string>>({});
  const [loading, setLoading] = useState(true);
  const [msg, setMsg] = useState('');
  const [error, setError] = useState('');

  // Create Location Modal
  const [modalOpen, setModalOpen] = useState(false);
  const [form, setForm] = useState({ warehouseId: 'WH-ANS1', zone: 'Fast-Pick', aisle: 'A03', rack: 'R01', shelf: 'S1', bin: 'B01', maxWeightKg: 1000 });

  // Trigger Cycle Count Modal
  const [ccModalOpen, setCcModalOpen] = useState(false);
  const [ccForm, setCcForm] = useState({ warehouseId: 'WH-ANS1', locationId: 'LOC-C01', productId: 'ITEM-001', triggerReason: 'Scheduled Blind Spot Audit' });

  const load = async () => {
    setLoading(true);
    setError('');
    try {
      const ccQs = activeWarehouseId ? `?warehouseId=${encodeURIComponent(activeWarehouseId)}` : '';
      const [whRes, ccRes, prodRes] = await Promise.all([
        apiRequest<{ warehouses: Array<Record<string, unknown>>; locations: Array<Record<string, unknown>> }>('/warehouses'),
        apiRequest<{ tasks: Array<Record<string, unknown>> }>(`/wms/cycle-counts${ccQs}`),
        apiRequest<{ products: Array<Record<string, unknown>> }>('/products'),
      ]);
      setWarehouses(whRes.warehouses || []);
      setLocations(whRes.locations || []);
      setCycleTasks(ccRes.tasks || []);
      setProducts(prodRes.products || []);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load WMS data');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load();
  }, [activeWarehouseId]);

  const visibleLocations = useMemo(
    () => (activeWarehouseId ? locations.filter((l) => l.warehouse_id === activeWarehouseId) : locations),
    [locations, activeWarehouseId]
  );

  const groupedByZoneType = useMemo(() => {
    const groups: Record<string, Array<Record<string, unknown>>> = {};
    for (const z of LOCATION_ZONES) groups[z] = [];
    for (const loc of visibleLocations) {
      const zType = String(loc.location_type || 'PICKING').toUpperCase();
      if (!groups[zType]) groups[zType] = [];
      groups[zType].push(loc);
    }
    return groups;
  }, [visibleLocations]);

  const handleCreateLoc = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    try {
      await apiRequest('/locations', { method: 'POST', body: form });
      setModalOpen(false);
      load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to create bin');
    }
  };

  const toggleBlock = async (loc: Record<string, unknown>) => {
    const currentlyFrozen = Number(loc.is_frozen) === 1 || Number(loc.is_blocked) === 1;
    const nextLocked = !currentlyFrozen;
    await apiRequest(`/locations/${loc.id}/block`, {
      method: 'PATCH',
      body: { isBlocked: nextLocked, isFrozen: nextLocked, blockReason: nextLocked ? 'Warehouse Supervisor Freeze' : null },
    });
    load();
  };

  const handleCreateCycleCount = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setMsg('');
    try {
      const res = await apiRequest<{ taskNumber: string }>('/wms/cycle-counts', {
        method: 'POST',
        body: ccForm,
      });
      setCcModalOpen(false);
      setMsg(`Created Blind Cycle Count task ${res.taskNumber} (book quantity strictly concealed).`);
      load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to create cycle count task');
    }
  };

  const handleSubmitCount = async (task: Record<string, unknown>) => {
    const raw = countInputs[String(task.id)];
    if (raw === undefined || raw.trim() === '') return;
    const countedQty = parseInt(raw, 10);
    if (Number.isNaN(countedQty) || countedQty < 0) return;

    setError('');
    setMsg('');
    try {
      const res = await executeWithOfflineQueue<{ taskNumber: string; bookQty: number; countedQty: number; varianceQty: number; glEntryNumber?: string | null }>(
        `/wms/cycle-counts/${task.id}/submit`,
        {
          method: 'POST',
          body: { countedQty },
          label: `Cycle Count ${String(task.task_number)} (${countedQty})`,
        }
      );
      if (res.queuedOffline) {
        setMsg(`Saved offline (${res.idempotencyKey}). Will replay automatically when connection restores.`);
      } else {
        setMsg(
          `Completed ${res.taskNumber}: Counted ${res.countedQty}, Book ${res.bookQty}, Variance ${res.varianceQty}${res.glEntryNumber ? ` (GL ${res.glEntryNumber})` : ''}.`
        );
        load();
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Cycle count submit failed');
    }
  };

  return (
    <div className="space-y-5 w-full">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold tracking-tight text-[#0F172A]">{t.navWMS}</h1>
          <p className="text-xs text-[#64748B]">
            {lang === 'ar'
              ? 'خريطة المواقع ثنائية الأبعاد وجرد الدورة الأعمى (Blind Cycle Count)'
              : '2D Greyscale Bin Map, Freeze Controls & Blind Cycle Count Workbench'}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex border border-[#E2E8F0] rounded-lg bg-[#FFFFFF] p-0.5">
            <button
              type="button"
              onClick={() => setTab('map')}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md ${
                tab === 'map' ? 'bg-[#0F172A] text-white' : 'text-[#64748B] hover:text-[#0F172A]'
              }`}
            >
              <Grid className="w-3.5 h-3.5" />
              <span>{lang === 'ar' ? 'خريطة الخانات' : '2D Bin Map'}</span>
            </button>
            <button
              type="button"
              onClick={() => setTab('table')}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md ${
                tab === 'table' ? 'bg-[#0F172A] text-white' : 'text-[#64748B] hover:text-[#0F172A]'
              }`}
            >
              <Table2 className="w-3.5 h-3.5" />
              <span>{lang === 'ar' ? 'جدول المواقع' : 'Spatial List'}</span>
            </button>
            <button
              type="button"
              onClick={() => setTab('cycle_count')}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md ${
                tab === 'cycle_count' ? 'bg-[#0F172A] text-white' : 'text-[#64748B] hover:text-[#0F172A]'
              }`}
            >
              <ClipboardCheck className="w-3.5 h-3.5" />
              <span>{lang === 'ar' ? 'الجرد الأعمى' : 'Blind Cycle Count'}</span>
            </button>
          </div>

          <button type="button" onClick={load} className="inline-flex items-center gap-1.5 h-9 px-3 text-xs font-medium border border-[#E2E8F0] rounded-lg bg-[#FFFFFF] hover:bg-[#F8FAFC]">
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            <span>{t.refresh}</span>
          </button>

          {user.permissions.includes('warehouse.write') && tab !== 'cycle_count' && (
            <button
              type="button"
              onClick={() => setModalOpen(true)}
              className="inline-flex items-center gap-1.5 h-9 px-4 text-xs font-semibold rounded-lg bg-[#0F172A] text-white hover:bg-[#1E293B]"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>{lang === 'ar' ? 'إضافة خانة' : 'Add Bin Location'}</span>
            </button>
          )}
          {user.permissions.includes('warehouse.write') && tab === 'cycle_count' && (
            <button
              type="button"
              onClick={() => setCcModalOpen(true)}
              className="inline-flex items-center gap-1.5 h-9 px-4 text-xs font-semibold rounded-lg bg-[#0F172A] text-white hover:bg-[#1E293B]"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>{lang === 'ar' ? 'أمر جرد أعمى' : 'New Blind Count'}</span>
            </button>
          )}
        </div>
      </div>

      {error && <div className="p-3 rounded-lg border border-[#FECACA] bg-[#FEE2E2] text-xs text-[#991B1B] font-medium">{error}</div>}
      {msg && <div className="p-3 rounded-lg border border-[#BBF7D0] bg-[#DCFCE7] text-xs text-[#166534] font-medium">{msg}</div>}

      {/* Warehouses Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        {warehouses.map((w) => (
          <div key={String(w.id)} className="bg-[#FFFFFF] border border-[#E2E8F0] rounded-xl p-4 space-y-2">
            <div className="flex items-center justify-between">
              <span className="font-mono text-xs font-bold text-[#0F172A]">{String(w.code)}</span>
              <StatusIndicator status="Active" />
            </div>
            <div className="text-sm font-semibold text-[#0F172A]">{lang === 'ar' ? String(w.name_ar) : String(w.name)}</div>
            <div className="text-xs text-[#64748B]">{String(w.address)}</div>
            <div className="pt-2 border-t border-[#E2E8F0] flex items-center justify-between text-xs text-[#64748B]">
              <span>{lang === 'ar' ? 'المدير:' : 'Manager:'} {String(w.manager_name)}</span>
              <span className="tabular-nums font-semibold text-[#0F172A]">{String(w.current_utilization_pct)}% Utilized</span>
            </div>
          </div>
        ))}
      </div>

      {/* 2D Greyscale Bin Map */}
      {tab === 'map' && (
        <div className="space-y-4">
          {LOCATION_ZONES.map((zType) => {
            const bins = groupedByZoneType[zType] || [];
            if (bins.length === 0) return null;
            return (
              <div key={zType} className="bg-[#FFFFFF] border border-[#E2E8F0] rounded-xl overflow-hidden">
                <div className="px-4 py-2.5 bg-[#F1F5F9] border-b border-[#E2E8F0] flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <span className="text-xs font-bold tracking-wide text-[#0F172A]">{zType} ZONE</span>
                    <span className="text-[11px] text-[#64748B] tabular-nums">({bins.length} bins)</span>
                  </div>
                  <span className="text-[11px] text-[#64748B]">
                    {zType === 'PICKING'
                      ? 'High-velocity FEFO picking'
                      : zType === 'QUARANTINE'
                      ? 'Blocked from ATP allocation'
                      : zType === 'RECEIVING'
                      ? 'Inbound GRN staging'
                      : zType === 'STAGING'
                      ? 'Outbound carrier dock'
                      : 'Reserve bulk storage'}
                  </span>
                </div>
                <div className="p-4 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                  {bins.map((loc) => {
                    const frozen = Number(loc.is_frozen) === 1 || Number(loc.is_blocked) === 1;
                    return (
                      <div
                        key={String(loc.id)}
                        className={`rounded-lg border p-3 flex flex-col justify-between gap-2 ${
                          frozen ? 'bg-[#FEE2E2]/45 border-[#FECACA]' : 'bg-[#F8FAFC] border-[#E2E8F0]'
                        }`}
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div>
                            <div className="font-mono text-xs font-bold text-[#0F172A]">{String(loc.code)}</div>
                            <div className="text-[11px] text-[#64748B] mt-0.5">
                              {String(loc.warehouse_id)} · {String(loc.zone)}
                            </div>
                          </div>
                          <span className="px-1.5 py-0.5 rounded border border-[#E2E8F0] bg-[#FFFFFF] text-[10px] font-bold text-[#334155]">
                            Vel {String(loc.velocity_class || 'B')}
                          </span>
                        </div>

                        <div className="text-[11px] font-mono text-[#475569]">
                          {String(loc.aisle)} / {String(loc.rack)} / {String(loc.shelf)} / {String(loc.bin)} · Max {String(loc.max_weight_kg)}kg
                        </div>

                        <div className="flex items-center justify-between pt-2 border-t border-[#E2E8F0]">
                          <span
                            className={`inline-flex px-2 py-0.5 rounded border text-[10px] font-semibold ${
                              frozen
                                ? 'bg-[#FEE2E2] border-[#FECACA] text-[#991B1B]'
                                : 'bg-[#DCFCE7] border-[#BBF7D0] text-[#166534]'
                            }`}
                          >
                            {frozen ? (lang === 'ar' ? 'مجمد / محظور' : 'FROZEN') : lang === 'ar' ? 'نشط' : 'ACTIVE'}
                          </span>
                          {user.permissions.includes('warehouse.write') && (
                            <button
                              type="button"
                              onClick={() => toggleBlock(loc)}
                              className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium border border-[#E2E8F0] rounded bg-[#FFFFFF] hover:bg-[#F1F5F9] text-[#0F172A]"
                            >
                              {frozen ? <Unlock className="w-3 h-3 text-[#166534]" /> : <Lock className="w-3 h-3 text-[#991B1B]" />}
                              <span>{frozen ? (lang === 'ar' ? 'فك التجميد' : 'Unfreeze') : lang === 'ar' ? 'تجميد' : 'Freeze'}</span>
                            </button>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Spatial Table */}
      {tab === 'table' && (
        <div className="bg-[#FFFFFF] border border-[#E2E8F0] rounded-xl overflow-hidden w-full">
          <div className="px-4 py-3 border-b border-[#E2E8F0]">
            <h2 className="text-sm font-semibold text-[#0F172A]">{lang === 'ar' ? 'مواقع التخزين والخانات' : 'Spatial Bin Locations'}</h2>
          </div>
          <div className="overflow-x-auto w-full">
            <table className="w-full text-xs">
              <thead className="bg-[#F1F5F9] text-[#475569] border-b border-[#E2E8F0]">
                <tr>
                  <th className="px-4 py-3 text-start font-semibold text-[11px]">Location Code</th>
                  <th className="px-4 py-3 text-start font-semibold text-[11px]">{t.warehouse}</th>
                  <th className="px-4 py-3 text-start font-semibold text-[11px]">Type / Velocity</th>
                  <th className="px-4 py-3 text-start font-semibold text-[11px]">Zone</th>
                  <th className="px-4 py-3 text-start font-semibold text-[11px]">Aisle / Rack / Shelf / Bin</th>
                  <th className="px-4 py-3 text-start font-semibold text-[11px]">Max Weight</th>
                  <th className="px-4 py-3 text-start font-semibold text-[11px]">{t.status}</th>
                  <th className="px-4 py-3 text-start font-semibold text-[11px]">{t.actions}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E2E8F0]">
                {visibleLocations.map((loc) => {
                  const frozen = Number(loc.is_frozen) === 1 || Number(loc.is_blocked) === 1;
                  return (
                    <tr key={String(loc.id)} className="hover:bg-[#F8FAFC]">
                      <td className="px-4 py-2.5 font-mono font-semibold text-[#0F172A]">{String(loc.code)}</td>
                      <td className="px-4 py-2.5">{String(loc.warehouse_id)}</td>
                      <td className="px-4 py-2.5 font-mono text-[#475569]">
                        {String(loc.location_type || 'PICKING')} · {String(loc.velocity_class || 'B')}
                      </td>
                      <td className="px-4 py-2.5">{String(loc.zone)}</td>
                      <td className="px-4 py-2.5 font-mono text-[#64748B]">
                        {String(loc.aisle)} / {String(loc.rack)} / {String(loc.shelf)} / {String(loc.bin)}
                      </td>
                      <td className="px-4 py-2.5 tabular-nums">{String(loc.max_weight_kg)} kg</td>
                      <td className="px-4 py-2.5">
                        <StatusIndicator status={frozen ? 'Blocked' : 'Active'} />
                      </td>
                      <td className="px-4 py-2.5">
                        {user.permissions.includes('warehouse.write') && (
                          <button
                            type="button"
                            onClick={() => toggleBlock(loc)}
                            className={`inline-flex items-center gap-1 px-2.5 py-1 border border-[#E2E8F0] rounded ${frozen ? 'text-[#166534]' : 'text-[#991B1B]'}`}
                          >
                            {frozen ? <Unlock className="w-3 h-3" /> : <Lock className="w-3 h-3" />}
                            <span>{frozen ? (lang === 'ar' ? 'فك التجميد' : 'Unfreeze') : lang === 'ar' ? 'تجميد' : 'Freeze'}</span>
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
      )}

      {/* Blind Cycle Count Workbench */}
      {tab === 'cycle_count' && (
        <div className="bg-[#FFFFFF] border border-[#E2E8F0] rounded-xl overflow-hidden w-full">
          <div className="px-4 py-3 border-b border-[#E2E8F0] bg-[#F1F5F9] flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-sm font-semibold text-[#0F172A]">
                {lang === 'ar' ? 'مهام الجرد الدوري الأعمى (إخفاء الرصيد الدفتري)' : 'Blind Cycle Count Tasks (Book Stock Masked Until Submission)'}
              </h2>
              <p className="text-[11px] text-[#64748B]">
                {lang === 'ar'
                  ? 'يتم إخفاء رصيد النظام تماماً أثناء الجرد لمنع التطابق الوهمي، وتُسجل الفروقات تلقائياً في الأستاذ العام'
                  : 'Expected book stock stays hidden (••••) until physical count is posted; variances post automatically to GL 1300 / 5020'}
              </p>
            </div>
          </div>
          <div className="overflow-x-auto w-full">
            <table className="w-full text-xs">
              <thead className="bg-[#F8FAFC] text-[#475569] border-b border-[#E2E8F0]">
                <tr>
                  <th className="px-4 py-3 text-start font-semibold text-[11px]">Task #</th>
                  <th className="px-4 py-3 text-start font-semibold text-[11px]">Warehouse / Bin</th>
                  <th className="px-4 py-3 text-start font-semibold text-[11px]">Item / Batch</th>
                  <th className="px-4 py-3 text-start font-semibold text-[11px]">Trigger Reason</th>
                  <th className="px-4 py-3 text-start font-semibold text-[11px]">Book Qty</th>
                  <th className="px-4 py-3 text-start font-semibold text-[11px]">Counted Qty</th>
                  <th className="px-4 py-3 text-start font-semibold text-[11px]">Variance</th>
                  <th className="px-4 py-3 text-start font-semibold text-[11px]">{t.status}</th>
                  <th className="px-4 py-3 text-end font-semibold text-[11px]">{t.actions}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E2E8F0]">
                {cycleTasks.map((task) => {
                  const isOpen = task.status === 'OPEN';
                  const tid = String(task.id);
                  const varNum = Number(task.variance_qty || 0);
                  return (
                    <tr key={tid} className="hover:bg-[#F8FAFC]">
                      <td className="px-4 py-3 font-mono font-semibold text-[#0F172A]">{String(task.task_number)}</td>
                      <td className="px-4 py-3 font-mono text-[#334155]">
                        {String(task.warehouse_id)} · {String(task.location_code)}
                      </td>
                      <td className="px-4 py-3">
                        <div className="font-mono font-semibold text-[#0F172A]">{String(task.item_code)}</div>
                        <div className="text-[11px] text-[#64748B]">{String(task.search_name)}</div>
                      </td>
                      <td className="px-4 py-3 text-[#475569] max-w-xs">{String(task.trigger_reason)}</td>
                      <td className="px-4 py-3 font-mono tabular-nums">
                        {isOpen || task.book_qty === null ? (
                          <span className="px-2 py-0.5 rounded bg-[#F1F5F9] border border-[#E2E8F0] text-[#64748B] font-semibold">
                            •••• (Blind)
                          </span>
                        ) : (
                          <span className="font-semibold text-[#0F172A]">{String(task.book_qty)}</span>
                        )}
                      </td>
                      <td className="px-4 py-3 tabular-nums">
                        {isOpen ? (
                          <input
                            type="number"
                            min={0}
                            placeholder="Enter qty..."
                            value={countInputs[tid] ?? ''}
                            onChange={(e) => setCountInputs({ ...countInputs, [tid]: e.target.value })}
                            className="w-24 px-2 py-1 border border-[#CBD5E1] rounded bg-[#FFFFFF] tabular-nums text-xs"
                          />
                        ) : (
                          <span className="font-semibold">{String(task.counted_qty)}</span>
                        )}
                      </td>
                      <td className="px-4 py-3 tabular-nums">
                        {isOpen || task.variance_qty === null ? (
                          <span className="text-[#94A3B8]">—</span>
                        ) : (
                          <span
                            className={`px-2 py-0.5 rounded border font-bold ${
                              varNum === 0
                                ? 'bg-[#DCFCE7] border-[#BBF7D0] text-[#166534]'
                                : 'bg-[#FEE2E2] border-[#FECACA] text-[#991B1B]'
                            }`}
                          >
                            {varNum > 0 ? `+${varNum}` : varNum}
                          </span>
                        )}
                      </td>
                      <td className="px-4 py-3">
                        <span
                          className={`inline-flex px-2 py-0.5 rounded border text-[11px] font-semibold ${
                            isOpen
                              ? 'bg-[#FEF3C7] border-[#FDE68A] text-[#92400E]'
                              : 'bg-[#DCFCE7] border-[#BBF7D0] text-[#166534]'
                          }`}
                        >
                          {String(task.status)}
                        </span>
                      </td>
                      <td className="px-4 py-3 text-end">
                        {isOpen && user.permissions.includes('warehouse.write') && (
                          <button
                            type="button"
                            onClick={() => handleSubmitCount(task)}
                            className="px-3 py-1 rounded-lg bg-[#0F172A] text-white text-xs font-medium hover:bg-[#1E293B]"
                          >
                            {lang === 'ar' ? 'ترحيل الجرد' : 'Post Count'}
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
      )}

      {/* Create Location Modal */}
      {modalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/35 p-4">
          <div className="w-full max-w-md bg-[#FFFFFF] border border-[#E2E8F0] rounded-xl shadow-lg">
            <div className="px-5 py-3.5 border-b border-[#E2E8F0] flex items-center justify-between">
              <h3 className="text-sm font-semibold">{lang === 'ar' ? 'إنشاء موقع تخزيني' : 'Create Warehouse Bin'}</h3>
              <button type="button" onClick={() => setModalOpen(false)}><X className="w-4 h-4 text-[#64748B]" /></button>
            </div>
            <form onSubmit={handleCreateLoc} className="p-5 space-y-3 text-xs">
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block font-medium mb-1">Warehouse</label>
                  <select value={form.warehouseId} onChange={(e) => setForm({ ...form, warehouseId: e.target.value })} className="w-full px-2.5 py-1.5 border border-[#E2E8F0] rounded">
                    {warehouses.map((w) => (
                      <option key={String(w.id)} value={String(w.id)}>{String(w.code)}</option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block font-medium mb-1">Zone</label>
                  <input required value={form.zone} onChange={(e) => setForm({ ...form, zone: e.target.value })} className="w-full px-2.5 py-1.5 border border-[#E2E8F0] rounded" />
                </div>
                <div>
                  <label className="block font-medium mb-1">Aisle</label>
                  <input required value={form.aisle} onChange={(e) => setForm({ ...form, aisle: e.target.value })} className="w-full px-2.5 py-1.5 border border-[#E2E8F0] rounded font-mono" />
                </div>
                <div>
                  <label className="block font-medium mb-1">Rack</label>
                  <input required value={form.rack} onChange={(e) => setForm({ ...form, rack: e.target.value })} className="w-full px-2.5 py-1.5 border border-[#E2E8F0] rounded font-mono" />
                </div>
                <div>
                  <label className="block font-medium mb-1">Shelf</label>
                  <input required value={form.shelf} onChange={(e) => setForm({ ...form, shelf: e.target.value })} className="w-full px-2.5 py-1.5 border border-[#E2E8F0] rounded font-mono" />
                </div>
                <div>
                  <label className="block font-medium mb-1">Bin</label>
                  <input required value={form.bin} onChange={(e) => setForm({ ...form, bin: e.target.value })} className="w-full px-2.5 py-1.5 border border-[#E2E8F0] rounded font-mono" />
                </div>
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button type="button" onClick={() => setModalOpen(false)} className="px-3 py-1.5 border border-[#E2E8F0] rounded">{t.cancel}</button>
                <button type="submit" className="px-4 py-1.5 bg-[#0F172A] text-white rounded font-medium">{t.save}</button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Create Blind Cycle Count Modal */}
      {ccModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/35 p-4">
          <div className="w-full max-w-md bg-[#FFFFFF] border border-[#E2E8F0] rounded-xl shadow-lg">
            <div className="px-5 py-3.5 border-b border-[#E2E8F0] flex items-center justify-between">
              <h3 className="text-sm font-semibold">{lang === 'ar' ? 'إصدار مهمة جرد أعمى' : 'Trigger Blind Cycle Count'}</h3>
              <button type="button" onClick={() => setCcModalOpen(false)}><X className="w-4 h-4 text-[#64748B]" /></button>
            </div>
            <form onSubmit={handleCreateCycleCount} className="p-5 space-y-3 text-xs">
              <div>
                <label className="block font-medium mb-1">Warehouse</label>
                <select value={ccForm.warehouseId} onChange={(e) => setCcForm({ ...ccForm, warehouseId: e.target.value })} className="w-full px-2.5 py-1.5 border border-[#E2E8F0] rounded">
                  {warehouses.map((w) => (
                    <option key={String(w.id)} value={String(w.id)}>{String(w.code)}</option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block font-medium mb-1">Bin Location</label>
                <select value={ccForm.locationId} onChange={(e) => setCcForm({ ...ccForm, locationId: e.target.value })} className="w-full px-2.5 py-1.5 border border-[#E2E8F0] rounded font-mono">
                  {locations.filter((l) => l.warehouse_id === ccForm.warehouseId).map((l) => (
                    <option key={String(l.id)} value={String(l.id)}>{String(l.code)}</option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block font-medium mb-1">Product</label>
                <select value={ccForm.productId} onChange={(e) => setCcForm({ ...ccForm, productId: e.target.value })} className="w-full px-2.5 py-1.5 border border-[#E2E8F0] rounded">
                  {products.map((p) => (
                    <option key={String(p.id)} value={String(p.id)}>{String(p.code)} — {String(p.search_name)}</option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block font-medium mb-1">Reason</label>
                <input required value={ccForm.triggerReason} onChange={(e) => setCcForm({ ...ccForm, triggerReason: e.target.value })} className="w-full px-2.5 py-1.5 border border-[#E2E8F0] rounded" />
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button type="button" onClick={() => setCcModalOpen(false)} className="px-3 py-1.5 border border-[#E2E8F0] rounded">{t.cancel}</button>
                <button type="submit" className="px-4 py-1.5 bg-[#0F172A] text-white rounded font-medium">{t.create}</button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
