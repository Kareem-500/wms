import React, { useEffect, useState } from 'react';
import {
  ArrowRightLeft,
  Building2,
  CheckCircle2,
  Eye,
  Lock,
  Printer,
  RefreshCw,
  ShieldCheck,
  UserCheck,
  Users,
  X,
} from 'lucide-react';
import { apiRequest } from '../../services/api';
import { useTranslation } from '../../services/i18n';
import { AuthUser, Language, NavModule } from '../../types';
import { StatusIndicator } from '../ui/StatusIndicator';

interface WarehouseWorkspacesViewProps {
  user: AuthUser;
  lang: Language;
  onInspectOrder: (orderId: string) => void;
  onPrintPicking: (orderNumber: string) => void;
  onNavigate: (mod: NavModule) => void;
}

interface ComparisonRow {
  warehouseId: string;
  code: string;
  name: string;
  nameAr: string;
  managerName: string;
  canView: boolean;
  canPick: boolean;
  canPack: boolean;
  canManageStock: boolean;
  canSupervise: boolean;
  assignedOrders: number;
  pendingPick: number;
  inProgressPick: number;
  partialPick: number;
  completedPick: number;
  packingQueue: number;
  activePickers: number;
  avgPickMinutes: number;
  totalUnitsPicked: number;
  skuCount: number;
  availableUnits: number;
}

export const WarehouseWorkspacesView: React.FC<WarehouseWorkspacesViewProps> = ({
  user,
  lang,
  onInspectOrder,
  onPrintPicking,
  onNavigate,
}) => {
  const t = useTranslation(lang);
  const [selectedTab, setSelectedTab] = useState<'COMPARISON' | string>('COMPARISON');
  const [comparison, setComparison] = useState<ComparisonRow[]>([]);
  const [workspaceData, setWorkspaceData] = useState<{
    warehouse: Record<string, any>;
    permissions: { canView: boolean; canPick: boolean; canPack: boolean; canManageStock: boolean; canSupervise: boolean };
    pickingQueue: Array<Record<string, any>>;
    assignedOrders: Array<Record<string, any>>;
    pickerActivity: Array<Record<string, any>>;
    stockAvailability: Array<Record<string, any>>;
    crossWarehouseLookup: Array<Record<string, any>>;
    pickingHistory: Array<Record<string, any>>;
    packingQueue: Array<Record<string, any>>;
    eligiblePickers: Array<{ id: string; name: string; name_ar: string }>;
  } | null>(null);
  const [subTab, setSubTab] = useState<'picking' | 'orders' | 'pickers' | 'stock' | 'history' | 'packing'>('picking');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [msg, setMsg] = useState('');

  // Inline Cumulative Pick Confirm Modal
  const [confirmTarget, setConfirmTarget] = useState<Record<string, any> | null>(null);
  const [pickDeltaQtys, setPickDeltaQtys] = useState<Record<string, number>>({});
  const [lineReasons, setLineReasons] = useState<Record<string, string>>({});
  const [allowPartial, setAllowPartial] = useState(false);

  // Reassign Modal
  const [reassignTarget, setReassignTarget] = useState<Record<string, any> | null>(null);
  const [reassignUserId, setReassignUserId] = useState('');
  const [reassignReason, setReassignReason] = useState('');

  const loadComparison = async () => {
    setLoading(true);
    setError('');
    try {
      const res = await apiRequest<{ comparison: ComparisonRow[] }>('/warehouses/workspaces/comparison');
      setComparison(res.comparison || []);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load Anshas warehouse comparison');
    } finally {
      setLoading(false);
    }
  };

  const loadWorkspace = async (whId: string) => {
    setLoading(true);
    setError('');
    try {
      const res = await apiRequest<NonNullable<typeof workspaceData>>(`/warehouses/${whId}/workspace`);
      setWorkspaceData(res);
    } catch (err) {
      setWorkspaceData(null);
      setError(err instanceof Error ? err.message : `Access denied for warehouse ${whId}`);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadComparison();
  }, []);

  useEffect(() => {
    if (selectedTab !== 'COMPARISON') {
      loadWorkspace(selectedTab);
    }
  }, [selectedTab]);

  const refreshCurrent = () => {
    loadComparison();
    if (selectedTab !== 'COMPARISON') {
      loadWorkspace(selectedTab);
    }
  };

  const handleClaim = async (pkId: string) => {
    setError('');
    setMsg('');
    try {
      const res = await apiRequest<{ assignedPickerName: string }>(`/picking/${pkId}/claim`, { method: 'POST' });
      setMsg(`Task claimed by ${res.assignedPickerName}`);
      refreshCurrent();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Claim failed');
    }
  };

  const handleStartPaper = async (pk: Record<string, any>) => {
    setError('');
    try {
      await apiRequest(`/picking/${pk.id}/start`, { method: 'POST', body: { markPrinted: true } });
      onPrintPicking(String(pk.sales_order_number));
      refreshCurrent();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to start pick');
    }
  };

  const openConfirmModal = (pk: Record<string, any>) => {
    const lines = (pk.lines as Array<Record<string, any>>) || [];
    const init: Record<string, number> = {};
    for (const l of lines) {
      const rem = Math.max(0, Number(l.requested_qty) - Number(l.picked_qty || 0));
      init[String(l.id)] = rem;
    }
    setPickDeltaQtys(init);
    setLineReasons({});
    setAllowPartial(false);
    setConfirmTarget(pk);
  };

  const submitPickConfirm = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!confirmTarget) return;
    setError('');
    try {
      const idempotencyKey = `WS-PK-${confirmTarget.id}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
      const res = await apiRequest<{ status: string; confirmedQty: number; remainingQty: number }>(
        `/picking/${confirmTarget.id}/confirm`,
        {
          method: 'POST',
          body: {
            pickDeltaQuantities: pickDeltaQtys,
            exceptionReasons: lineReasons,
            allowPartial,
            idempotencyKey,
          },
        }
      );
      setConfirmTarget(null);
      setMsg(`Confirmed +${res.confirmedQty} units (${res.status}). Remaining: ${res.remainingQty}`);
      refreshCurrent();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Pick confirmation failed');
    }
  };

  const submitReassign = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!reassignTarget) return;
    setError('');
    try {
      await apiRequest(`/picking/${reassignTarget.id}/reassign`, {
        method: 'POST',
        body: { toUserId: reassignUserId, reason: reassignReason },
      });
      setReassignTarget(null);
      setReassignReason('');
      setMsg('Picking session reassigned.');
      refreshCurrent();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Reassignment failed');
    }
  };

  return (
    <div className="w-full space-y-4">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-[#0F172A] tracking-tight">
            {lang === 'ar' ? 'مساحات عمل مستودعات أنشاص 1–4' : 'Anshas 1–4 Independent Warehouse Workspaces'}
          </h1>
          <p className="text-xs text-[#64748B] mt-0.5">
            {lang === 'ar'
              ? 'إدارة مستقلة لكل مخزن مع صلاحيات معزولة ولوحة مقارنة تنفيذية موحدة للمشرفين'
              : 'Isolated operational workspaces per warehouse with warehouse-scoped permissions and consolidated comparison metrics'}
          </p>
        </div>
        <button
          type="button"
          onClick={refreshCurrent}
          className="inline-flex items-center gap-1.5 px-3 h-9 text-xs font-medium border border-[#E5E7EB] rounded-lg bg-[#FFFFFF] hover:bg-[#F8FAFC]"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
          <span>{t.refresh}</span>
        </button>
      </div>

      {/* Top Navigation Tabs: Consolidated Comparison + Anshas 1..4 */}
      <div className="flex flex-wrap gap-2 bg-[#FFFFFF] border border-[#E5E7EB] rounded-xl p-2 shadow-xs">
        <button
          type="button"
          onClick={() => setSelectedTab('COMPARISON')}
          className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium rounded-lg transition-colors ${
            selectedTab === 'COMPARISON' ? 'bg-[#0F172A] text-white' : 'bg-[#F8FAFC] text-[#0F172A] hover:bg-[#F1F5F9]'
          }`}
        >
          <Building2 className="w-3.5 h-3.5" />
          <span>{lang === 'ar' ? 'لوحة المقارنة الموحدة (1–4)' : 'Consolidated Comparison (1–4)'}</span>
        </button>
        {comparison.map((w) => (
          <button
            key={w.warehouseId}
            type="button"
            disabled={!w.canView}
            onClick={() => setSelectedTab(w.warehouseId)}
            className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium rounded-lg transition-colors ${
              selectedTab === w.warehouseId
                ? 'bg-[#0F172A] text-white'
                : w.canView
                ? 'bg-[#F8FAFC] text-[#0F172A] hover:bg-[#F1F5F9]'
                : 'bg-[#F8FAFC] text-[#64748B] opacity-50 cursor-not-allowed'
            }`}
          >
            {!w.canView && <Lock className="w-3 h-3" />}
            <span>{lang === 'ar' ? w.nameAr : w.name}</span>
            <span className="font-mono text-[10px] opacity-80">({w.code})</span>
          </button>
        ))}
      </div>

      {error && <div className="p-3 rounded-lg border border-red-200 bg-red-50 text-xs text-[#DC2626] font-medium">{error}</div>}
      {msg && <div className="p-3 rounded-lg border border-green-200 bg-green-50 text-xs text-[#16A34A] font-medium">{msg}</div>}

      {selectedTab === 'COMPARISON' ? (
        <div className="space-y-4">
          {/* 4-Card Operational Summary */}
          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-3">
            {comparison.map((w) => (
              <div
                key={w.warehouseId}
                className={`bg-[#FFFFFF] border rounded-xl p-4 space-y-3 shadow-xs ${
                  w.canView ? 'border-[#E5E7EB]' : 'border-[#E5E7EB] opacity-65'
                }`}
              >
                <div className="flex items-start justify-between">
                  <div>
                    <div className="font-mono text-xs font-bold text-[#2563EB]">{w.code}</div>
                    <h2 className="text-sm font-bold text-[#0F172A] mt-0.5">{lang === 'ar' ? w.nameAr : w.name}</h2>
                    <div className="text-[11px] text-[#64748B]">{w.managerName}</div>
                  </div>
                  {w.canView ? (
                    <button
                      type="button"
                      onClick={() => setSelectedTab(w.warehouseId)}
                      className="px-2.5 py-1 text-[11px] font-medium rounded bg-[#F7F8FA] border border-[#E5E7EB] hover:text-[#2563EB]"
                    >
                      {lang === 'ar' ? 'دخول' : 'Open'}
                    </button>
                  ) : (
                    <span className="inline-flex items-center gap-1 text-[11px] text-[#64748B]">
                      <Lock className="w-3 h-3" />
                      <span>Restricted</span>
                    </span>
                  )}
                </div>

                <div className="grid grid-cols-3 gap-2 text-xs pt-2 border-t border-[#E5E7EB]">
                  <div>
                    <div className="text-[10px] text-[#64748B]">{lang === 'ar' ? 'الطلبات' : 'Orders'}</div>
                    <div className="font-bold tabular-nums">{w.assignedOrders}</div>
                  </div>
                  <div>
                    <div className="text-[10px] text-[#64748B]">{lang === 'ar' ? 'انتظار' : 'Pending'}</div>
                    <div className="font-bold tabular-nums text-[#D97706]">{w.pendingPick + w.inProgressPick}</div>
                  </div>
                  <div>
                    <div className="text-[10px] text-[#64748B]">{lang === 'ar' ? 'جزئي' : 'Partial'}</div>
                    <div className="font-bold tabular-nums text-[#2563EB]">{w.partialPick}</div>
                  </div>
                  <div>
                    <div className="text-[10px] text-[#64748B]">{lang === 'ar' ? 'مكتمل' : 'Done'}</div>
                    <div className="font-bold tabular-nums text-[#16A34A]">{w.completedPick}</div>
                  </div>
                  <div>
                    <div className="text-[10px] text-[#64748B]">{lang === 'ar' ? 'تعبئة' : 'Packing'}</div>
                    <div className="font-bold tabular-nums">{w.packingQueue}</div>
                  </div>
                  <div>
                    <div className="text-[10px] text-[#64748B]">{lang === 'ar' ? 'متاح' : 'Avail Units'}</div>
                    <div className="font-bold tabular-nums">{w.availableUnits}</div>
                  </div>
                </div>

                <div className="flex flex-wrap gap-1.5 pt-2 border-t border-[#E5E7EB] text-[10px] font-medium">
                  {w.canPick ? (
                    <span className="text-[#16A34A]">Pick ✓</span>
                  ) : (
                    <span className="text-[#64748B]">Pick ✕</span>
                  )}
                  <span>·</span>
                  {w.canPack ? (
                    <span className="text-[#16A34A]">Pack ✓</span>
                  ) : (
                    <span className="text-[#64748B]">Pack ✕</span>
                  )}
                  <span>·</span>
                  {w.canManageStock ? (
                    <span className="text-[#16A34A]">Stock ✓</span>
                  ) : (
                    <span className="text-[#64748B]">Stock ✕</span>
                  )}
                  <span>·</span>
                  {w.canSupervise ? (
                    <span className="text-[#2563EB]">Supervise ✓</span>
                  ) : (
                    <span className="text-[#64748B]">Supervise ✕</span>
                  )}
                </div>
              </div>
            ))}
          </div>

          {/* Comparison Matrix Table */}
          <div className="bg-[#FFFFFF] border border-[#E5E7EB] rounded-xl overflow-hidden shadow-xs">
            <div className="px-4 py-3 border-b border-[#E5E7EB]">
              <h2 className="text-sm font-semibold text-[#0F172A]">
                {lang === 'ar' ? 'جدول مقارنة الأداء عبر مستودعات أنشاص 1–4' : 'Anshas 1–4 Warehouse Operational Comparison Matrix'}
              </h2>
            </div>
            <div className="overflow-x-auto w-full">
              <table className="w-full text-xs">
                <thead className="bg-[#F1F5F9] text-[#64748B] border-b border-[#E5E7EB]">
                  <tr>
                    <th className="px-4 py-2.5 text-start font-semibold">Warehouse</th>
                    <th className="px-4 py-2.5 text-start font-semibold">Assigned Orders</th>
                    <th className="px-4 py-2.5 text-start font-semibold">Pending Pick</th>
                    <th className="px-4 py-2.5 text-start font-semibold">In Progress</th>
                    <th className="px-4 py-2.5 text-start font-semibold">Partial Pick</th>
                    <th className="px-4 py-2.5 text-start font-semibold">Completed Pick</th>
                    <th className="px-4 py-2.5 text-start font-semibold">Packing Queue</th>
                    <th className="px-4 py-2.5 text-start font-semibold">Active Pickers</th>
                    <th className="px-4 py-2.5 text-start font-semibold">Units Picked</th>
                    <th className="px-4 py-2.5 text-start font-semibold">Available Stock</th>
                    <th className="px-4 py-2.5 text-start font-semibold">Access Level</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E5E7EB]">
                  {comparison.map((w) => (
                    <tr key={w.warehouseId} className="hover:bg-[#F7F8FA]">
                      <td className="px-4 py-2.5 font-semibold text-[#172033]">
                        {lang === 'ar' ? w.nameAr : w.name} ({w.code})
                      </td>
                      <td className="px-4 py-2.5 tabular-nums">{w.assignedOrders}</td>
                      <td className="px-4 py-2.5 tabular-nums text-[#D97706] font-semibold">{w.pendingPick}</td>
                      <td className="px-4 py-2.5 tabular-nums">{w.inProgressPick}</td>
                      <td className="px-4 py-2.5 tabular-nums text-[#2563EB] font-semibold">{w.partialPick}</td>
                      <td className="px-4 py-2.5 tabular-nums text-[#16A34A] font-semibold">{w.completedPick}</td>
                      <td className="px-4 py-2.5 tabular-nums">{w.packingQueue}</td>
                      <td className="px-4 py-2.5 tabular-nums">{w.activePickers}</td>
                      <td className="px-4 py-2.5 tabular-nums font-medium">{w.totalUnitsPicked}</td>
                      <td className="px-4 py-2.5 tabular-nums font-medium">{w.availableUnits}</td>
                      <td className="px-4 py-2.5">
                        {!w.canView ? (
                          <span className="text-[#DC2626] font-medium">Blocked</span>
                        ) : w.canSupervise ? (
                          <span className="text-[#2563EB] font-medium">Supervisor</span>
                        ) : w.canPick || w.canPack ? (
                          <span className="text-[#16A34A] font-medium">Operator</span>
                        ) : (
                          <span className="text-[#64748B] font-medium">View-Only</span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      ) : (
        workspaceData && (
          <div className="space-y-4">
            {/* Warehouse Workspace Banner + Scoped Permissions */}
            <div className="bg-[#FFFFFF] border border-[#E5E7EB] rounded-xl p-4 flex flex-wrap items-center justify-between gap-3 shadow-xs">
              <div>
                <div className="flex items-center gap-2">
                  <span className="font-mono text-xs font-bold text-[#2563EB]">{String(workspaceData.warehouse.code)}</span>
                  <h2 className="text-base font-bold text-[#0F172A]">
                    {lang === 'ar' ? String(workspaceData.warehouse.name_ar) : String(workspaceData.warehouse.name)}
                  </h2>
                </div>
                <div className="text-xs text-[#64748B] mt-0.5">
                  {String(workspaceData.warehouse.address)} · {lang === 'ar' ? 'المدير:' : 'Manager:'}{' '}
                  {String(workspaceData.warehouse.manager_name)} · {lang === 'ar' ? 'المشغل الحالي:' : 'Operator:'}{' '}
                  <strong className="text-[#0F172A]">{user.name}</strong>
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-2 text-xs">
                <span className="inline-flex items-center gap-1 px-2.5 py-1 border border-[#E5E7EB] rounded-lg bg-[#F8FAFC]">
                  <ShieldCheck className="w-3.5 h-3.5 text-[#2563EB]" />
                  <span>
                    Pick: <strong>{workspaceData.permissions.canPick ? 'Yes' : 'View-Only'}</strong> · Pack:{' '}
                    <strong>{workspaceData.permissions.canPack ? 'Yes' : 'No'}</strong> · Supervise:{' '}
                    <strong>{workspaceData.permissions.canSupervise ? 'Yes' : 'No'}</strong>
                  </span>
                </span>
              </div>
            </div>

            {/* Sub-Tabs inside Warehouse Workspace */}
            <div className="flex flex-wrap gap-2 bg-[#FFFFFF] border border-[#E5E7EB] rounded-xl p-2 shadow-xs">
              {[
                { id: 'picking', label: `${lang === 'ar' ? 'طابور التجهيز' : 'Picking Queue'} (${workspaceData.pickingQueue.length})` },
                { id: 'orders', label: `${lang === 'ar' ? 'الطلبات المعينة' : 'Assigned Orders'} (${workspaceData.assignedOrders.length})` },
                { id: 'pickers', label: `${lang === 'ar' ? 'نشاط المجهزين' : 'Picker Activity'} (${workspaceData.pickerActivity.length})` },
                { id: 'stock', label: `${lang === 'ar' ? 'توافر المخزون والمستودعات' : 'Stock & Cross-WH Lookup'}` },
                { id: 'history', label: `${lang === 'ar' ? 'سجل التجهيز' : 'Picking History'} (${workspaceData.pickingHistory.length})` },
                { id: 'packing', label: `${lang === 'ar' ? 'طابور التعبئة' : 'Packing Queue'} (${workspaceData.packingQueue.length})` },
              ].map((tb) => (
                <button
                  key={tb.id}
                  type="button"
                  onClick={() => setSubTab(tb.id as typeof subTab)}
                  className={`px-3.5 py-1.5 text-xs font-medium rounded-lg transition-colors ${
                    subTab === tb.id ? 'bg-[#0F172A] text-white' : 'bg-[#F8FAFC] text-[#0F172A] hover:bg-[#F1F5F9]'
                  }`}
                >
                  {tb.label}
                </button>
              ))}
            </div>

            {/* SUB-TAB 1: Picking Queue */}
            {subTab === 'picking' && (
              <div className="bg-[#FFFFFF] border border-[#E5E7EB] rounded-xl overflow-hidden shadow-xs">
                <div className="overflow-x-auto w-full">
                  <table className="w-full text-xs">
                    <thead className="bg-[#F1F5F9] text-[#64748B] border-b border-[#E5E7EB]">
                      <tr>
                        <th className="px-4 py-2.5 text-start font-semibold">Pick #</th>
                        <th className="px-4 py-2.5 text-start font-semibold">{t.orderNo}</th>
                        <th className="px-4 py-2.5 text-start font-semibold">{t.customer}</th>
                        <th className="px-4 py-2.5 text-start font-semibold">Assigned Picker (Auth)</th>
                        <th className="px-4 py-2.5 text-start font-semibold">Progress</th>
                        <th className="px-4 py-2.5 text-start font-semibold">{t.status}</th>
                        <th className="px-4 py-2.5 text-start font-semibold">{t.actions}</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#E5E7EB]">
                      {workspaceData.pickingQueue.length === 0 ? (
                        <tr><td colSpan={7} className="px-4 py-6 text-center text-[#64748B]">{t.noRecords}</td></tr>
                      ) : (
                        workspaceData.pickingQueue.map((pk) => {
                          const lines = (pk.lines as Array<Record<string, any>>) || [];
                          const reqQty = lines.reduce((s, l) => s + Number(l.requested_qty), 0);
                          const pckQty = lines.reduce((s, l) => s + Number(l.picked_qty || 0), 0);
                          const remQty = Math.max(0, reqQty - pckQty);
                          const isDone = remQty === 0 && reqQty > 0;
                          return (
                            <tr key={String(pk.id)} className="hover:bg-[#F7F8FA]">
                              <td className="px-4 py-2.5 font-mono font-semibold text-[#172033]">{String(pk.picking_number)}</td>
                              <td className="px-4 py-2.5 font-mono text-[#2563EB]">
                                <button type="button" onClick={() => onInspectOrder(String(pk.sales_order_id))} className="hover:underline">
                                  {String(pk.sales_order_number)}
                                </button>
                              </td>
                              <td className="px-4 py-2.5">{lang === 'ar' ? String(pk.customer_name_ar) : String(pk.customer_name)}</td>
                              <td className="px-4 py-2.5 font-medium">{String(pk.assigned_picker_name || pk.picker_name)}</td>
                              <td className="px-4 py-2.5 tabular-nums">
                                <span className="text-[#16A34A] font-semibold">{pckQty}</span> / {reqQty} ({lang === 'ar' ? 'متبقي' : 'Rem'}:{' '}
                                <span className={remQty > 0 ? 'text-[#D97706] font-semibold' : ''}>{remQty}</span>)
                              </td>
                              <td className="px-4 py-2.5"><StatusIndicator status={String(pk.status)} /></td>
                              <td className="px-4 py-2.5">
                                <div className="flex flex-wrap items-center gap-1.5">
                                  <button
                                    type="button"
                                    onClick={() => handleStartPaper(pk)}
                                    disabled={!workspaceData.permissions.canPick}
                                    className="inline-flex items-center gap-1 px-2 py-1 border border-[#E5E7EB] rounded hover:bg-[#FFFFFF] disabled:opacity-40"
                                  >
                                    <Printer className="w-3 h-3" />
                                    <span>{lang === 'ar' ? 'طباعة' : 'Print'}</span>
                                  </button>
                                  {!isDone && workspaceData.permissions.canPick && (
                                    <>
                                      <button
                                        type="button"
                                        onClick={() => handleClaim(String(pk.id))}
                                        className="inline-flex items-center gap-1 px-2 py-1 border border-[#E5E7EB] rounded bg-[#F7F8FA] hover:bg-[#E5E7EB]"
                                      >
                                        <UserCheck className="w-3 h-3 text-[#2563EB]" />
                                        <span>{lang === 'ar' ? 'استلام' : 'Claim'}</span>
                                      </button>
                                      <button
                                        type="button"
                                        onClick={() => openConfirmModal(pk)}
                                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-[#16A34A] text-white font-medium hover:bg-green-700"
                                      >
                                        <CheckCircle2 className="w-3 h-3" />
                                        <span>{lang === 'ar' ? 'تأكيد فعلي' : 'Confirm Pick'}</span>
                                      </button>
                                    </>
                                  )}
                                  {!isDone && workspaceData.permissions.canSupervise && (
                                    <button
                                      type="button"
                                      onClick={() => {
                                        setReassignTarget(pk);
                                        setReassignUserId(workspaceData.eligiblePickers[0]?.id || '');
                                        setReassignReason('');
                                      }}
                                      className="inline-flex items-center gap-1 px-2 py-1 border border-[#E5E7EB] rounded text-[#172033] hover:bg-[#F7F8FA]"
                                    >
                                      <Users className="w-3 h-3" />
                                      <span>{lang === 'ar' ? 'إعادة تعيين' : 'Reassign'}</span>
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
            )}

            {/* SUB-TAB 2: Assigned Orders */}
            {subTab === 'orders' && (
              <div className="bg-[#FFFFFF] border border-[#E5E7EB] rounded-xl overflow-hidden shadow-xs">
                <div className="overflow-x-auto w-full">
                  <table className="w-full text-xs">
                    <thead className="bg-[#F1F5F9] text-[#64748B] border-b border-[#E5E7EB]">
                      <tr>
                        <th className="px-4 py-2.5 text-start font-semibold">{t.orderNo}</th>
                        <th className="px-4 py-2.5 text-start font-semibold">{t.customer}</th>
                        <th className="px-4 py-2.5 text-start font-semibold">WH Ordered / Picked</th>
                        <th className="px-4 py-2.5 text-start font-semibold">Picking</th>
                        <th className="px-4 py-2.5 text-start font-semibold">Order Status</th>
                        <th className="px-4 py-2.5 text-start font-semibold">Inspect</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#E5E7EB]">
                      {workspaceData.assignedOrders.map((o) => (
                        <tr key={String(o.id)} className="hover:bg-[#F8FAFC]">
                          <td className="px-4 py-2.5 font-mono font-semibold text-[#2563EB]">{String(o.order_number)}</td>
                          <td className="px-4 py-2.5">{lang === 'ar' ? String(o.customer_name_ar) : String(o.customer_name)}</td>
                          <td className="px-4 py-2.5 tabular-nums font-medium">{String(o.wh_picked_qty)} / {String(o.wh_ordered_qty)}</td>
                          <td className="px-4 py-2.5"><StatusIndicator status={String(o.picking_status || 'Pending')} /></td>
                          <td className="px-4 py-2.5"><StatusIndicator status={String(o.status)} /></td>
                          <td className="px-4 py-2.5">
                            <button type="button" onClick={() => onInspectOrder(String(o.id))} className="p-1.5 border border-[#E5E7EB] rounded-lg hover:bg-[#F8FAFC]">
                              <Eye className="w-3.5 h-3.5" />
                            </button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}

            {/* SUB-TAB 3: Picker Activity */}
            {subTab === 'pickers' && (
              <div className="bg-[#FFFFFF] border border-[#E5E7EB] rounded-xl overflow-hidden shadow-xs">
                <div className="overflow-x-auto w-full">
                  <table className="w-full text-xs">
                    <thead className="bg-[#F1F5F9] text-[#64748B] border-b border-[#E5E7EB]">
                      <tr>
                        <th className="px-4 py-2.5 text-start font-semibold">Authenticated Operator</th>
                        <th className="px-4 py-2.5 text-start font-semibold">Pick Events</th>
                        <th className="px-4 py-2.5 text-start font-semibold">Units Picked</th>
                        <th className="px-4 py-2.5 text-start font-semibold">Units Reversed</th>
                        <th className="px-4 py-2.5 text-start font-semibold">Last Activity</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#E5E7EB]">
                      {workspaceData.pickerActivity.length === 0 ? (
                        <tr><td colSpan={5} className="px-4 py-6 text-center text-[#64748B]">{t.noRecords}</td></tr>
                      ) : (
                        workspaceData.pickerActivity.map((pa) => (
                          <tr key={String(pa.user_id)} className="hover:bg-[#F8FAFC]">
                            <td className="px-4 py-2.5 font-semibold text-[#0F172A]">{String(pa.user_name)}</td>
                            <td className="px-4 py-2.5 tabular-nums">{String(pa.tx_count)}</td>
                            <td className="px-4 py-2.5 tabular-nums font-bold text-[#16A34A]">{String(pa.units_picked)}</td>
                            <td className="px-4 py-2.5 tabular-nums text-[#DC2626]">{String(pa.units_reversed)}</td>
                            <td className="px-4 py-2.5 tabular-nums text-[#64748B]">{String(pa.last_activity_at)}</td>
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                </div>
              </div>
            )}

            {/* SUB-TAB 4: Stock Availability & Cross-WH Lookup */}
            {subTab === 'stock' && (
              <div className="space-y-4">
                <div className="bg-[#FFFFFF] border border-[#E5E7EB] rounded-xl overflow-hidden shadow-xs">
                  <div className="px-4 py-3 border-b border-[#E5E7EB] flex items-center justify-between">
                    <h3 className="text-sm font-semibold text-[#0F172A]">
                      {lang === 'ar' ? 'رصيد المخزن الحالي' : 'Local Bin Stock Availability'}
                    </h3>
                    <button
                      type="button"
                      onClick={() => onNavigate('transfers')}
                      className="inline-flex items-center gap-1 px-2.5 py-1 text-xs border border-[#E5E7EB] rounded-lg hover:bg-[#F8FAFC] text-[#2563EB]"
                    >
                      <ArrowRightLeft className="w-3.5 h-3.5" />
                      <span>{lang === 'ar' ? 'طلب تحويل مخزني رسمي' : 'Open Transfers'}</span>
                    </button>
                  </div>
                  <div className="overflow-x-auto w-full">
                    <table className="w-full text-xs">
                      <thead className="bg-[#F1F5F9] text-[#64748B] border-b border-[#E5E7EB]">
                        <tr>
                          <th className="px-4 py-2.5 text-start font-semibold">Item Code</th>
                          <th className="px-4 py-2.5 text-start font-semibold">Item Name</th>
                          <th className="px-4 py-2.5 text-start font-semibold">Bin</th>
                          <th className="px-4 py-2.5 text-start font-semibold">Physical</th>
                          <th className="px-4 py-2.5 text-start font-semibold">Reserved</th>
                          <th className="px-4 py-2.5 text-start font-semibold">Available</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[#E5E7EB]">
                        {workspaceData.stockAvailability.map((st) => (
                          <tr key={String(st.id)} className="hover:bg-[#F8FAFC]">
                            <td className="px-4 py-2 font-mono font-semibold text-[#0F172A]">{String(st.item_code)}</td>
                            <td className="px-4 py-2">{lang === 'ar' ? String(st.name_ar) : String(st.search_name)}</td>
                            <td className="px-4 py-2 font-mono text-[#64748B]">{String(st.location_code)}</td>
                            <td className="px-4 py-2 tabular-nums">{String(st.physical_qty)}</td>
                            <td className="px-4 py-2 tabular-nums text-[#D97706]">{String(st.reserved_qty)}</td>
                            <td className="px-4 py-2 tabular-nums font-bold text-[#16A34A]">{String(st.available_qty)}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>

                <div className="bg-[#FFFFFF] border border-[#E5E7EB] rounded-xl overflow-hidden shadow-xs">
                  <div className="px-4 py-3 border-b border-[#E5E7EB]">
                    <h3 className="text-sm font-semibold text-[#0F172A]">
                      {lang === 'ar' ? 'استعلام التوافر في مستودعات أنشاص الأخرى (بدون سحب تلقائي)' : 'Cross-Warehouse Availability Lookup (Read-Only · Transfer Required)'}
                    </h3>
                  </div>
                  <div className="overflow-x-auto w-full">
                    <table className="w-full text-xs">
                      <thead className="bg-[#F1F5F9] text-[#64748B] border-b border-[#E5E7EB]">
                        <tr>
                          <th className="px-4 py-2.5 text-start font-semibold">Item Code</th>
                          <th className="px-4 py-2.5 text-start font-semibold">Item Name</th>
                          <th className="px-4 py-2.5 text-start font-semibold">Warehouse</th>
                          <th className="px-4 py-2.5 text-start font-semibold">Available Qty</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[#E5E7EB]">
                        {workspaceData.crossWarehouseLookup.map((cw, idx) => (
                          <tr key={`${cw.item_code}-${cw.warehouse_id}-${idx}`} className="hover:bg-[#F8FAFC]">
                            <td className="px-4 py-2 font-mono font-semibold text-[#0F172A]">{String(cw.item_code)}</td>
                            <td className="px-4 py-2">{String(cw.search_name)}</td>
                            <td className="px-4 py-2 font-medium">{String(cw.warehouse_name)} ({String(cw.warehouse_id)})</td>
                            <td className="px-4 py-2 tabular-nums font-bold text-[#16A34A]">{String(cw.available_qty)}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              </div>
            )}

            {/* SUB-TAB 5: Picking History */}
            {subTab === 'history' && (
              <div className="bg-[#FFFFFF] border border-[#E5E7EB] rounded-xl overflow-hidden shadow-xs">
                <div className="overflow-x-auto w-full">
                  <table className="w-full text-xs">
                    <thead className="bg-[#F1F5F9] text-[#64748B] border-b border-[#E5E7EB]">
                      <tr>
                        <th className="px-4 py-2.5 text-start font-semibold">Tx #</th>
                        <th className="px-4 py-2.5 text-start font-semibold">Pick / Order</th>
                        <th className="px-4 py-2.5 text-start font-semibold">Item</th>
                        <th className="px-4 py-2.5 text-start font-semibold">Delta</th>
                        <th className="px-4 py-2.5 text-start font-semibold">Cumulative</th>
                        <th className="px-4 py-2.5 text-start font-semibold">Operator</th>
                        <th className="px-4 py-2.5 text-start font-semibold">Timestamp</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#E5E7EB]">
                      {workspaceData.pickingHistory.map((h) => (
                        <tr key={String(h.id)} className="hover:bg-[#F8FAFC]">
                          <td className="px-4 py-2 font-mono">{String(h.tx_number)}</td>
                          <td className="px-4 py-2 font-mono text-[#2563EB]">{String(h.picking_number)} · {String(h.order_number)}</td>
                          <td className="px-4 py-2 font-mono">{String(h.item_code)}</td>
                          <td className={`px-4 py-2 tabular-nums font-bold ${Number(h.qty_delta) < 0 ? 'text-[#DC2626]' : 'text-[#16A34A]'}`}>
                            {Number(h.qty_delta) > 0 ? `+${h.qty_delta}` : h.qty_delta}
                          </td>
                          <td className="px-4 py-2 tabular-nums">{String(h.prev_picked_qty)} → {String(h.new_picked_qty)} (Rem: {String(h.remaining_after_qty)})</td>
                          <td className="px-4 py-2">{String(h.user_name)}</td>
                          <td className="px-4 py-2 tabular-nums text-[#64748B]">{String(h.created_at)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}

            {/* SUB-TAB 6: Packing Queue */}
            {subTab === 'packing' && (
              <div className="bg-[#FFFFFF] border border-[#E5E7EB] rounded-xl overflow-hidden shadow-xs">
                <div className="overflow-x-auto w-full">
                  <table className="w-full text-xs">
                    <thead className="bg-[#F1F5F9] text-[#64748B] border-b border-[#E5E7EB]">
                      <tr>
                        <th className="px-4 py-2.5 text-start font-semibold">{t.orderNo}</th>
                        <th className="px-4 py-2.5 text-start font-semibold">{t.customer}</th>
                        <th className="px-4 py-2.5 text-start font-semibold">Picking State</th>
                        <th className="px-4 py-2.5 text-start font-semibold">Packing State</th>
                        <th className="px-4 py-2.5 text-start font-semibold">Action</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#E5E7EB]">
                      {workspaceData.packingQueue.map((po) => (
                        <tr key={String(po.id)} className="hover:bg-[#F8FAFC]">
                          <td className="px-4 py-2.5 font-mono font-semibold text-[#2563EB]">{String(po.order_number)}</td>
                          <td className="px-4 py-2.5">{lang === 'ar' ? String(po.customer_name_ar) : String(po.customer_name)}</td>
                          <td className="px-4 py-2.5"><StatusIndicator status={String(po.picking_status || po.status)} /></td>
                          <td className="px-4 py-2.5"><StatusIndicator status={String(po.packing_status || po.status)} /></td>
                          <td className="px-4 py-2.5">
                            {workspaceData.permissions.canPack && (
                              <button
                                type="button"
                                onClick={() => onNavigate('packing')}
                                className="px-2.5 py-1 rounded-lg bg-[#0F172A] text-white font-medium hover:bg-[#1E293B]"
                              >
                                {lang === 'ar' ? 'فتح محطة التعبئة' : 'Open Packing Station'}
                              </button>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>
            )}
          </div>
        )
      )}

      {/* Cumulative Floor Pick Confirmation Modal (Authenticated Attribution) */}
      {confirmTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/35 p-4">
          <div className="w-full max-w-3xl bg-[#FFFFFF] border border-[#E5E7EB] rounded-lg shadow-lg">
            <div className="px-5 py-3.5 border-b border-[#E5E7EB] flex items-center justify-between">
              <div>
                <h3 className="text-sm font-semibold">
                  {lang === 'ar' ? 'تأكيد التجهيز التراكمي' : 'Confirm Cumulative Floor Pick'} — {String(confirmTarget.picking_number)}
                </h3>
                <div className="text-[11px] text-[#64748B]">
                  Authenticated Operator: <strong className="text-[#172033]">{user.name}</strong> ({user.id}) · Warehouse:{' '}
                  <strong>{String(confirmTarget.warehouse_id)}</strong>
                </div>
              </div>
              <button type="button" onClick={() => setConfirmTarget(null)}><X className="w-4 h-4 text-[#64748B]" /></button>
            </div>
            <form onSubmit={submitPickConfirm} className="p-5 space-y-4 text-xs">
              <table className="w-full border border-[#E5E7EB]">
                <thead className="bg-[#F7F8FA] text-[#64748B] border-b border-[#E5E7EB]">
                  <tr>
                    <th className="px-3 py-2 text-start">Item / Bin</th>
                    <th className="px-3 py-2 text-start">Ordered</th>
                    <th className="px-3 py-2 text-start">Prev Picked</th>
                    <th className="px-3 py-2 text-start">Remaining</th>
                    <th className="px-3 py-2 text-start w-28">Pick Now</th>
                    <th className="px-3 py-2 text-start">Reason (if partial)</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E5E7EB]">
                  {((confirmTarget.lines as Array<Record<string, any>>) || []).map((l) => {
                    const lid = String(l.id);
                    const ordered = Number(l.requested_qty);
                    const prev = Number(l.picked_qty || 0);
                    const rem = Math.max(0, ordered - prev);
                    const pickNow = pickDeltaQtys[lid] ?? rem;
                    const needsReason = pickNow > 0 && pickNow < rem;
                    return (
                      <tr key={lid}>
                        <td className="px-3 py-2">
                          <div className="font-mono font-semibold">{String(l.item_code)} · {String(l.location_code)}</div>
                          <div className="text-[11px] text-[#64748B]">{String(l.search_name)}</div>
                        </td>
                        <td className="px-3 py-2 tabular-nums">{ordered}</td>
                        <td className="px-3 py-2 tabular-nums text-[#16A34A] font-semibold">{prev}</td>
                        <td className="px-3 py-2 tabular-nums text-[#D97706] font-bold">{rem}</td>
                        <td className="px-3 py-2">
                          <input
                            type="number"
                            min={0}
                            max={rem}
                            disabled={rem === 0}
                            value={pickNow}
                            onChange={(e) =>
                              setPickDeltaQtys({
                                ...pickDeltaQtys,
                                [lid]: Math.min(rem, Math.max(0, Number(e.target.value))),
                              })
                            }
                            className="w-full px-2 py-1 border border-[#E5E7EB] rounded tabular-nums disabled:bg-[#F7F8FA]"
                          />
                        </td>
                        <td className="px-3 py-2">
                          <input
                            type="text"
                            required={needsReason && allowPartial}
                            value={lineReasons[lid] || ''}
                            onChange={(e) => setLineReasons({ ...lineReasons, [lid]: e.target.value })}
                            placeholder={needsReason ? 'Required partial reason...' : 'Optional'}
                            className="w-full px-2 py-1 border border-[#E5E7EB] rounded"
                          />
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>

              <label className="inline-flex items-center gap-2 text-xs text-[#172033]">
                <input type="checkbox" checked={allowPartial} onChange={(e) => setAllowPartial(e.target.checked)} />
                <span>{lang === 'ar' ? 'تأكيد كـ تجهيز جزئي (Partially Picked)' : 'Confirm as Partial Pick (leaves remaining pickable balance open)'}</span>
              </label>

              <div className="flex justify-end gap-2 pt-2 border-t border-[#E5E7EB]">
                <button type="button" onClick={() => setConfirmTarget(null)} className="px-3 py-1.5 border border-[#E5E7EB] rounded">{t.cancel}</button>
                <button type="submit" className="px-4 py-1.5 bg-[#16A34A] text-white rounded font-medium">
                  {lang === 'ar' ? 'تأكيد التجهيز الفعلي' : 'Confirm Pick Now'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Reassign Picker Modal */}
      {reassignTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/35 p-4">
          <div className="w-full max-w-md bg-[#FFFFFF] border border-[#E5E7EB] rounded-lg shadow-lg">
            <div className="px-5 py-3.5 border-b border-[#E5E7EB] flex items-center justify-between">
              <h3 className="text-sm font-semibold">Reassign Picker — {String(reassignTarget.picking_number)}</h3>
              <button type="button" onClick={() => setReassignTarget(null)}><X className="w-4 h-4 text-[#64748B]" /></button>
            </div>
            <form onSubmit={submitReassign} className="p-5 space-y-3 text-xs">
              <div>
                <label className="block font-medium mb-1">Authorized Warehouse Picker</label>
                <select
                  required
                  value={reassignUserId}
                  onChange={(e) => setReassignUserId(e.target.value)}
                  className="w-full px-2.5 py-1.5 border border-[#E5E7EB] rounded"
                >
                  {workspaceData?.eligiblePickers.map((ep) => (
                    <option key={ep.id} value={ep.id}>{ep.name}</option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block font-medium mb-1">Mandatory Reassignment Reason</label>
                <input
                  required
                  value={reassignReason}
                  onChange={(e) => setReassignReason(e.target.value)}
                  placeholder="Shift handover / workload balancing..."
                  className="w-full px-2.5 py-1.5 border border-[#E5E7EB] rounded"
                />
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button type="button" onClick={() => setReassignTarget(null)} className="px-3 py-1.5 border border-[#E5E7EB] rounded">{t.cancel}</button>
                <button type="submit" className="px-4 py-1.5 bg-[#2563EB] text-white rounded font-medium">Reassign Session</button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
